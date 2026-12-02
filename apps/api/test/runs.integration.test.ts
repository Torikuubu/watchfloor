/* Automation runs and two-person approval (ADR-0004) against real PostgreSQL.
   Sign-in is faked (fake-auth.ts): the cookie names a role and the person's account is
   "u-<role>". The simulated outcome is fixed per test and runs finish without delay. */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {auditLog, verifyAuditChain} from '../src/audit.ts';
import {PrismaStore} from '../src/db.ts';
import {automationRuns, type RunEvent, type Runs} from '../src/runs.ts';
import {seed} from '../prisma/seed.ts';
import {fakeAuth} from './fake-auth.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:5173';
let pg: StartedPostgreSqlContainer, db: PrismaClient, app: FastifyInstance, runs: Runs, incId: string;
let outcome = true;
const events: RunEvent[] = [];

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16.9-alpine').start();
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: pg.getConnectionUri()}, stdio: 'pipe', shell: process.platform === 'win32'});
  db = new PrismaClient({datasources: {db: {url: pg.getConnectionUri()}}});
  await seed(db);
  runs = automationRuns(db, auditLog(db), e => events.push(e), {delayMs: 0, succeeds: () => outcome});
  app = buildApp({store: new PrismaStore(db), auth: fakeAuth(), runs, version: 'it', appOrigin: ORIGIN, logLevel: 'silent'});
  incId = (await db.incident.findFirstOrThrow({where: {status: {in: ['triage', 'in_progress']}}, orderBy: {id: 'asc'}})).id;
}, 300_000);
afterAll(async () => { await app?.close(); await runs?.idle(); await db?.$disconnect(); await pg?.stop(); });
beforeEach(() => { events.length = 0; outcome = true; });

let n = 0;
// A fresh response action on the test incident
const action = async (text: string, kind = 'Containment') => {
  const id = `${incId}-t${++n}`;
  await db.responseAction.create({data: {id, incidentId: incId, kind, text, state: 'planned'}});
  return id;
};
const ask = (actionId: string, role = 'l3', incident = incId) =>
  app.inject({method: 'POST', url: `/api/v1/incidents/${incident}/runs`, headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: role}, payload: {action: actionId}});
const decide = (runId: string, approve: boolean, role = 'manager') =>
  app.inject({method: 'POST', url: `/api/v1/runs/${runId}/decision`, headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: role}, payload: {approve}});
const actionState = async (id: string) => (await db.responseAction.findUniqueOrThrow({where: {id}})).state;

describe('requesting', () => {
  it('an action that needs approval waits for a second person', async () => {
    const a = await action('Isolate wks-test-01 from the network');
    const r = await ask(a);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({kind: 'isolate', state: 'pending', requestedBy: 'Incident responder (L3)', requestedByMe: true, approvedBy: null});
    expect(await actionState(a)).toBe('in_progress');
    expect(events.map(e => e.type).sort()).toEqual(['incident.changed', 'run.changed']);
    expect(await db.auditEvent.count({where: {action: 'run.requested', target: r.json().id}})).toBe(1);
  });
  it('one live run per action', async () => {
    const a = await action('Isolate wks-test-02 from the network');
    expect((await ask(a)).statusCode).toBe(201);
    expect((await ask(a)).statusCode).toBe(409);
  });
  it('refuses actions without an automation, finished actions and closed incidents', async () => {
    expect((await ask(await action('Write the incident report', 'Remediation'))).json().error.message).toMatch(/No automation/);
    const done = await action('Isolate wks-test-03'); await db.responseAction.update({where: {id: done}, data: {state: 'done'}});
    expect((await ask(done)).statusCode).toBe(400);
    const closed = await db.incident.findFirstOrThrow({where: {status: {in: ['resolved', 'false_positive']}}, include: {actions: true}});
    await db.responseAction.create({data: {id: `${closed.id}-t99`, incidentId: closed.id, kind: 'Containment', text: 'Isolate x', state: 'planned'}});
    expect((await ask(`${closed.id}-t99`, 'l3', closed.id)).json().error.message).toMatch(/closed/);
  });
  it('needs incidents.update', async () => {
    expect((await ask(await action('Isolate wks-test-04'), 'viewer')).statusCode).toBe(403);
  });
});

describe('the two-person rule', () => {
  it('the person who asked cannot approve, even with the permission', async () => {
    const run = (await ask(await action('Isolate wks-test-10'))).json();
    const r = await decide(run.id, true, 'l3'); // l3 has automation.approve, and asked
    expect(r.statusCode).toBe(403);
    expect(r.json().error.message).toMatch(/someone else/);
  });
  it('needs automation.approve', async () => {
    const run = (await ask(await action('Isolate wks-test-11'))).json();
    expect((await decide(run.id, true, 'l2')).statusCode).toBe(403);
  });
  it('a second person approves; the simulated run succeeds and finishes the action', async () => {
    const a = await action('Isolate wks-test-12 from the network');
    await db.incident.update({where: {id: incId}, data: {respondAt: null}});
    const run = (await ask(a)).json();
    const r = await decide(run.id, true, 'manager');
    expect(r.json()).toMatchObject({approvedBy: 'SOC manager', requestedByMe: false});
    // tests finish simulated runs without delay, so it may already have succeeded by the time the answer is read
    expect(['running', 'succeeded']).toContain(r.json().state);
    await runs.idle();
    const after = await db.automationRun.findUniqueOrThrow({where: {id: run.id}, include: {log: {orderBy: {t: 'asc'}}}});
    expect(after.state).toBe('succeeded');
    expect(after.log.map(l => l.text)).toEqual(expect.arrayContaining(['Approved by SOC manager', 'Simulated result: succeeded']));
    expect(await actionState(a)).toBe('done');
    expect((await db.incident.findUniqueOrThrow({where: {id: incId}})).respondAt).not.toBeNull();
    expect(events.filter(e => e.type === 'run.changed').map(e => (e as {state: string}).state)).toEqual(['pending', 'running', 'succeeded']);
  });
  it('a rejection puts the action back to planned', async () => {
    const a = await action('Isolate wks-test-13');
    const run = (await ask(a)).json();
    expect((await decide(run.id, false)).json().state).toBe('rejected');
    expect(await actionState(a)).toBe('planned');
    expect((await decide(run.id, true)).statusCode).toBe(409); // already decided
  });
  it('when two approvers press at the same moment, only one decision counts', async () => {
    const run = (await ask(await action('Isolate wks-test-14'))).json();
    const results = await Promise.all([decide(run.id, true, 'manager'), decide(run.id, false, 'admin')]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
    await runs.idle();
  });
  it('sample runs with no requesting account can be decided by anyone allowed', async () => {
    const sample = await db.automationRun.findFirst({where: {state: 'pending', requestedById: null}});
    if (sample) expect((await decide(sample.id, false, 'l3')).statusCode).toBe(200);
  });
});

describe('running', () => {
  it('actions that need no approval run at once', async () => {
    const a = await action('Block 198.51.100.7 at the perimeter firewall');
    const run = (await ask(a)).json();
    expect(run.state).toBe('running');
    await runs.idle();
    expect((await db.automationRun.findUniqueOrThrow({where: {id: run.id}})).state).toBe('succeeded');
  });
  it('a failed run leaves the action to be done by hand', async () => {
    outcome = false;
    const a = await action('Block 198.51.100.8 at the perimeter firewall');
    const run = (await ask(a)).json();
    await runs.idle();
    expect((await db.automationRun.findUniqueOrThrow({where: {id: run.id}})).state).toBe('failed');
    expect(await actionState(a)).toBe('in_progress');
  });
  it('runs interrupted by a shutdown are marked failed, with the reason', async () => {
    const a = await action('Isolate wks-test-20');
    const run = (await ask(a)).json();
    await db.automationRun.update({where: {id: run.id}, data: {state: 'running'}}); // as if the API stopped mid-run
    expect(await runs.recoverInterrupted()).toBeGreaterThanOrEqual(1);
    const after = await db.automationRun.findUniqueOrThrow({where: {id: run.id}, include: {log: true}});
    expect(after.state).toBe('failed');
    expect(after.log.some(l => /API stopped/.test(l.text))).toBe(true);
  });
});

describe('listing', () => {
  it('lists runs, and the workspace marks the ones you asked for', async () => {
    const pending = await app.inject({url: '/api/v1/runs?state=pending', cookies: {[SESSION_COOKIE]: 'viewer'}});
    expect(pending.statusCode).toBe(200);
    expect(pending.json().items.every((r: {state: string}) => r.state === 'pending')).toBe(true);
    const mine = (await new PrismaStore(db).workspace('u-l3')).runs.filter(r => r.requestedByMe);
    expect(mine.length).toBeGreaterThan(0);
    expect((await new PrismaStore(db).workspace('u-viewer')).runs.some(r => r.requestedByMe)).toBe(false);
  });
  it('every request and decision is audited, and the chain verifies', async () => {
    for (const a of ['run.requested', 'run.approved', 'run.rejected', 'run.succeeded', 'run.failed']) expect(await db.auditEvent.count({where: {action: a}})).toBeGreaterThan(0);
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });
});
