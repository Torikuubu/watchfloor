/* Shift handovers (ADR-0006) against real PostgreSQL. Sign-in is faked (fake-auth.ts):
   the cookie names a role and the person's account is "u-<role>". */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {OPEN_STATUSES, WORKSPACE_LIMITS} from '@watchfloor/contracts';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {auditLog, verifyAuditChain} from '../src/audit.ts';
import type {ChangeEvent} from '../src/commands.ts';
import {PrismaStore} from '../src/db.ts';
import {shiftHandovers} from '../src/handovers.ts';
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
  app = buildApp({store: new PrismaStore(db), auth: fakeAuth(), handovers: shiftHandovers(db, auditLog(db), e => events.push(e)),
    version: 'it', appOrigin: ORIGIN, logLevel: 'silent'});
}, 300_000);
afterAll(async () => { await app?.close(); await db?.$disconnect(); await pg?.stop(); });
beforeEach(() => { events.length = 0; });

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const body = (over: object = {}) => ({shift: 'Shift B', window: '14:00–22:00', to: 'Shift C', shiftStart: hoursAgo(8), notes: {},
  observations: 'Steady password spraying against the VPN gateway.', pending: 'Call the infra team about srv-backup-01.', nextSteps: 'Watch vpn-gw-01.',
  breached: 2, agentsDown: 3, ...over});
const sign = (b: object = body(), role = 'l2', origin: string | null = ORIGIN) =>
  app.inject({method: 'POST', url: '/api/v1/handovers', headers: origin ? {origin} : {}, cookies: {[SESSION_COOKIE]: role}, payload: b});

describe('signing a handover', () => {
  it('stores the server\'s own picture of the open incidents, with the signer\'s notes', async () => {
    const open = await db.incident.findMany({where: {status: {in: [...OPEN_STATUSES]}}});
    const first = open[0]!;
    const r = await sign(body({notes: {[first.id]: '  Waiting on the firewall team.  '}}));
    expect(r.statusCode).toBe(201);
    const h = r.json();
    expect(h).toMatchObject({by: 'SOC analyst (L2)', shift: 'Shift B', to: 'Shift C', observations: 'Steady password spraying against the VPN gateway.', nextSteps: 'Watch vpn-gw-01.'});
    expect(h.counts).toMatchObject({open: open.length, breached: 2, down: 3, help: open.filter(i => i.help).length});
    expect(h.incidents.map((x: {id: string}) => x.id).sort()).toEqual(open.map(i => i.id).sort());
    expect(h.incidents.find((x: {id: string}) => x.id === first.id).note).toBe('Waiting on the firewall team.');
    // most severe first
    const rank = {critical: 0, high: 1, medium: 2, low: 3} as Record<string, number>;
    const sev = h.incidents.map((x: {id: string}) => rank[open.find(i => i.id === x.id)!.severity]);
    expect(sev).toEqual([...sev].sort((a: number, b: number) => a - b));
    // pending: the server's open response actions, then the signer's own list
    expect(h.pending.split('\n').at(-1)).toBe('Call the infra team about srv-backup-01.');
    expect(events).toEqual([{type: 'handover.signed', id: h.id}]);
  });

  it('counts incidents opened and closed since the shift started', async () => {
    const start = new Date(Date.now() - 3600_000);
    const opened = await db.incident.count({where: {createdAt: {gte: start}}}), closed = await db.incident.count({where: {resolvedAt: {gte: start}}});
    expect((await sign(body({shiftStart: start.toISOString()}))).json().counts).toMatchObject({opened, closed});
  });

  it('ignores notes for incidents that are not open', async () => {
    const shut = await db.incident.findFirstOrThrow({where: {status: {in: ['resolved', 'false_positive']}}});
    const h = (await sign(body({notes: {[shut.id]: 'should not appear'}}))).json();
    expect(JSON.stringify(h)).not.toContain('should not appear');
  });

  it('later changes to an incident do not change a signed handover', async () => {
    const h = (await sign()).json();
    const x = h.incidents[0];
    await db.incident.update({where: {id: x.id}, data: {title: 'Renamed afterwards'}});
    const again = (await app.inject({url: '/api/v1/handovers', cookies: {[SESSION_COOKIE]: 'viewer'}})).json().items.find((y: {id: number}) => y.id === h.id);
    expect(again.incidents[0].title).toBe(x.title);
    await db.incident.update({where: {id: x.id}, data: {title: x.title}});
  });
});

describe('checks', () => {
  it('needs handover.write and the same origin', async () => {
    expect((await sign(body(), 'viewer')).statusCode).toBe(403);
    expect((await sign(body(), 'l2', 'https://evil.test')).statusCode).toBe(403);
    expect((await sign(body(), 'nobody')).statusCode).toBe(401);
  });

  it('validates the input', async () => {
    for (const bad of [body({shift: ''}), body({to: 'x'.repeat(41)}), body({notes: {'not-an-incident': 'x'}}), body({breached: -1}),
      body({shiftStart: 'yesterday'}), body({extra: true}), body({observations: 'x'.repeat(4001)})]) expect((await sign(bad)).statusCode).toBe(400);
  });

  it('a shift starts in the past and lasts at most a day', async () => {
    expect((await sign(body({shiftStart: hoursAgo(-2)}))).json().error.message).toMatch(/future/);
    expect((await sign(body({shiftStart: hoursAgo(30)}))).json().error.message).toMatch(/24 hours/);
  });

  it('control characters are removed from the text', async () => {
    const h = (await sign(body({nextSteps: 'Check\u0000 the‮ logs'}))).json();
    expect(h.nextSteps).toBe('Check the logs');
  });
});

describe('reading', () => {
  it('anyone who can see incidents can read handovers; the workspace has the newest', async () => {
    const list = await app.inject({url: '/api/v1/handovers', cookies: {[SESSION_COOKIE]: 'viewer'}});
    expect(list.statusCode).toBe(200);
    const items = list.json().items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.map((h: {t: string}) => h.t)).toEqual([...items.map((h: {t: string}) => h.t)].sort().reverse());
    expect((await new PrismaStore(db).workspace()).handovers.map(h => h.id)).toEqual(items.slice(0, WORKSPACE_LIMITS.handovers).map((h: {id: number}) => h.id));
  });

  it('signing is audited with counts only, and the chain verifies', async () => {
    const rows = await db.auditEvent.findMany({where: {action: 'handover.sign'}});
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows.map(r => r.details))).not.toMatch(/password spraying|firewall team|vpn-gw-01/);
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });
});
