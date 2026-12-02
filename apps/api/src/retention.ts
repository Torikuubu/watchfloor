/* Data retention (ADR-0007, part 2), run once a day. Each category is deleted only when its
   period is set in the environment (RETENTION_*_DAYS). With no period nothing is deleted;
   the report shows how much data a 30-, 90- or 365-day period would remove, so the periods
   can be agreed with the data protection officer. The audit log is never deleted. */
import type {PrismaClient} from '@prisma/client';
import type {RETENTION_CATEGORIES, RetentionReport} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';

type Key = (typeof RETENTION_CATEGORIES)[number];
export type RetentionPeriods = Partial<Record<Key, number>>;
const DAY = 24 * 3600_000;

// What each category is, and how to count and delete what is older than a moment
function categories(db: PrismaClient) {
  return [
    {key: 'sessions' as const, label: 'Ended sign-in sessions',
      where: (before: Date) => ({OR: [{expiresAt: {lt: before}}, {lastSeenAt: {lt: before}}]}),
      count: (w: object) => db.session.count({where: w}), remove: (w: object) => db.session.deleteMany({where: w})},
    {key: 'closedIncidents' as const, label: 'Closed incidents (with their notes, evidence records and runs)',
      where: (before: Date) => ({status: {in: ['resolved', 'false_positive'] as ('resolved' | 'false_positive')[]}, resolvedAt: {lt: before}}),
      count: (w: object) => db.incident.count({where: w}), remove: (w: object) => db.incident.deleteMany({where: w})},
    {key: 'alerts' as const, label: 'Alerts never promoted to an incident',
      where: (before: Date) => ({incidentId: null, t: {lt: before}}),
      count: (w: object) => db.alert.count({where: w}), remove: (w: object) => db.alert.deleteMany({where: w})},
    {key: 'handovers' as const, label: 'Signed shift handovers',
      where: (before: Date) => ({t: {lt: before}}),
      count: (w: object) => db.handover.count({where: w}), remove: (w: object) => db.handover.deleteMany({where: w})},
    {key: 'chatDeliveries' as const, label: 'Teams/Slack delivery log',
      where: (before: Date) => ({t: {lt: before}}),
      count: (w: object) => db.chatDelivery.count({where: w}), remove: (w: object) => db.chatDelivery.deleteMany({where: w})},
  ];
}

// beforeIncidents: called with the closed incidents about to be deleted (their evidence files go first)
export function dataRetention(db: PrismaClient, audit: AuditLog, periods: RetentionPeriods, beforeIncidents?: (ids: string[]) => Promise<unknown>) {
  const cats = categories(db);
  return {
    async run(now: Date = new Date()): Promise<Record<Key, number>> {
      const out = {} as Record<Key, number>;
      for (const c of cats) {
        const days = periods[c.key] ?? null;
        let deleted = 0;
        if (days) {
          const where = c.where(new Date(now.getTime() - days * DAY));
          if (c.key === 'closedIncidents' && beforeIncidents)
            await beforeIncidents((await db.incident.findMany({where: where as object, select: {id: true}})).map(i => i.id));
          deleted = (await c.remove(where)).count;
          if (deleted) await audit({actorId: null, actorName: 'Watchfloor', action: 'retention.delete', target: c.key, details: {periodDays: days, deleted}});
        }
        await db.retentionRun.create({data: {at: now, category: c.key, periodDays: days, deleted}});
        out[c.key] = deleted;
      }
      return out;
    },
    async report(now: Date = new Date()): Promise<RetentionReport> {
      const categoriesOut = [];
      for (const c of cats) {
        const older = async (d: number) => c.count(c.where(new Date(now.getTime() - d * DAY)));
        const last = await db.retentionRun.findFirst({where: {category: c.key}, orderBy: {at: 'desc'}});
        categoriesOut.push({key: c.key, label: c.label, periodDays: periods[c.key] ?? null,
          olderThan: {d30: await older(30), d90: await older(90), d365: await older(365)},
          lastRun: last ? {at: last.at.toISOString(), deleted: last.deleted} : null});
      }
      return {categories: categoriesOut, auditLog: 'kept'};
    },
  };
}
export type DataRetention = ReturnType<typeof dataRetention>;
