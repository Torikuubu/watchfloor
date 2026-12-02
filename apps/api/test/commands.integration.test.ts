/* Incident commands (ADR-0003) against real PostgreSQL: permissions, optimistic locking,
   business rules, audit and live updates. Sign-in is faked (see fake-auth.ts); the
   provider round trip is covered in auth.integration.test.ts. */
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
import {eventBus} from '../src/events.ts';
import {seed} from '../prisma/seed.ts';
import {fakeAuth} from './fake-auth.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:5173';
let pg: StartedPostgreSqlContainer, db: PrismaClient, app: FastifyInstance;
const published: ChangeEvent[] = [];
const bus = eventBus();

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16.9-alpine').start();
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: pg.getConnectionUri()}, stdio: 'pipe', shell: process.platform === 'win32'});
  db = new PrismaClient({datasources: {db: {url: pg.getConnectionUri()}}});
  await seed(db);
  const store = new PrismaStore(db);
  bus.subscribe(e => published.push(e));
  const commands = incidentCommands(db, store, auditLog(db), e => bus.publish(e));
  app = buildApp({store, auth: fakeAuth(), commands, events: bus, version: 'it', appOrigin: ORIGIN, logLevel: 'silent'});
}, 300_000);
afterAll(async () => { await app?.close(); await db?.$disconnect(); await pg?.stop(); });
beforeEach(() => { published.length = 0; });

// origin null: send no Origin header at all
const send = (id: string, expectedVersion: number, command: object, role = 'manager', origin: string | null = ORIGIN) =>
  app.inject({method: 'POST', url: `/api/v1/incidents/${id}/commands`, headers: origin ? {origin} : {}, cookies: {[SESSION_COOKIE]: role},
    payload: {expectedVersion, command}});
const openIncident = async (where: object = {}) => db.incident.findFirstOrThrow({where: {status: {in: ['new', 'triage', 'in_progress', 'contained']}, ...where}});

describe('assigning', () => {
  it('assigns, picks the incident up, records it and bumps the version', async () => {
    const inc = await openIncident({status: 'new', assignee: null});
    const r = await send(inc.id, inc.version, {type: 'assign', assignee: 'Lina Haddad'});
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body).toMatchObject({assignee: 'Lina Haddad', status: 'triage', version: inc.version + 1});
    expect(body.ackAt).not.toBeNull();
    expect(body.timeline.at(-1)).toMatchObject({text: 'Assigned to Lina Haddad', by: 'SOC manager'});
    expect(await db.auditEvent.findFirst({where: {action: 'incident.assign', target: inc.id}})).toMatchObject({details: {from: null, to: 'Lina Haddad'}});
    expect(published).toEqual([{type: 'incident.changed', id: inc.id, version: inc.version + 1}]);
  });
  it('refuses an analyst who is not on the roster', async () => {
    const inc = await openIncident();
    const r = await send(inc.id, inc.version, {type: 'assign', assignee: 'Mallory'});
    expect(r.statusCode).toBe(400);
    expect((await db.incident.findUniqueOrThrow({where: {id: inc.id}})).version).toBe(inc.version);
  });
});

describe('optimistic locking', () => {
  it('a stale version gets 409 with the incident as it is now', async () => {
    const inc = await openIncident();
    await send(inc.id, inc.version, {type: 'setHelp', on: !inc.help});
    const r = await send(inc.id, inc.version, {type: 'addNote', text: 'based on an old copy'});
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('conflict');
    expect(r.json().current.version).toBe(inc.version + 1);
    expect(await db.incidentNote.count({where: {incidentId: inc.id, text: 'based on an old copy'}})).toBe(0);
  });
  it('when two analysts change the same version at once, exactly one wins', async () => {
    const inc = await openIncident();
    const results = await Promise.all([
      send(inc.id, inc.version, {type: 'addNote', text: 'first analyst'}),
      send(inc.id, inc.version, {type: 'addNote', text: 'second analyst'}),
      send(inc.id, inc.version, {type: 'addNote', text: 'third analyst'}),
    ]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409, 409]);
    expect((await db.incident.findUniqueOrThrow({where: {id: inc.id}})).version).toBe(inc.version + 1);
  });
  it('a change that changes nothing keeps the version and writes no audit event', async () => {
    const inc = await openIncident();
    const before = await db.auditEvent.count();
    const r = await send(inc.id, inc.version, {type: 'setHelp', on: inc.help});
    expect(r.statusCode).toBe(200);
    expect(r.json().version).toBe(inc.version);
    expect(await db.auditEvent.count()).toBe(before);
    expect(published).toEqual([]);
  });
});

describe('permissions and origin', () => {
  it('each command needs its own permission', async () => {
    const inc = await openIncident();
    expect((await send(inc.id, inc.version, {type: 'addNote', text: 'x'}, 'viewer')).statusCode).toBe(403);
    expect((await send(inc.id, inc.version, {type: 'assign', assignee: 'Lina Haddad'}, 'l1')).statusCode).toBe(403);
    expect((await send(inc.id, inc.version, {type: 'close', reason: 'benign', lessons: 'x'}, 'l1')).statusCode).toBe(403);
    expect((await send(inc.id, inc.version, {type: 'addNote', text: 'x'}, 'norole')).statusCode).toBe(403);
    expect((await send(inc.id, inc.version, {type: 'addNote', text: 'x'}, 'nobody')).statusCode).toBe(401);
  });
  it('writes must come from the app\'s own origin', async () => {
    const inc = await openIncident();
    expect((await send(inc.id, inc.version, {type: 'addNote', text: 'x'}, 'admin', 'https://evil.test')).statusCode).toBe(403);
    expect((await send(inc.id, inc.version, {type: 'addNote', text: 'x'}, 'admin', null)).statusCode).toBe(403);
  });
  it('malformed commands are rejected before anything is read', async () => {
    const inc = await openIncident();
    expect((await send(inc.id, inc.version, {type: 'setStatus', status: 'resolved'})).statusCode).toBe(400);
    expect((await send(inc.id, inc.version, {type: 'dropTable'})).statusCode).toBe(400);
    expect((await send('INC-1; DROP', inc.version, {type: 'reopen'})).statusCode).toBe(400);
  });
});

describe('closing and reopening', () => {
  it('closing needs lessons learned, records the reason and clears help', async () => {
    let inc = await openIncident();
    expect((await send(inc.id, inc.version, {type: 'close', reason: 'tp_contained', lessons: '  '})).statusCode).toBe(400);
    const r = await send(inc.id, inc.version, {type: 'close', reason: 'fp_tuning', lessons: 'Tune rule 5710 for the VPN range'});
    expect(r.json()).toMatchObject({status: 'false_positive', help: false, closure: {reason: 'fp_tuning', lessons: 'Tune rule 5710 for the VPN range', by: 'SOC manager'}});
    // the lessons stay on the incident, not in the audit log
    const ev = await db.auditEvent.findFirstOrThrow({where: {action: 'incident.close', target: inc.id}});
    expect(JSON.stringify(ev.details)).not.toContain('Tune rule');
    inc = await db.incident.findUniqueOrThrow({where: {id: inc.id}});
    expect((await send(inc.id, inc.version, {type: 'setStatus', status: 'triage'})).statusCode).toBe(400);
    expect((await send(inc.id, inc.version, {type: 'addNote', text: 'notes are allowed after closing'})).statusCode).toBe(200);
    inc = await db.incident.findUniqueOrThrow({where: {id: inc.id}});
    const re = await send(inc.id, inc.version, {type: 'reopen'});
    expect(re.json()).toMatchObject({status: 'triage', closure: null, resolvedAt: null});
  });
});

describe('escalation and response', () => {
  it('escalates only to L3, Lead or Hunt analysts', async () => {
    let inc = await openIncident();
    expect((await send(inc.id, inc.version, {type: 'escalate', owner: 'Kwame Mensah'})).statusCode).toBe(400); // L1
    const r = await send(inc.id, inc.version, {type: 'escalate', owner: 'Chen Wei'});
    expect(r.json()).toMatchObject({escalation: 'Chen Wei', escalatedBy: 'SOC manager'});
    inc = await db.incident.findUniqueOrThrow({where: {id: inc.id}});
    expect((await send(inc.id, inc.version, {type: 'escalate', owner: null})).json().escalation).toBeNull();
  });
  it('completing a containment action records the response time', async () => {
    let inc = await openIncident({respondAt: null});
    const added = await send(inc.id, inc.version, {type: 'addAction', kind: 'Containment', text: 'Block 203.0.113.9 at the firewall'});
    const action = added.json().actions.find((a: {text: string}) => a.text === 'Block 203.0.113.9 at the firewall');
    expect(action.state).toBe('planned');
    inc = await db.incident.findUniqueOrThrow({where: {id: inc.id}});
    const done = await send(inc.id, inc.version, {type: 'setActionState', action: action.id, state: 'done'});
    expect(done.json().respondAt).not.toBeNull();
    expect(done.json().timeline.at(-1).text).toBe('Containment action "Block 203.0.113.9 at the firewall" marked done');
    inc = await db.incident.findUniqueOrThrow({where: {id: inc.id}});
    expect((await send(inc.id, inc.version, {type: 'setActionState', action: 'someone-elses-action', state: 'done'})).statusCode).toBe(404);
  });
  it('evidence cannot be dated in the future', async () => {
    const inc = await openIncident();
    const r = await send(inc.id, inc.version, {type: 'addEvidence', name: 'Proxy log', kind: 'Log export', description: '', source: '', entity: null, hash: null,
      collectedAt: new Date(Date.now() + 3600e3).toISOString()});
    expect(r.statusCode).toBe(400);
  });
});

describe('linking incidents', () => {
  it('a review changes both incidents and announces both', async () => {
    const [a, b] = await db.incident.findMany({where: {status: {in: ['new', 'triage', 'in_progress']}}, take: 2, orderBy: {id: 'asc'}});
    const r = await send(a!.id, a!.version, {type: 'reviewLink', other: b!.id, status: 'confirmed', reason: 'Same attacker IP'});
    expect(r.statusCode).toBe(200);
    expect(r.json().links).toContainEqual(expect.objectContaining({incident: b!.id, status: 'confirmed'}));
    const other = await new PrismaStore(db).getIncident(b!.id);
    expect(other!.links).toContainEqual(expect.objectContaining({incident: a!.id, status: 'confirmed'}));
    expect(other!.version).toBe(b!.version + 1);
    expect(published.map(e => ('id' in e ? e.id : '')).sort()).toEqual([a!.id, b!.id].sort());
  });
});

describe('creating incidents', () => {
  it('creates the next incident with the detection details of its type', async () => {
    const type = await db.incidentType.findFirstOrThrow();
    const r = await app.inject({method: 'POST', url: '/api/v1/incidents', headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: 'manager'},
      payload: {incidentType: type.name, severity: 'high', host: 'srv-web-01', ip: '10.20.1.5', assignee: 'Ama Owusu'}});
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({title: type.name, rule: type.rule, technique: type.technique, assignee: 'Ama Owusu', status: 'triage', priority: 'P2', version: 1});
    const max = Math.max(...(await db.incident.findMany({select: {id: true}})).map(i => Number(i.id.slice(4))));
    expect(r.json().id).toBe(`INC-${max}`);
  });
  it('an L2 analyst can create but not assign', async () => {
    const type = await db.incidentType.findFirstOrThrow();
    const payload = {incidentType: type.name, severity: 'low', host: 'wks-1', ip: '', assignee: 'Ama Owusu'};
    const r = await app.inject({method: 'POST', url: '/api/v1/incidents', headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: 'l2'}, payload});
    expect(r.statusCode).toBe(400);
    const ok = await app.inject({method: 'POST', url: '/api/v1/incidents', headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: 'l2'}, payload: {...payload, assignee: null}});
    expect(ok.statusCode).toBe(201);
  });
  it('unknown types are refused', async () => {
    const r = await app.inject({method: 'POST', url: '/api/v1/incidents', headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: 'manager'},
      payload: {incidentType: 'Made up', severity: 'low', host: 'x', ip: '', assignee: null}});
    expect(r.statusCode).toBe(400);
  });
});

describe('live updates', () => {
  it('a signed-in viewer hears about a change made by someone else', async () => {
    const url = await app.listen({host: '127.0.0.1', port: 0});
    const ctrl = new AbortController();
    const res = await fetch(`${url}/api/v1/events`, {headers: {cookie: `${SESSION_COOKIE}=viewer`}, signal: ctrl.signal});
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader(), dec = new TextDecoder();
    let buf = '';
    const next = async () => { for (;;) { const m = buf.match(/data: (.*)\n\n/); if (m) { buf = buf.slice(buf.indexOf(m[0]) + m[0].length); return JSON.parse(m[1]!); }
      const {value} = await reader.read(); buf += dec.decode(value); } };
    expect((await next()).type).toBe('hello');
    const inc = await openIncident();
    await send(inc.id, inc.version, {type: 'addNote', text: 'heard live'});
    expect(await next()).toEqual({type: 'incident.changed', id: inc.id, version: inc.version + 1});
    ctrl.abort();
  });
  it('the stream needs a session with incidents.view', async () => {
    expect((await app.inject({url: '/api/v1/events'})).statusCode).toBe(401);
    expect((await app.inject({url: '/api/v1/events', cookies: {[SESSION_COOKIE]: 'norole'}})).statusCode).toBe(403);
  });
});

describe('audit', () => {
  it('every command was audited and the chain still verifies', async () => {
    const kinds = new Set((await db.auditEvent.findMany({select: {action: true}})).map(a => a.action));
    for (const k of ['incident.assign', 'incident.close', 'incident.reopen', 'incident.escalate', 'incident.addAction', 'incident.setActionState',
      'incident.reviewLink', 'incident.create', 'incident.addNote']) expect(kinds).toContain(k);
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
    const all = JSON.stringify(await db.auditEvent.findMany(), (_k, v) => (typeof v === 'bigint' ? String(v) : v));
    expect(all).not.toMatch(/first analyst|heard live|Same attacker IP/);
  });
});
