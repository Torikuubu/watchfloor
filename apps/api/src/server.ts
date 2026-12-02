/* Starts the API: pnpm --filter @watchfloor/api dev (reads apps/api/.env). */
import {PrismaClient} from '@prisma/client';
import {buildApp} from './app.ts';
import {auditLog} from './audit.ts';
import {databaseAuth, ensureRoles, oidcProvider} from './auth.ts';
import {incidentCommands} from './commands.ts';
import {loadConfig} from './config.ts';
import {eventBus} from './events.ts';
import {PrismaStore} from './db.ts';
import {admin} from './users.ts';

const config = loadConfig();
const db = new PrismaClient();
await ensureRoles(db);
const provider = await oidcProvider(config).catch(e => {
  console.error(`Could not reach the identity provider at ${config.OIDC_ISSUER}. Is it running? (${e.message})`);
  process.exit(1);
});
const audit = auditLog(db), store = new PrismaStore(db), events = eventBus();
const auth = databaseAuth(db, provider, audit, config);
const commands = incidentCommands(db, store, audit, e => events.publish(e));
const app = buildApp({store, auth, commands, events, admin: admin(db, audit), version: '0.4.0', appOrigin: config.APP_ORIGIN, logLevel: config.LOG_LEVEL});

const stop = async () => { await app.close(); await db.$disconnect(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

app.listen({host: config.API_HOST, port: config.API_PORT}).catch(e => {
  app.log.error(e, 'could not start');
  process.exit(1);
});
