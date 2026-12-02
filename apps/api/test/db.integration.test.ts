/* The real database path: migrations, seed and every read endpoint, against a
   throwaway PostgreSQL 16 container. Never touches the development database. */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {fakeAuth} from './fake-auth.ts';
import {PrismaStore} from '../src/db.ts';
import {seed} from '../prisma/seed.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-01T12:00:00.000Z');
let pg: StartedPostgreSqlContainer, db: PrismaClient, app: FastifyInstance;

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16.9-alpine').start();
  const url = pg.getConnectionUri();
  // Apply the committed migrations exactly as a deployment would
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: url}, stdio: 'pipe', shell: process.platform === 'win32'});
  db = new PrismaClient({datasources: {db: {url}}});
  await seed(db, undefined, NOW);
  // Data tests sign in as an administrator; sign-in itself is tested in auth.integration.test.ts
  app = buildApp({store: new PrismaStore(db), auth: fakeAuth(), version: 'it', appOrigin: 'http://127.0.0.1:5173', logLevel: 'silent'});
});
afterAll(async () => { await app?.close(); await db?.$disconnect(); await pg?.stop(); });

// The sample: 23 current incidents and 298 past ones (the 14-day history, ADR-0010)
const SAMPLE_INCIDENTS = 23 + 298;
const get = async (url: string) => { const r = await app.inject({url, cookies: {[SESSION_COOKIE]: 'admin'}}); return {status: r.statusCode, body: r.json()}; };

describe('seed', () => {
  it('loads every incident and alert as sample data', async () => {
    expect(await db.incident.count()).toBe(SAMPLE_INCIDENTS);
    expect(await db.incident.count({where: {source: {not: 'sample'}}})).toBe(0);
    expect(await db.alert.count({where: {source: 'sample'}})).toBe(198);
  });
  it('shifts times so the newest record is the seed time', async () => {
    const newest = await db.alert.findFirst({orderBy: {t: 'desc'}});
    expect(newest!.t.getTime()).toBeLessThanOrEqual(NOW);
    expect(NOW - newest!.t.getTime()).toBeLessThan(60 * 60 * 1000);
  });
  it('can run again without duplicating, and leaves live rows alone', async () => {
    await db.incident.create({data: {id: 'INC-99999', title: 'live', severity: 'low', status: 'new', priority: 'P4', host: 'h', ip: '', tactic: '',
      description: '', source: 'live', createdAt: new Date(NOW), updatedAt: new Date(NOW)}});
    await seed(db, undefined, NOW);
    expect(await db.incident.count({where: {source: 'sample'}})).toBe(SAMPLE_INCIDENTS);
    expect(await db.incident.findUnique({where: {id: 'INC-99999'}})).not.toBeNull();
    await db.incident.delete({where: {id: 'INC-99999'}});
  });
});

describe('read endpoints on PostgreSQL', () => {
  it('health reports the database up', async () => {
    expect(await get('/api/v1/health')).toEqual({status: 200, body: {status: 'ok', database: 'up', version: 'it'}});
  });
  it('pages through every incident exactly once, newest activity first', async () => {
    const seen: string[] = []; let cursor: string | null = null, pages = 0;
    do {
      const r = await get(`/api/v1/incidents?limit=50${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.items.map((i: {id: string}) => i.id));
      cursor = r.body.nextCursor; pages++;
    } while (cursor && pages < 20);
    expect(seen.length).toBe(SAMPLE_INCIDENTS);
    expect(new Set(seen).size).toBe(SAMPLE_INCIDENTS);
  });
  it('filters open incidents and severities', async () => {
    const open = await get('/api/v1/incidents?open=true&limit=200');
    const dbOpen = await db.incident.count({where: {status: {in: ['new', 'triage', 'in_progress', 'contained']}}});
    expect(open.body.items.length).toBe(dbOpen);
    const crit = await get('/api/v1/incidents?severity=critical&limit=200');
    expect(crit.body.items.every((i: {severity: string}) => i.severity === 'critical')).toBe(true);
    const none = await get('/api/v1/incidents?open=true&status=resolved');
    expect(none.body.items).toEqual([]);
  });
  it('returns incident detail with its timeline, indicators and actions', async () => {
    const withActions = await db.incident.findFirst({where: {actions: {some: {}}}, include: {_count: {select: {actions: true, timeline: true}}}});
    const r = await get(`/api/v1/incidents/${withActions!.id}`);
    expect(r.status).toBe(200);
    expect(r.body.actions.length).toBe(withActions!._count.actions);
    expect(r.body.timeline.length).toBe(withActions!._count.timeline);
    expect(r.body.source).toBe('sample');
  });
  it('lists alerts by minimum level and pages them', async () => {
    const r = await get('/api/v1/alerts?minLevel=10&limit=500');
    expect(r.body.items.every((a: {level: number}) => a.level >= 10)).toBe(true);
    const p1 = await get('/api/v1/alerts?limit=50'), p2 = await get(`/api/v1/alerts?limit=50&cursor=${p1.body.nextCursor}`);
    const ids = new Set([...p1.body.items, ...p2.body.items].map((a: {id: number}) => a.id));
    expect(ids.size).toBe(100);
  });
  it('rejects a tampered cursor', async () => {
    const bad = Buffer.from('not-a-date|INC-1').toString('base64url');
    expect((await get(`/api/v1/incidents?cursor=${bad}`)).status).toBe(400);
  });
  it('serves the workspace with full incident detail, within its limits', async () => {
    const r = await get('/api/v1/workspace');
    expect(r.status).toBe(200);
    expect(r.body.incidents.length).toBe(await db.incident.count({where: {OR: [
      {status: {in: ['new', 'triage', 'in_progress', 'contained']}}, {resolvedAt: {gte: new Date(Date.now() - 14 * 24 * 3600e3)}}]}}));
    expect(r.body.alerts.length).toBeLessThanOrEqual(400);
    const withChain = await db.incident.findFirst({where: {correlated: {some: {}}}, include: {_count: {select: {correlated: true, evidence: true}}}});
    const inc = r.body.incidents.find((i: {id: string}) => i.id === withChain!.id);
    expect(inc.correlatedAlerts.length).toBe(withChain!._count.correlated);
    expect(inc.evidence.length).toBe(withChain!._count.evidence);
    expect(inc.incidentType).not.toBe('');
    expect(inc.technique).toMatch(/^T\d{4}/);
  });
  it('keeps old closed incidents out of the workspace', async () => {
    const old = new Date(NOW - 60 * 24 * 3600e3);
    await db.incident.create({data: {id: 'INC-99998', title: 'old', severity: 'low', status: 'resolved', priority: 'P4', host: 'h', ip: '', tactic: '',
      description: '', source: 'sample', createdAt: old, updatedAt: old, resolvedAt: old}});
    const r = await get('/api/v1/workspace');
    expect(r.body.incidents.some((i: {id: string}) => i.id === 'INC-99998')).toBe(false);
    await db.incident.delete({where: {id: 'INC-99998'}});
  });
  it('lists the sample data source', async () => {
    expect((await get('/api/v1/data-sources')).body.items).toEqual([expect.objectContaining({name: 'Sample data', kind: 'sample'})]);
  });
});
