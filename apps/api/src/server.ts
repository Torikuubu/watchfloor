/* Starts the API: pnpm --filter @watchfloor/api dev (reads apps/api/.env). */
import {PrismaClient} from '@prisma/client';
import {buildApp} from './app.ts';
import {auditLog} from './audit.ts';
import {databaseAuth, ensureRoles, oidcProvider} from './auth.ts';
import {chatDelivery} from './chat.ts';
import {incidentCommands} from './commands.ts';
import {loadConfig} from './config.ts';
import {deadlineCheck} from './deadlines.ts';
import {eventBus} from './events.ts';
import {PrismaStore} from './db.ts';
import {shiftHandovers} from './handovers.ts';
import {startJobs, type JobRunner} from './jobs.ts';
import {automationRuns} from './runs.ts';
import {teamSettings} from './settings.ts';
import {admin} from './users.ts';

const config = loadConfig();
const db = new PrismaClient();
await ensureRoles(db);
const provider = await oidcProvider(config).catch(e => {
  console.error(`Could not reach the identity provider at ${config.OIDC_ISSUER}. Is it running? (${e.message})`);
  process.exit(1);
});
const audit = auditLog(db), store = new PrismaStore(db), events = eventBus();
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

// Background jobs (ADR-0007): the deadline check every minute and the Teams/Slack deliveries
jobs = await startJobs(config.DATABASE_URL, {checkDeadlines: deadlineCheck(db, audit, publish, chat.notify), chat: () => chat});

const app = buildApp({store, auth, commands, events, admin: admin(db, audit), runs, handovers: shiftHandovers(db, audit, publish, undefined, chat.notify),
  settings: teamSettings(db, audit, publish), chat, version: '0.7.0', appOrigin: config.APP_ORIGIN, logLevel: config.LOG_LEVEL});

const stop = async () => { await app.close(); await jobs?.stop(); await runs.idle(); await db.$disconnect(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

app.listen({host: config.API_HOST, port: config.API_PORT}).catch(e => {
  app.log.error(e, 'could not start');
  process.exit(1);
});
