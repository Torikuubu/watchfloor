/* Checks the database in DATABASE_URL, for example a server restored from a backup:
   migrations applied, audit chain intact, rows per table. Reads only; exits 1 if a check fails.
     pnpm --filter @watchfloor/api db:verify                   (uses apps/api/.env)
     DATABASE_URL=... pnpm --filter @watchfloor/api db:verify  (another database) */
import {PrismaClient} from '@prisma/client';
import {verifyDatabase} from '../src/verify.ts';

const db = new PrismaClient();
try {
  const r = await verifyDatabase(db);
  console.log(JSON.stringify(r, null, 2));
  console.log(r.ok ? 'OK: every migration is applied and the audit chain verifies.'
    : `NOT OK:${r.migrations.missing.length ? ` ${r.migrations.missing.length} migration(s) missing.` : ''}${r.audit.ok ? '' : ` The audit chain breaks at event ${r.audit.brokenAt}.`}`);
  process.exitCode = r.ok ? 0 : 1;
} finally { await db.$disconnect(); }
