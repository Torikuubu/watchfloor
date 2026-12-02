/* Starts the API: pnpm --filter @watchfloor/api dev (reads apps/api/.env). */
import {PrismaClient} from '@prisma/client';
import {buildApp} from './app.ts';
import {auditLog, stdoutShip} from './audit.ts';
import {databaseAuth, ensureRoles, oidcProvider} from './auth.ts';
import {chatDelivery} from './chat.ts';
import {incidentCommands} from './commands.ts';
import {loadConfig, retentionPeriods} from './config.ts';
import {deadlineCheck} from './deadlines.ts';
import {eventBus} from './events.ts';
import {PrismaStore} from './db.ts';
import {shiftHandovers} from './handovers.ts';
import {startJobs, type JobRunner} from './jobs.ts';
import {automationRuns} from './runs.ts';
import {teamSettings} from './settings.ts';
import {handoverReminder} from './reminders.ts';
import {dataRetention} from './retention.ts';
import {nightlyStats} from './stats.ts';
import {admin} from './users.ts';
import {loadWebPage} from './web.ts';
import {people} from './people.ts';
import {azureBlobStore, evidenceFiles as evidenceFileService} from './evidence-files.ts';

const config = loadConfig();
const db = new PrismaClient();
await ensureRoles(db);
const provider = await oidcProvider(config).catch(e => {
  console.error(`Could not reach the identity provider at ${config.OIDC_ISSUER}. Is it running? (${e.message})`);
  process.exit(1);
});
// Every audit event is also written to the output as a JSON line, which the platform keeps apart from the database (ADR-0008)
const audit = auditLog(db, stdoutShip), store = new PrismaStore(db), events = eventBus();
const publish = events.publish.bind(events);
const auth = databaseAuth(db, provider, audit, config);

// Teams/Slack (ADR-0007): real webhooks, only for the channels set in CHAT_WEBHOOKS
let jobs: JobRunner | null = null;
const chat = chatDelivery(db, config.CHAT_WEBHOOKS, id => jobs ? jobs.enqueueDelivery(id) : Promise.reject(new Error('the job runner is not running')), config.APP_ORIGIN);
console.log(config.CHAT_WEBHOOKS.length
  ? `Teams/Slack: ${config.CHAT_WEBHOOKS.length} channel(s) set up (${config.CHAT_WEBHOOKS.map(c => `${c.provider} "${c.name}"`).join(', ')}).`
  : 'Teams/Slack: no channels set up (CHAT_WEBHOOKS), so nothing is sent.');

const commands = incidentCommands(db, store, audit, publish, undefined, chat.notify);
const runs = automationRuns(db, audit, publish);
// Runs that were "running" when the API last stopped cannot finish: record that honestly
const interrupted = await runs.recoverInterrupted();
if (interrupted) console.warn(`${interrupted} simulated automation run(s) were interrupted by the last shutdown and are marked failed.`);

// Background jobs (ADR-0007): deadlines every minute, Teams/Slack deliveries, the handover
// reminder every 5 minutes, statistics every hour and the clean-up once a day
// Evidence files (ADR-0011): only when storage is configured
const blobs = config.EVIDENCE_STORAGE_URL || config.EVIDENCE_STORAGE_CONNECTION_STRING
  ? await azureBlobStore({accountUrl: config.EVIDENCE_STORAGE_URL, connectionString: config.EVIDENCE_STORAGE_CONNECTION_STRING, container: config.EVIDENCE_CONTAINER, clientId: config.AZURE_CLIENT_ID})
  : null;
const evidenceFiles = blobs ? evidenceFileService(db, blobs, audit, publish) : undefined;
console.log(blobs ? `Evidence files: kept in the "${config.EVIDENCE_CONTAINER}" container.` : 'Evidence files: no storage set up (EVIDENCE_STORAGE_URL), so files cannot be attached.');
const stats = nightlyStats(db), retention = dataRetention(db, audit, retentionPeriods(config), evidenceFiles?.removeForIncidents);
const periods = Object.entries(retentionPeriods(config)).filter(([, d]) => d);
console.log(periods.length ? `Clean-up: deletes ${periods.map(([k, d]) => `${k} after ${d} days`).join(', ')}.` : 'Clean-up: no retention periods set (RETENTION_*_DAYS), so nothing is deleted.');
jobs = await startJobs(config.DATABASE_URL, {checkDeadlines: deadlineCheck(db, audit, publish, chat.notify), chat: () => chat,
  remindHandover: handoverReminder(db, audit, chat.notify), dailyStats: () => stats.run(), retention: () => retention.run()});

const app = buildApp({store, auth, commands, events, admin: admin(db, audit), runs, handovers: shiftHandovers(db, audit, publish, undefined, chat.notify),
  settings: teamSettings(db, audit, publish), chat, stats, retention, people: people(db, audit, publish), evidenceFiles, version: '0.11.0', appOrigin: config.APP_ORIGIN, logLevel: config.LOG_LEVEL,
  web: config.WEB_DIR ? loadWebPage(config.WEB_DIR) : undefined, hosted: config.DEPLOYMENT === 'hosted'});
if (config.WEB_DIR) console.log(`Serving the web app from ${config.WEB_DIR} at ${config.APP_ORIGIN}/`);

const stop = async () => { await app.close(); await jobs?.stop(); await runs.idle(); await db.$disconnect(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

app.listen({host: config.API_HOST, port: config.API_PORT}).catch(e => {
  app.log.error(e, 'could not start');
  process.exit(1);
});
