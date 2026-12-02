/* Audit log (ADR-0002): append-only and tamper-evident.
   hash = SHA-256(prevHash + canonical JSON of the event). A database trigger rejects
   UPDATE, DELETE and TRUNCATE; verifyAuditChain() finds any gap or edit.
   Never put tokens, session IDs, codes, secrets or incident text in an event. */
import {createHash} from 'node:crypto';
import type {Prisma, PrismaClient} from '@prisma/client';

export interface AuditInput {
  actorId?: string | null;
  actorName: string;
  action: string;          // e.g. auth.signin, auth.signin_failed, auth.signout, user.created, role.granted
  target?: string | null;
  ip?: string;
  userAgent?: string;
  details?: Record<string, string | number | boolean | null>;
}
export type AuditLog = (e: AuditInput) => Promise<void>;

const GENESIS = '0'.repeat(64);
// Fixed field order and sorted keys, so the same event always hashes the same way
// (PostgreSQL jsonb reorders object keys, so details must not depend on insertion order)
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted((v as Record<string, unknown>)[k])])) : v;
const canonical = (e: {at: string; actorId: string | null; actorName: string; action: string; target: string | null; ip: string; userAgent: string; details: unknown}) =>
  JSON.stringify([e.at, e.actorId, e.actorName, e.action, e.target, e.ip, e.userAgent, sorted(e.details)]);
export const chainHash = (prevHash: string, row: Parameters<typeof canonical>[0]) =>
  createHash('sha256').update(prevHash).update(canonical(row)).digest('hex');

// One writer at a time (transaction-level advisory lock), so two requests cannot fork the chain
const LOCK = 7_242_001;

export function auditLog(db: PrismaClient): AuditLog {
  return async e => {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK})`;
      const last = await tx.auditEvent.findFirst({orderBy: {seq: 'desc'}, select: {hash: true}});
      const at = new Date();
      const row = {at: at.toISOString(), actorId: e.actorId ?? null, actorName: e.actorName.slice(0, 120), action: e.action, target: e.target ?? null,
        ip: (e.ip ?? '').slice(0, 64), userAgent: (e.userAgent ?? '').slice(0, 200), details: e.details ?? {}};
      const prevHash = last?.hash ?? GENESIS;
      await tx.auditEvent.create({data: {...row, at, details: row.details as Prisma.InputJsonValue, prevHash, hash: chainHash(prevHash, row)}});
    });
  };
}

// Recomputes every hash in order. Returns the first broken sequence number, or null when intact.
export async function verifyAuditChain(db: PrismaClient): Promise<{ok: true; count: number} | {ok: false; brokenAt: bigint; count: number}> {
  let prev = GENESIS, count = 0, cursor: bigint | undefined;
  for (;;) {
    const rows = await db.auditEvent.findMany({orderBy: {seq: 'asc'}, take: 500, ...(cursor ? {cursor: {seq: cursor}, skip: 1} : {})});
    if (!rows.length) return {ok: true, count};
    for (const r of rows) {
      const expected = chainHash(prev, {at: r.at.toISOString(), actorId: r.actorId, actorName: r.actorName, action: r.action, target: r.target,
        ip: r.ip, userAgent: r.userAgent, details: r.details});
      if (r.prevHash !== prev || r.hash !== expected) return {ok: false, brokenAt: r.seq, count};
      prev = r.hash; count++; cursor = r.seq;
    }
  }
}
