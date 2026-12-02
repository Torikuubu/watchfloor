/* Checks a database after a backup is restored (ADR-0008): every migration in this build is
   applied, the audit chain verifies, and how many rows each table holds (to compare with the
   source). Reads only. Run it with: pnpm --filter @watchfloor/api db:verify */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import type {PrismaClient} from '@prisma/client';
import {verifyAuditChain} from './audit.ts';

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'prisma', 'migrations');

export interface DatabaseReport {
  ok: boolean;
  migrations: {expected: number; applied: number; missing: string[]};
  audit: {ok: boolean; count: number; brokenAt: string | null};
  rows: Record<string, number>;
}

export async function verifyDatabase(db: PrismaClient): Promise<DatabaseReport> {
  const expected = fs.readdirSync(MIGRATIONS, {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name).sort();
  const applied = (await db.$queryRaw<{migration_name: string}[]>`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)
    .map(r => r.migration_name);
  const missing = expected.filter(m => !applied.includes(m));
  const chain = await verifyAuditChain(db);
  const tables = await db.$queryRaw<{table_name: string}[]>`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations' ORDER BY table_name`;
  const rows: Record<string, number> = {};
  // Table names come from the catalogue, not from input; quoted as identifiers all the same
  for (const {table_name} of tables) rows[table_name] = Number((await db.$queryRawUnsafe<{n: bigint}[]>(`SELECT count(*) AS n FROM "${table_name.replace(/"/g, '""')}"`))[0]!.n);
  return {
    ok: !missing.length && chain.ok,
    migrations: {expected: expected.length, applied: applied.length, missing},
    audit: {ok: chain.ok, count: chain.count, brokenAt: chain.ok ? null : String(chain.brokenAt)},
    rows,
  };
}
