/* Backup, restore and the audit copy (ADR-0008) against real PostgreSQL: a dump of a seeded
   database restores into an empty one with the same rows and an intact audit chain, and the
   audit copy kept outside the database finds a changed or deleted event. */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import {auditLog, compareWithCopy, type ShippedAudit} from '../src/audit.ts';
import {verifyDatabase} from '../src/verify.ts';
import {seed} from '../prisma/seed.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pg: StartedPostgreSqlContainer, source: PrismaClient, restored: PrismaClient;
const copy: ShippedAudit[] = [];
const urlFor = (db: string) => { const u = new URL(pg.getConnectionUri()); u.pathname = `/${db}`; return u.toString(); };
const sh = async (cmd: string[]) => { const r = await pg.exec(cmd); if (r.exitCode !== 0) throw new Error(`${cmd[0]} failed: ${r.output}`); return r.output; };

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16.9-alpine').start();
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: pg.getConnectionUri()}, stdio: 'pipe', shell: process.platform === 'win32'});
  source = new PrismaClient({datasources: {db: {url: pg.getConnectionUri()}}});
  await seed(source);
  const audit = auditLog(source, e => { copy.push(e); });
  for (let i = 0; i < 5; i++) await audit({actorId: `u-${i}`, actorName: `Tester ${i}`, action: 'test.event', target: `T-${i}`, details: {n: i}});
}, 300_000);
afterAll(async () => { await source?.$disconnect(); await restored?.$disconnect(); await pg?.stop(); });

describe('backup and restore', () => {
  it('a dump restores into an empty database with the same rows, every migration and an intact chain', async () => {
    const before = await verifyDatabase(source);
    expect(before.ok).toBe(true);
    const user = pg.getUsername(), db = pg.getDatabase();
    await sh(['pg_dump', '-U', user, '-d', db, '-Fc', '-f', '/tmp/wf.dump']);
    await sh(['createdb', '-U', user, 'restored']);
    await sh(['pg_restore', '-U', user, '-d', 'restored', '--no-owner', '/tmp/wf.dump']);
    restored = new PrismaClient({datasources: {db: {url: urlFor('restored')}}});
    const after = await verifyDatabase(restored);
    expect(after).toEqual(before);
    expect(after.audit.count).toBeGreaterThanOrEqual(5);
    expect(after.rows['Incident']).toBeGreaterThan(0);
  });
  it('reports a missing migration', async () => {
    await restored.$executeRaw`UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = (SELECT max(migration_name) FROM _prisma_migrations)`;
    const r = await verifyDatabase(restored);
    expect(r.ok).toBe(false);
    expect(r.migrations.missing.length).toBe(1);
    await restored.$executeRaw`UPDATE _prisma_migrations SET rolled_back_at = NULL`;
  });
});

describe('the audit copy outside the database', () => {
  it('every event is copied, with its hashes, and matches the database', async () => {
    expect(copy.length).toBe(5);
    expect(copy[0]).toMatchObject({stream: 'audit', action: 'test.event', target: 'T-0'});
    const r = await compareWithCopy(source, copy);
    expect(r).toMatchObject({ok: true, changed: [], missingInDb: []});
  });
  it('finds an event changed or deleted in the database, even when the chain is rebuilt to hide it', async () => {
    // Only someone who can switch off the append-only trigger can do this; the copy still knows
    await restored.$executeRawUnsafe('ALTER TABLE "AuditEvent" DISABLE TRIGGER ALL');
    const [a, b] = [copy[1]!, copy[3]!];
    await restored.$executeRaw`UPDATE "AuditEvent" SET hash = ${'f'.repeat(64)} WHERE seq = ${BigInt(a.seq)}`;
    await restored.$executeRaw`DELETE FROM "AuditEvent" WHERE seq = ${BigInt(b.seq)}`;
    await restored.$executeRawUnsafe('ALTER TABLE "AuditEvent" ENABLE TRIGGER ALL');
    const r = await compareWithCopy(restored, copy);
    expect(r.ok).toBe(false);
    expect(r.changed).toEqual([a.seq]);
    expect(r.missingInDb).toEqual([b.seq]);
  });
});
