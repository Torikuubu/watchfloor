/* Team-wide settings (ADR-0007). For now: the response targets per severity. */
import type {Prisma, PrismaClient} from '@prisma/client';
import {DEFAULT_TARGETS, TeamTargets, type TeamSettings} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Principal, RequestMeta} from './auth.ts';
import type {Publish} from './commands.ts';

const KEY = 'targets';

// The stored targets, or the defaults when none are stored (or the stored value is not valid)
export async function readSettings(db: PrismaClient | Prisma.TransactionClient): Promise<TeamSettings> {
  const row = await db.teamSetting.findUnique({where: {key: KEY}});
  const parsed = row ? TeamTargets.safeParse(row.value) : null;
  return parsed?.success
    ? {targets: parsed.data, updatedAt: row!.updatedAt.toISOString(), updatedBy: row!.updatedBy}
    : {targets: structuredClone(DEFAULT_TARGETS), updatedAt: null, updatedBy: null};
}

export interface Settings {
  get(): Promise<TeamSettings>;
  setTargets(targets: TeamTargets, actor: Principal, meta: RequestMeta): Promise<TeamSettings>;
}

export function teamSettings(db: PrismaClient, audit: AuditLog, publish: Publish, now: () => Date = () => new Date()): Settings {
  return {
    get: () => readSettings(db),
    async setTargets(targets, actor, meta) {
      const before = (await readSettings(db)).targets, at = now();
      await db.teamSetting.upsert({where: {key: KEY}, create: {key: KEY, value: targets, updatedAt: at, updatedBy: actor.name},
        update: {value: targets, updatedAt: at, updatedBy: actor.name}});
      // Numbers only: before and after, per severity
      const flat = (t: TeamTargets, prefix: string): Record<string, number> =>
        Object.fromEntries(Object.entries(t).flatMap(([k, v]) => Object.entries(v).map(([s, m]) => [`${prefix}.${k}.${s}`, m as number])));
      await audit({actorId: actor.userId, actorName: actor.name, action: 'settings.targets', target: KEY, ...meta, details: {...flat(before, 'before'), ...flat(targets, 'after')}});
      publish({type: 'settings.changed'});
      return readSettings(db);
    },
  };
}
