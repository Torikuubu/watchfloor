// Starts the API for the browser tests (ADR-0013) on a fresh database of its own:
// drops and re-creates the e2e database, applies the migrations, loads the sample data,
// then runs the API in the foreground (Playwright stops it when the tests end).
// Refuses any database whose name does not end in "_e2e", so it can never reset the
// development database.
import {execFileSync, spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../api');
const url = new URL(process.env.DATABASE_URL || '');
const name = url.pathname.slice(1);
if (!/^[a-z0-9_]+_e2e$/.test(name)) { console.error(`start-api: refusing to reset "${name}"; the browser-test database must end in _e2e`); process.exit(1); }

// The maintenance database on the same server
const admin = new URL(url); admin.pathname = '/postgres'; admin.search = '';
const {PrismaClient} = createRequire(path.join(API_DIR, 'package.json'))('@prisma/client');
const db = new PrismaClient({datasources: {db: {url: admin.href}}});
await db.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
await db.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
await db.$disconnect();

const win = process.platform === 'win32';
const run = args => execFileSync(win ? 'pnpm.cmd' : 'pnpm', args, {cwd: API_DIR, stdio: 'inherit', shell: win, env: process.env});
run(['exec', 'prisma', 'migrate', 'deploy']);
run(['exec', 'tsx', 'prisma/seed.ts']);

const api = spawn(win ? 'pnpm.cmd' : 'pnpm', ['exec', 'tsx', 'src/server.ts'], {cwd: API_DIR, stdio: 'inherit', shell: win, env: process.env});
const stop = () => { api.kill(); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
api.on('exit', code => process.exit(code ?? 0));
