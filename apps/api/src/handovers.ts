/* Shift handovers (ADR-0006). Signing one stores a record that is never changed afterwards.
   The server works out the incident facts at the moment of signing: which incidents are
   open (with their owner and status), how many were opened and closed since the shift
   started, which need help and which response actions are still pending. The person
   signing adds the notes, the shift names, and two counts only their screen knows. */
import type {Prisma, PrismaClient} from '@prisma/client';
import {OPEN_STATUSES, WORKSPACE_LIMITS, type Handover, type SignHandover} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Principal, RequestMeta} from './auth.ts';
import type {Publish} from './commands.ts';
import type {Notify} from './chat.ts';

export class HandoverError extends Error {
  constructor(readonly code: 'bad_request', message: string) { super(message); }
}

export const HANDOVER_INCLUDE = {incidents: {orderBy: {position: 'asc'}}} as const satisfies Prisma.HandoverInclude;
type Row = Prisma.HandoverGetPayload<{include: typeof HANDOVER_INCLUDE}>;
const iso = (d: Date) => d.toISOString();

export const handoverOut = (h: Row): Handover => ({
  id: h.id, t: iso(h.t), by: h.by, shift: h.shift, window: h.window, to: h.to, shiftStart: iso(h.shiftStart),
  counts: {opened: h.opened, closed: h.closed, open: h.open, breached: h.breached, help: h.help, down: h.down},
  incidents: h.incidents.map(x => ({id: x.incidentId, title: x.title, priority: x.priority, owner: x.owner, status: x.status, note: x.note})),
  observations: h.observations, pending: h.pending, nextSteps: h.nextSteps,
});

const SEVERITY_RANK: Record<string, number> = {critical: 0, high: 1, medium: 2, low: 3};
const MAX_SHIFT_HOURS = 24;

export interface Handovers {
  list(limit?: number): Promise<Handover[]>;
  sign(body: SignHandover, actor: Principal, meta: RequestMeta): Promise<Handover>;
}

export function shiftHandovers(db: PrismaClient, audit: AuditLog, publish: Publish, now: () => Date = () => new Date(),
  notify: Notify = async () => {}): Handovers {
  return {
    async list(limit = WORKSPACE_LIMITS.handovers) {
      const rows = await db.handover.findMany({include: HANDOVER_INCLUDE, orderBy: [{t: 'desc'}, {id: 'desc'}], take: limit});
      return rows.map(handoverOut);
    },

    async sign(body, actor, meta) {
      const at = now(), start = new Date(body.shiftStart);
      if (start.getTime() > at.getTime() + 60_000) throw new HandoverError('bad_request', 'The shift cannot start in the future.');
      if (at.getTime() - start.getTime() > MAX_SHIFT_HOURS * 3600_000) throw new HandoverError('bad_request', `A shift handover covers at most ${MAX_SHIFT_HOURS} hours.`);

      const row = await db.$transaction(async tx => {
        const open = await tx.incident.findMany({where: {status: {in: [...OPEN_STATUSES]}},
          include: {actions: {where: {state: {in: ['planned', 'in_progress']}}, orderBy: {id: 'asc'}}}});
        open.sort((p, q) => ((SEVERITY_RANK[p.severity] ?? 9) - (SEVERITY_RANK[q.severity] ?? 9)) || (p.createdAt.getTime() - q.createdAt.getTime()) || p.id.localeCompare(q.id));
        const [opened, closed] = await Promise.all([
          tx.incident.count({where: {createdAt: {gte: start}}}),
          tx.incident.count({where: {resolvedAt: {gte: start}}}),
        ]);
        // Pending response actions on open incidents, then the signer's own list
        const pending = [...open.flatMap(i => i.actions.map(a => `${i.id}: ${a.text}`)), body.pending].filter(Boolean).join('\n').slice(0, 20000);
        return tx.handover.create({
          data: {t: at, by: actor.name, byId: actor.userId, shift: body.shift, window: body.window, to: body.to, shiftStart: start,
            opened, closed, open: open.length, breached: body.breached, help: open.filter(i => i.help).length, down: body.agentsDown,
            observations: body.observations, pending, nextSteps: body.nextSteps,
            incidents: {create: open.map((i, position) => ({position, incidentId: i.id, title: i.title, priority: i.priority, owner: i.assignee,
              status: i.status, note: body.notes[i.id] ?? ''}))}},
          include: HANDOVER_INCLUDE,
        });
      });
      // Counts only: notes, observations and next steps never enter the audit log
      await audit({actorId: actor.userId, actorName: actor.name, action: 'handover.sign', target: `HO-${row.id}`, ...meta,
        details: {open: row.open, opened: row.opened, closed: row.closed, notes: row.incidents.filter(x => x.note).length}});
      publish({type: 'handover.signed', id: row.id});
      await notify('handover', `${row.shift} handover signed by ${row.by}`, `${row.open} open (${row.breached} past target), ${row.closed} closed this shift. Handed to ${row.to}.`);
      return handoverOut(row);
    },
  };
}
