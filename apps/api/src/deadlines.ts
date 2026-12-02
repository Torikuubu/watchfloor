/* The deadline check (ADR-0007), run every minute by the job runner. An open incident that
   passes the team's time to acknowledge (still no owner) or time to resolve is recorded once
   in IncidentAlarm. A fresh miss also gets a timeline entry, an audit event, a live update
   and a Teams/Slack message; one first noticed more than an hour late is recorded quietly. */
import {Prisma, type PrismaClient} from '@prisma/client';
import {OPEN_STATUSES, type TeamTargets} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Notify} from './chat.ts';
import type {Publish} from './commands.ts';
import {readSettings} from './settings.ts';

export const ANNOUNCE_WITHIN_MS = 60 * 60_000;
const SEV: Record<string, string> = {critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low'};
export const minutesText = (m: number) => m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `${m / 60} h` : `${m} min`;
const BY = 'Watchfloor';

export interface DeadlineResult {announced: string[]; quiet: string[]}

export function deadlineCheck(db: PrismaClient, audit: AuditLog, publish: Publish, notify: Notify) {
  return async function check(now: Date = new Date()): Promise<DeadlineResult> {
    const {targets} = await readSettings(db);
    const open = await db.incident.findMany({where: {status: {in: [...OPEN_STATUSES]}}, include: {alarms: {select: {kind: true}}}});
    const result: DeadlineResult = {announced: [], quiet: []};
    for (const i of open) {
      const has = new Set(i.alarms.map(a => a.kind));
      const due = (k: keyof TeamTargets) => new Date(i.createdAt.getTime() + targets[k][i.severity] * 60_000);
      const misses: {kind: 'ack' | 'resolve'; dueAt: Date; text: string}[] = [];
      if (!has.has('resolve') && now > due('sla'))
        misses.push({kind: 'resolve', dueAt: due('sla'), text: `Past its resolve target (${minutesText(targets.sla[i.severity])} for ${SEV[i.severity]})`});
      if (!has.has('ack') && !i.ackAt && !i.assignee && now > due('ack'))
        misses.push({kind: 'ack', dueAt: due('ack'), text: `No owner within the acknowledge target (${minutesText(targets.ack[i.severity])} for ${SEV[i.severity]})`});
      for (const m of misses) {
        const announced = now.getTime() - m.dueAt.getTime() <= ANNOUNCE_WITHIN_MS;
        try {
          await db.$transaction(async tx => {
            await tx.incidentAlarm.create({data: {incidentId: i.id, kind: m.kind, dueAt: m.dueAt, seenAt: now, announced}});
            if (announced) {
              await tx.timelineEntry.create({data: {incidentId: i.id, t: now, text: m.text, by: BY}});
              await tx.incident.update({where: {id: i.id}, data: {updatedAt: now, version: {increment: 1}}});
            }
          });
        } catch (e) {
          // Another API instance recorded it first
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
          throw e;
        }
        if (!announced) { result.quiet.push(`${i.id}:${m.kind}`); continue; }
        result.announced.push(`${i.id}:${m.kind}`);
        await audit({actorId: null, actorName: BY, action: `deadline.${m.kind}`, target: i.id, details: {severity: i.severity, dueAt: m.dueAt.toISOString()}});
        const v = await db.incident.findUnique({where: {id: i.id}, select: {version: true}});
        if (v) publish({type: 'incident.changed', id: i.id, version: v.version});
        await notify('breach', `${i.id} · ${i.title}`, `${m.text}. Priority ${i.priority}, ${i.assignee ? `owner ${i.assignee}` : 'no owner yet'}.`, i.id);
      }
    }
    return result;
  };
}
