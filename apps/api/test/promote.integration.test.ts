/* Promoting an alert to an incident (ADR-0005) against real PostgreSQL.
   Sign-in is faked (fake-auth.ts): the cookie names a role. Alerts are made per test. */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {auditLog, verifyAuditChain} from '../src/audit.ts';
import {incidentCommands, type ChangeEvent} from '../src/commands.ts';
import {PrismaStore} from '../src/db.ts';
import {seed} from '../prisma/seed.ts';
import {fakeAuth} from './fake-auth.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:5173';
let pg: StartedPostgreSqlContainer, db: PrismaClient, app: FastifyInstance;
const events: ChangeEvent[] = [];

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16.9-alpine').start();
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: pg.getConnectionUri()}, stdio: 'pipe', shell: process.platform === 'win32'});
  db = new PrismaClient({datasources: {db: {url: pg.getConnectionUri()}}});
  await seed(db);
  const store = new PrismaStore(db);
  app = buildApp({store, auth: fakeAuth(), commands: incidentCommands(db, store, auditLog(db), e => events.push(e)), version: 'it', appOrigin: ORIGIN, logLevel: 'silent'});
}, 300_000);
afterAll(async () => { await app?.close(); await db?.$disconnect(); await pg?.stop(); });
beforeEach(() => { events.length = 0; });

let n = 900000;
// A fresh, unpromoted sample alert
const alert = async (over: Partial<{level: number; rule: number; description: string; tactic: string}> = {}) => {
  const id = ++n;
  await db.alert.create({data: {id, t: new Date(), level: 12, rule: 999001, description: 'outbound connection to a known bad address',
    agent: 'wks-test-01', ip: '198.51.100.20', tactic: 'Command and Control', source: 'sample', ...over}});
  return id;
};
const promote = (id: number | string, role = 'l2', origin: string | null = ORIGIN) =>
  app.inject({method: 'POST', url: `/api/v1/alerts/${id}/promote`, headers: origin ? {origin} : {}, cookies: {[SESSION_COOKIE]: role}});

describe('promoting an alert', () => {
  it('opens a new incident named after the alert, on its host, and links the alert', async () => {
    const id = await alert();
    const r = await promote(id);
    expect(r.statusCode).toBe(201);
    const inc = r.json();
    expect(inc).toMatchObject({title: 'Outbound connection to a known bad address', severity: 'high', priority: 'P2', status: 'new', assignee: null,
      host: 'wks-test-01', ip: '198.51.100.20', tactic: 'Command and Control', rule: 999001, level: 12, source: 'sample', version: 1});
    expect(inc.timeline.map((e: {text: string}) => e.text)).toEqual([`Promoted from alert ${id} (rule 999001, level 12)`]);
    expect(inc.correlatedAlerts).toMatchObject([{alert: id, reason: 'Promoted by SOC analyst (L2)'}]);
    expect((await db.alert.findUniqueOrThrow({where: {id}})).incidentId).toBe(inc.id);
    expect(events).toEqual([{type: 'incident.changed', id: inc.id, version: 1}, {type: 'alert.changed', id, incident: inc.id}]);
    expect(await db.auditEvent.count({where: {action: 'alert.promote', target: inc.id}})).toBe(1);
  });

  it('takes the playbook and details of the incident type whose rule raised it', async () => {
    const type = await db.incidentType.findFirstOrThrow();
    const r = await promote(await alert({rule: type.rule, tactic: ''}));
    expect(r.json()).toMatchObject({incidentType: type.name, technique: type.technique, tactic: type.tactic, description: type.description});
  });

  it('severity follows the alert level, as in the web app', async () => {
    expect((await promote(await alert({level: 10}))).json().severity).toBe('medium');
    expect((await promote(await alert({level: 7}))).json().severity).toBe('low');
  });

  it('refuses low-level alerts, unknown alerts and bad IDs', async () => {
    expect((await promote(await alert({level: 6}))).statusCode).toBe(400);
    expect((await promote(123456789)).statusCode).toBe(404);
    expect((await promote('abc')).statusCode).toBe(400);
    expect((await promote('-1')).statusCode).toBe(400);
  });

  it('an alert is promoted once', async () => {
    const id = await alert();
    const first = (await promote(id)).json();
    const again = await promote(id);
    expect(again.statusCode).toBe(409);
    expect(again.json().error.message).toContain(first.id);
  });

  it('when two people press at the same moment, one incident is made', async () => {
    const id = await alert();
    const before = await db.incident.count();
    const results = await Promise.all([promote(id, 'l2'), promote(id, 'l3')]);
    expect(results.map(r => r.statusCode).sort()).toEqual([201, 409]);
    expect(await db.incident.count()).toBe(before + 1);
  });

  it('needs incidents.create and the same origin', async () => {
    const id = await alert();
    expect((await promote(id, 'viewer')).statusCode).toBe(403);
    expect((await promote(id, 'l2', 'https://evil.test')).statusCode).toBe(403);
    expect((await promote(id, 'nobody')).statusCode).toBe(401);
    expect((await db.alert.findUniqueOrThrow({where: {id}})).incidentId).toBeNull();
  });

  it('the audit chain still verifies and holds no alert text', async () => {
    const rows = await db.auditEvent.findMany({where: {action: 'alert.promote'}});
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows.map(r => r.details))).not.toContain('bad address');
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });
});
