/* The roster, the agents and the sample history (ADR-0010) against real PostgreSQL.
   Sign-in is faked (fake-auth.ts): the cookie names a role. */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {auditLog, verifyAuditChain} from '../src/audit.ts';
import type {ChangeEvent} from '../src/commands.ts';
import {PrismaStore} from '../src/db.ts';
import {alertHours, people} from '../src/people.ts';
import {seed} from '../prisma/seed.ts';
import {DESK_IDS} from '@watchfloor/contracts';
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
  app = buildApp({store: new PrismaStore(db), auth: fakeAuth(), people: people(db, auditLog(db), e => { events.push(e); }),
    version: 'it', appOrigin: ORIGIN, logLevel: 'silent'});
}, 300_000);
afterAll(async () => { await app?.close(); await db?.$disconnect(); await pg?.stop(); });
beforeEach(() => { events.length = 0; });

const move = (id: string, body: object, role = 'manager') =>
  app.inject({method: 'POST', url: `/api/v1/people/${id}`, headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: role}, payload: body});
const desk = async (id: string) => (await db.analyst.findUniqueOrThrow({where: {id}})).desk;
// A desk on the floor plan that nobody sits at
const freeDesk = async () => {
  const taken = new Set((await db.analyst.findMany({where: {desk: {not: null}}})).map(p => p.desk));
  return DESK_IDS.find(d => !taken.has(d))!;
};

describe('the sample loader', () => {
  it('loads the roster: the floor crew with desks and presence, and the two off-shift crews', async () => {
    const ws = await new PrismaStore(db).workspace();
    expect(ws.people.length).toBe(31);
    expect(ws.people.filter(p => p.onFloor).every(p => p.shift === 'B' && p.desk)).toBe(true);
    expect(ws.people.filter(p => !p.onFloor).map(p => p.shift).sort()).toEqual([...Array(7).fill('A'), ...Array(7).fill('C')]);
    expect(new Set(ws.people.map(p => p.desk).filter(Boolean)).size).toBe(17);
    expect(ws.people.some(p => p.presence === 'away')).toBe(true);
  });
  it('loads the agents, marked sample', async () => {
    const ws = await new PrismaStore(db).workspace();
    expect(ws.agents.length).toBe(44);
    expect(ws.agents.every(a => a.source === 'sample')).toBe(true);
    expect(ws.agents.some(a => a.status === 'disconnected')).toBe(true);
  });
  it('loads 14 days of past incidents, closed and marked sample, and the signed past handovers', async () => {
    const past = await db.incident.findMany({where: {title: {endsWith: '(sample history)'}}, include: {timeline: true}});
    expect(past.length).toBe(298);
    expect(past.every(i => i.source === 'sample' && ['resolved', 'false_positive'].includes(i.status) && i.resolvedAt && i.closedBy && i.timeline.length >= 2)).toBe(true);
    expect(past.every(i => Number(i.id.slice(4)) < 4000)).toBe(true);
    const oldest = Math.min(...past.map(i => i.createdAt.getTime()));
    expect(Date.now() - oldest).toBeLessThanOrEqual(15 * 24 * 3600_000);
    // within the workspace's 14 days, so Analytics sees them
    expect((await new PrismaStore(db).workspace()).incidents.length).toBeGreaterThan(250);
    expect(await db.handover.count({where: {source: 'sample'}})).toBe(38);
  });
  it('runs again without duplicating, and keeps handovers signed in the app', async () => {
    await db.handover.create({data: {t: new Date(), by: 'Ada', shift: 'Shift B', to: 'Shift C', shiftStart: new Date(), opened: 0, closed: 0, open: 0, breached: 0, help: 0, down: 0}});
    await seed(db);
    expect(await db.incident.count({where: {title: {endsWith: '(sample history)'}}})).toBe(298);
    expect(await db.agent.count()).toBe(44);
    expect(await db.handover.count({where: {source: 'live'}})).toBe(1);
  });
});

describe('alerts per hour', () => {
  it('counts the stored alerts in each of the last 336 hours, oldest first', async () => {
    const end = new Date();
    const hours = await alertHours(db, end);
    expect(hours.length).toBe(336);
    expect(hours.reduce((a, b) => a + b, 0)).toBe(await db.alert.count({where: {t: {gt: new Date(end.getTime() - 336 * 3600_000), lte: end}}}));
    const newest = await db.alert.findFirstOrThrow({orderBy: {t: 'desc'}});
    expect(hours[335 - Math.floor((end.getTime() - newest.t.getTime()) / 3600_000)]).toBeGreaterThan(0);
  });
});

describe('seating and presence', () => {
  it('moving someone to a taken desk swaps the two, audited and announced', async () => {
    const [a, b] = await db.analyst.findMany({where: {onFloor: true}, orderBy: {id: 'asc'}, take: 2});
    const r = await move(a!.id, {desk: b!.desk});
    expect(r.statusCode).toBe(200);
    expect(await desk(a!.id)).toBe(b!.desk);
    expect(await desk(b!.id)).toBe(a!.desk);
    expect(r.json().items.find((p: {id: string}) => p.id === a!.id).desk).toBe(b!.desk);
    expect(events.map(e => e.type === 'people.changed' && e.id).sort()).toEqual([a!.id, b!.id].sort());
    expect(await db.auditEvent.count({where: {action: 'person.desk'}})).toBe(2);
  });
  it('moving to a free desk', async () => {
    const a = await db.analyst.findFirstOrThrow({where: {onFloor: true}, orderBy: {id: 'desc'}});
    const free = await freeDesk();
    expect((await move(a.id, {desk: free})).statusCode).toBe(200);
    expect(await desk(a.id)).toBe(free);
  });
  it('marks someone away and back', async () => {
    const a = await db.analyst.findFirstOrThrow({where: {onFloor: true, presence: 'online'}});
    expect((await move(a.id, {presence: 'away'})).statusCode).toBe(200);
    expect((await db.analyst.findUniqueOrThrow({where: {id: a.id}})).presence).toBe('away');
    expect(events).toEqual([{type: 'people.changed', id: a.id}]);
    await move(a.id, {presence: 'online'});
  });
  it('two moves to the same desk at once never put two people at one desk', async () => {
    const [a, b] = await db.analyst.findMany({where: {onFloor: true}, orderBy: {id: 'asc'}, skip: 3, take: 2});
    const free = await freeDesk();
    await Promise.all([move(a!.id, {desk: free}), move(b!.id, {desk: free})]);
    const desks = (await db.analyst.findMany({where: {desk: {not: null}}})).map(p => p.desk);
    expect(new Set(desks).size).toBe(desks.length);
  });
  it('refuses off-floor people, unknown people, bad desks and empty changes; needs floor.manage', async () => {
    const off = await db.analyst.findFirstOrThrow({where: {onFloor: false}});
    expect((await move(off.id, {desk: 'A1'})).statusCode).toBe(400);
    expect((await move('nobody', {presence: 'away'})).statusCode).toBe(404);
    for (const bad of [{desk: 'the window'}, {desk: 'Z9'}, {}, {presence: 'asleep'}, {desk: 'A1', extra: 1}]) expect((await move('a1', bad)).statusCode).toBe(400);
    expect((await move('a1', {presence: 'away'}, 'l2')).statusCode).toBe(403);
  });
  it('an analyst whose account is linked to them (ADR-0012) sets their own presence, and nothing else', async () => {
    const a1 = await db.analyst.findUniqueOrThrow({where: {id: 'a1'}});
    const to = a1.presence === 'away' ? 'online' : 'away';
    const r = await move('a1', {presence: to}, 'l1@a1');
    expect(r.statusCode).toBe(200);
    expect((await db.analyst.findUniqueOrThrow({where: {id: 'a1'}})).presence).toBe(to);
    const audit = await db.auditEvent.findFirstOrThrow({where: {action: 'person.presence', target: 'a1'}, orderBy: {seq: 'desc'}});
    expect(audit.actorId).toBe('u-l1-a1');
    // not someone else's presence, and not their own desk (seating is the shift lead's)
    expect((await move('a2', {presence: 'away'}, 'l1@a1')).statusCode).toBe(403);
    const before = await desk('a1');
    const own = await move('a1', {desk: await freeDesk()}, 'l1@a1');
    expect(own.statusCode).toBe(403);
    expect(own.json().error.message).toMatch(/shift lead/);
    expect(await desk('a1')).toBe(before);
    // and still the same origin only
    expect((await app.inject({method: 'POST', url: '/api/v1/people/a1', headers: {origin: 'https://evil.test'}, cookies: {[SESSION_COOKIE]: 'l1@a1'}, payload: {presence: 'online'}})).statusCode).toBe(403);
    await move('a1', {presence: a1.presence}, 'l1@a1');
  });
  it('the audit chain still verifies', async () => {
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });
});
