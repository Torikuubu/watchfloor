/* Nightly statistics (ADR-0007, part 2), run every hour. Each finished day of the last
   14, in the team's time zone, gets one DailyStat row the first time the job sees it; a day
   is only counted once it is over, so its figures do not change afterwards. */
import type {PrismaClient} from '@prisma/client';
import type {DailyStat} from '@watchfloor/contracts';
import {readSettings} from './settings.ts';
import {dayIn, nextDay, zonedTime} from './zoned.ts';

export const STAT_DAYS = 14;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) * 10) / 10;
};
const minutes = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;

// The figures for one day: opened and closed that day, how long the incidents acknowledged or
// resolved that day took (median minutes), targets missed that day and handovers signed that day
export async function computeDay(db: PrismaClient, day: string, tz: string) {
  const from = zonedTime(day, '00:00', tz), to = zonedTime(nextDay(day), '00:00', tz), inDay = {gte: from, lt: to};
  const [opened, closed, acked, resolved, alarms, handovers] = await Promise.all([
    db.incident.count({where: {createdAt: inDay}}),
    db.incident.count({where: {resolvedAt: inDay}}),
    db.incident.findMany({where: {ackAt: inDay}, select: {createdAt: true, ackAt: true}}),
    db.incident.findMany({where: {resolvedAt: inDay}, select: {createdAt: true, resolvedAt: true}}),
    db.incidentAlarm.groupBy({by: ['kind'], where: {dueAt: inDay}, _count: true}),
    db.handover.count({where: {t: inDay}}),
  ]);
  const missed = (k: 'ack' | 'resolve') => alarms.find(a => a.kind === k)?._count ?? 0;
  return {opened, closed, ackMedianMinutes: median(acked.map(i => minutes(i.createdAt, i.ackAt!)).filter(m => m >= 0)),
    resolveMedianMinutes: median(resolved.map(i => minutes(i.createdAt, i.resolvedAt!)).filter(m => m >= 0)),
    ackMissed: missed('ack'), resolveMissed: missed('resolve'), handovers};
}

export function nightlyStats(db: PrismaClient) {
  return {
    // Stores the finished days that have no row yet. Returns the days it stored.
    async run(now: Date = new Date()): Promise<string[]> {
      const {shifts: {timeZone: tz}} = await readSettings(db);
      const today = dayIn(now, tz), days: string[] = [];
      let d = today;
      for (let i = 0; i < STAT_DAYS; i++) { d = dayIn(new Date(zonedTime(d, '12:00', tz).getTime() - 24 * 3600_000), tz); days.push(d); }
      const have = new Set((await db.dailyStat.findMany({where: {day: {in: days}}, select: {day: true}})).map(r => r.day));
      const stored: string[] = [];
      for (const day of days.filter(x => !have.has(x))) {
        const f = await computeDay(db, day, tz);
        await db.dailyStat.upsert({where: {day}, create: {day, timeZone: tz, ...f, computedAt: now}, update: {}});
        stored.push(day);
      }
      return stored;
    },
    async list(limit = 30): Promise<{timeZone: string; items: DailyStat[]}> {
      const {shifts: {timeZone}} = await readSettings(db);
      const rows = await db.dailyStat.findMany({orderBy: {day: 'desc'}, take: limit});
      return {timeZone, items: rows.map(({day, opened, closed, ackMedianMinutes, resolveMedianMinutes, ackMissed, resolveMissed, handovers}) =>
        ({day, opened, closed, ackMedianMinutes, resolveMedianMinutes, ackMissed, resolveMissed, handovers}))};
    },
  };
}
export type NightlyStats = ReturnType<typeof nightlyStats>;
