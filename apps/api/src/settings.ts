/* Team-wide settings (ADR-0007): the response targets per severity, and the shift times. */
import type {Prisma, PrismaClient} from '@prisma/client';
import {DEFAULT_SHIFTS, DEFAULT_TARGETS, TeamShifts, TeamTargets, type TeamSettings} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Principal, RequestMeta} from './auth.ts';
import type {Publish} from './commands.ts';

// The stored settings; a key that is missing (or not valid) falls back to its default
export async function readSettings(db: PrismaClient | Prisma.TransactionClient): Promise<TeamSettings> {
  const rows = await db.teamSetting.findMany({where: {key: {in: ['targets', 'shifts']}}});
  const row = (k: string) => rows.find(r => r.key === k);
  const t = row('targets'), s = row('shifts');
  const targets = t ? TeamTargets.safeParse(t.value) : null, shifts = s ? TeamShifts.safeParse(s.value) : null;
  const valid = [targets?.success ? t : null, shifts?.success ? s : null].filter(Boolean).sort((a, b) => b!.updatedAt.getTime() - a!.updatedAt.getTime());
  return {
    targets: targets?.success ? targets.data : structuredClone(DEFAULT_TARGETS),
    shifts: shifts?.success ? shifts.data : {...DEFAULT_SHIFTS},
    updatedAt: valid[0] ? valid[0].updatedAt.toISOString() : null, updatedBy: valid[0]?.updatedBy ?? null,
  };
}

export interface Settings {
  get(): Promise<TeamSettings>;
  setTargets(targets: TeamTargets, actor: Principal, meta: RequestMeta): Promise<TeamSettings>;
  setShifts(shifts: TeamShifts, actor: Principal, meta: RequestMeta): Promise<TeamSettings>;
}

export function teamSettings(db: PrismaClient, audit: AuditLog, publish: Publish, now: () => Date = () => new Date()): Settings {
  const store = async (key: 'targets' | 'shifts', value: Prisma.InputJsonValue, actor: Principal) => {
    const at = now();
    await db.teamSetting.upsert({where: {key}, create: {key, value, updatedAt: at, updatedBy: actor.name}, update: {value, updatedAt: at, updatedBy: actor.name}});
  };
  return {
    get: () => readSettings(db),
    async setTargets(targets, actor, meta) {
      const before = (await readSettings(db)).targets;
      await store('targets', targets, actor);
      // Numbers only: before and after, per severity
      const flat = (t: TeamTargets, prefix: string): Record<string, number> =>
        Object.fromEntries(Object.entries(t).flatMap(([k, v]) => Object.entries(v).map(([s, m]) => [`${prefix}.${k}.${s}`, m as number])));
      await audit({actorId: actor.userId, actorName: actor.name, action: 'settings.targets', target: 'targets', ...meta, details: {...flat(before, 'before'), ...flat(targets, 'after')}});
      publish({type: 'settings.changed'});
      return readSettings(db);
    },
    async setShifts(shifts, actor, meta) {
      const before = (await readSettings(db)).shifts;
      await store('shifts', shifts, actor);
      await audit({actorId: actor.userId, actorName: actor.name, action: 'settings.shifts', target: 'shifts', ...meta,
        details: {'before.start': before.start, 'before.timeZone': before.timeZone, 'after.start': shifts.start, 'after.timeZone': shifts.timeZone}});
      publish({type: 'settings.changed'});
      return readSettings(db);
    },
  };
}
