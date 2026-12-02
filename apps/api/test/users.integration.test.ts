/* Users and roles against real PostgreSQL. Sign-in is faked: the session cookie names
   a role and the signed-in person's ID is "u-<role>" (fake-auth.ts). */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {auditLog, verifyAuditChain} from '../src/audit.ts';
import {databaseAuth, ensureRoles, sha256} from '../src/auth.ts';
import {PrismaStore} from '../src/db.ts';
import {admin} from '../src/users.ts';
import {fakeAuth} from './fake-auth.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:5173';
let pg: StartedPostgreSqlContainer, db: PrismaClient, app: FastifyInstance;
const ISS = 'http://idp.test';

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16.9-alpine').start();
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: pg.getConnectionUri()}, stdio: 'pipe', shell: process.platform === 'win32'});
  db = new PrismaClient({datasources: {db: {url: pg.getConnectionUri()}}});
  await ensureRoles(db);
  const mk = (id: string, roleId: string | null, name: string) => db.user.create({data: {id, issuer: ISS, subject: id, username: id, name, roleId}});
  await mk('u-admin', 'admin', 'Ada Admin');          // the signed-in administrator
  await mk('x-admin2', 'admin', 'Second Admin');
  await mk('x-analyst', 'l2', 'Alex Analyst');
  await mk('x-newcomer', null, 'Nia Newcomer');
  app = buildApp({store: new PrismaStore(db), auth: fakeAuth(), admin: admin(db, auditLog(db)), version: 'it', appOrigin: ORIGIN, logLevel: 'silent'});
}, 300_000);
afterAll(async () => { await app?.close(); await db?.$disconnect(); await pg?.stop(); });

const get = (url: string, role = 'admin') => app.inject({url, cookies: {[SESSION_COOKIE]: role}});
const post = (url: string, payload: object, role = 'admin', origin: string | null = ORIGIN) =>
  app.inject({method: 'POST', url, payload, headers: origin ? {origin} : {}, cookies: {[SESSION_COOKIE]: role}});

describe('who can see and change accounts', () => {
  it('only roles with admin.users', async () => {
    expect((await get('/api/v1/users')).statusCode).toBe(200);
    for (const role of ['manager', 'l3', 'viewer', 'norole']) expect((await get('/api/v1/users', role)).statusCode).toBe(403);
    expect((await get('/api/v1/users', 'nobody')).statusCode).toBe(401);
    expect((await post('/api/v1/users/x-analyst', {type: 'setRole', role: 'l3'}, 'manager')).statusCode).toBe(403);
  });
  it('lists accounts with their roles, and roles with their permissions and member counts', async () => {
    const users = (await get('/api/v1/users')).json().items;
    expect(users.find((u: {id: string}) => u.id === 'x-newcomer')).toMatchObject({role: null, active: true});
    const roles = (await get('/api/v1/roles')).json().items;
    expect(roles[0]).toMatchObject({id: 'admin', locked: true, users: 2});
    expect(roles.find((r: {id: string}) => r.id === 'l2').permissions).toContain('incidents.close');
  });
  it('changes must come from the app', async () => {
    expect((await post('/api/v1/users/x-analyst', {type: 'setRole', role: 'l3'}, 'admin', null)).statusCode).toBe(403);
    expect((await post('/api/v1/users/x-analyst', {type: 'setRole', role: 'l3'}, 'admin', 'https://evil.test')).statusCode).toBe(403);
  });
});

describe('assigning roles', () => {
  it('gives a newcomer a role, and audits it', async () => {
    const r = await post('/api/v1/users/x-newcomer', {type: 'setRole', role: 'l1'});
    expect(r.statusCode).toBe(200);
    expect(r.json().role).toEqual({id: 'l1', name: 'Triage analyst (L1)'});
    expect(await db.auditEvent.findFirst({where: {action: 'role.granted', target: 'x-newcomer'}})).toMatchObject({actorName: 'Administrator', details: {from: null, to: 'l1'}});
  });
  it('refuses unknown roles and accounts', async () => {
    expect((await post('/api/v1/users/x-analyst', {type: 'setRole', role: 'superuser'})).statusCode).toBe(400);
    expect((await post('/api/v1/users/no-such-user', {type: 'setRole', role: 'l1'})).statusCode).toBe(404);
    expect((await post('/api/v1/users/x-analyst', {type: 'makeGod'})).statusCode).toBe(400);
  });
  it('nobody changes their own role or switches off their own account', async () => {
    expect((await post('/api/v1/users/u-admin', {type: 'setRole', role: 'viewer'})).json().error.message).toMatch(/your own role/);
    expect((await post('/api/v1/users/u-admin', {type: 'setActive', active: false})).json().error.message).toMatch(/your own account/);
  });
  it('the last active administrator cannot be demoted or switched off', async () => {
    // Make the signed-in person no longer an administrator in the database, leaving x-admin2 as the only one
    await db.user.update({where: {id: 'u-admin'}, data: {roleId: 'manager'}});
    try {
      expect((await post('/api/v1/users/x-admin2', {type: 'setRole', role: 'l2'})).json().error.message).toMatch(/At least one active administrator/);
      expect((await post('/api/v1/users/x-admin2', {type: 'setActive', active: false})).statusCode).toBe(400);
      expect((await db.user.findUniqueOrThrow({where: {id: 'x-admin2'}})).roleId).toBe('admin');
    } finally { await db.user.update({where: {id: 'u-admin'}, data: {roleId: 'admin'}}); }
    // With another administrator present, demoting is fine
    expect((await post('/api/v1/users/x-admin2', {type: 'setRole', role: 'l3'})).statusCode).toBe(200);
  });
});

describe('switching accounts off and on', () => {
  it('ends the account\'s sessions at once, and audits it', async () => {
    await db.session.create({data: {idHash: 'h1', userId: 'x-analyst', expiresAt: new Date(Date.now() + 3600e3)}});
    const r = await post('/api/v1/users/x-analyst', {type: 'setActive', active: false});
    expect(r.json().active).toBe(false);
    expect(await db.session.count({where: {userId: 'x-analyst'}})).toBe(0);
    expect(await db.auditEvent.count({where: {action: 'user.disabled', target: 'x-analyst'}})).toBe(1);
    expect((await post('/api/v1/users/x-analyst', {type: 'setActive', active: true})).json().active).toBe(true);
  });
  it('a change that changes nothing is not audited', async () => {
    const before = await db.auditEvent.count();
    await post('/api/v1/users/x-analyst', {type: 'setActive', active: true});
    expect(await db.auditEvent.count()).toBe(before);
  });
});

describe('linking accounts to analysts (ADR-0012)', () => {
  const link = (user: string, analyst: string | null) => post(`/api/v1/users/${user}`, {type: 'setAnalyst', analyst});
  it('links an account to an analyst on the roster, shows it, and audits from and to', async () => {
    await db.analyst.createMany({data: [{id: 'a1', name: 'Ama Owusu', tier: 'L2'}, {id: 'a2', name: 'Kofi Mensah', tier: 'L1'}, {id: 'gone', name: 'Former Analyst', tier: 'L1', active: false}]});
    const r = await link('x-analyst', 'a1');
    expect(r.statusCode).toBe(200);
    expect(r.json().analyst).toEqual({id: 'a1', name: 'Ama Owusu'});
    expect((await get('/api/v1/users')).json().items.find((u: {id: string}) => u.id === 'x-analyst').analyst).toEqual({id: 'a1', name: 'Ama Owusu'});
    expect(await db.auditEvent.findFirst({where: {action: 'user.analyst', target: 'x-analyst'}})).toMatchObject({details: {from: null, to: 'a1'}});
  });
  it('one account per analyst: a second link is refused with who has it', async () => {
    const r = await link('x-newcomer', 'a1');
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toMatch(/already linked to the account of Alex Analyst/);
    expect((await db.user.findUniqueOrThrow({where: {id: 'x-newcomer'}})).analystId).toBeNull();
  });
  it('refuses analysts not on the roster, and bad IDs', async () => {
    expect((await link('x-newcomer', 'gone')).json().error.message).toMatch(/not on the roster/);
    expect((await link('x-newcomer', 'nobody')).statusCode).toBe(400);
    expect((await link('x-newcomer', 'a b!')).statusCode).toBe(400);
    expect((await link('no-such-user', 'a2')).statusCode).toBe(404);
  });
  it('an administrator may link their own account; linking again changes nothing', async () => {
    expect((await link('u-admin', 'a2')).json().analyst).toEqual({id: 'a2', name: 'Kofi Mensah'});
    const before = await db.auditEvent.count();
    await link('u-admin', 'a2');
    expect(await db.auditEvent.count()).toBe(before);
  });
  it('needs admin.users and the app\'s origin', async () => {
    expect((await post('/api/v1/users/x-newcomer', {type: 'setAnalyst', analyst: 'a2'}, 'manager')).statusCode).toBe(403);
    expect((await post('/api/v1/users/x-newcomer', {type: 'setAnalyst', analyst: 'a2'}, 'admin', 'https://evil.test')).statusCode).toBe(403);
  });
  it('the signed-in person carries the link; a link to someone who left the roster counts as none', async () => {
    const auth = databaseAuth(db, {authorizationUrl: () => '', exchange: async () => { throw new Error('unused'); }, endSessionUrl: () => null}, auditLog(db),
      {SESSION_IDLE_MINUTES: 30, SESSION_MAX_HOURS: 12, BOOTSTRAP_ADMIN_USERNAME: undefined});
    await db.session.create({data: {idHash: sha256('sid-analyst'), userId: 'x-analyst', expiresAt: new Date(Date.now() + 3600e3)}});
    expect((await auth.principal('sid-analyst'))!.analyst).toEqual({id: 'a1', name: 'Ama Owusu'});
    await db.analyst.update({where: {id: 'a1'}, data: {active: false}});
    try { expect((await auth.principal('sid-analyst'))!.analyst).toBeNull(); }
    finally { await db.analyst.update({where: {id: 'a1'}, data: {active: true}}); }
  });
  it('unlinks, audited', async () => {
    expect((await link('x-analyst', null)).json().analyst).toBeNull();
    expect(await db.auditEvent.findFirst({where: {action: 'user.analyst', target: 'x-analyst'}, orderBy: {seq: 'desc'}})).toMatchObject({details: {from: 'a1', to: null}});
    // now someone else may have a1
    expect((await link('x-newcomer', 'a1')).statusCode).toBe(200);
  });
});

describe('role permissions', () => {
  it('edits a role and audits what was added and removed', async () => {
    const r = await post('/api/v1/roles/l1', {permissions: ['incidents.view', 'incidents.create', 'analytics.view']});
    expect(r.statusCode).toBe(200);
    expect(r.json().permissions).toEqual(['analytics.view', 'incidents.create', 'incidents.view']);
    const ev = await db.auditEvent.findFirstOrThrow({where: {action: 'role.permissions', target: 'l1'}});
    expect(ev.details).toMatchObject({added: 'analytics.view', removed: 'agents.view,floor.view,incidents.update,terminal.use'});
  });
  it('the Administrator role cannot be changed; unknown permissions are refused', async () => {
    expect((await post('/api/v1/roles/admin', {permissions: []})).json().error.message).toMatch(/every permission/);
    expect((await post('/api/v1/roles/l1', {permissions: ['root.everything']})).statusCode).toBe(400);
    expect((await post('/api/v1/roles/nope', {permissions: []})).statusCode).toBe(404);
  });
  it('the audit chain still verifies', async () => {
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });
});
