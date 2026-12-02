/* Compares the audit log in DATABASE_URL with the copy kept outside the database (ADR-0008).
   The copy is a file of JSON lines, one per event, as the server writes them to its output;
   from Log Analytics, export the ContainerAppConsoleLogs_CL rows whose Log_s contains
   "stream":"audit" (a column holding the JSON line also works). Exits 1 if any event was changed
   or deleted in the database.
     pnpm --filter @watchfloor/api audit:compare -- audit-copy.jsonl */
import fs from 'node:fs';
import {PrismaClient} from '@prisma/client';
import {compareWithCopy, type ShippedAudit} from '../src/audit.ts';

const file = process.argv.slice(2).find(a => a !== '--');
if (!file) { console.error('Give the file with the copied audit lines.'); process.exit(2); }
// Each line is the event itself, or a log-store row with the event in a text column
const parse = (line: string): ShippedAudit | null => {
  try {
    const o = JSON.parse(line);
    if (o && o.stream === 'audit') return o;
    for (const v of Object.values(o ?? {})) if (typeof v === 'string' && v.includes('"stream":"audit"')) { const e = JSON.parse(v); if (e.stream === 'audit') return e; }
  } catch { /* not JSON: skipped */ }
  return null;
};
const copy = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(parse).filter((x): x is ShippedAudit => !!x);
const db = new PrismaClient();
try {
  const r = await compareWithCopy(db, copy);
  console.log(JSON.stringify(r, null, 2));
  console.log(r.ok ? `OK: ${r.checked} events in the database match the copy (${r.notInCopy.length} not in the copy yet).`
    : `NOT OK: ${r.changed.length} changed and ${r.missingInDb.length} missing in the database.`);
  process.exitCode = r.ok ? 0 : 1;
} finally { await db.$disconnect(); }
