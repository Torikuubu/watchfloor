/* Automation runs and two-person approval (ADR-0004). The same rules as the web app's
   21b-automation.js, enforced on the server:
     - a run is requested for one response action that matches an automation, on an open
       incident, with at most one live run per action (incidents.update);
     - actions that need approval wait for a second person (automation.approve) whose
       ACCOUNT differs from the requester's; names are never compared;
     - running is simulated: a log entry, then success or failure a few seconds later.
       Nothing outside Watchfloor is called.
   Requests, decisions and results go to the audit log and the incident's timeline, and
   are announced as live updates. */
import {randomInt} from 'node:crypto';
import type {Prisma, PrismaClient} from '@prisma/client';
import {AUTOMATIONS, OPEN_STATUSES, automationFor, type AutomationRun} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Principal, RequestMeta} from './auth.ts';

export class RunError extends Error {
  constructor(readonly code: 'bad_request' | 'not_found' | 'forbidden' | 'conflict', message: string) { super(message); }
}
export type RunEvent = {type: 'run.changed'; id: string; state: AutomationRun['state']} | {type: 'incident.changed'; id: string; version: number};

const RUN_INCLUDE = {log: {orderBy: {t: 'asc'}}} satisfies Prisma.AutomationRunInclude;
type RunRow = Prisma.AutomationRunGetPayload<{include: typeof RUN_INCLUDE}>;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
export const runOut = (r: RunRow, viewerId: string | null): AutomationRun => ({
  id: r.id, incident: r.incidentId, action: r.actionId, kind: r.kind as AutomationRun['kind'], text: r.text, state: r.state,
  requestedBy: r.requestedBy, requestedAt: r.requestedAt.toISOString(), requestedByMe: !!viewerId && r.requestedById === viewerId,
  approvedBy: r.approvedBy, decidedAt: iso(r.decidedAt), finishedAt: iso(r.finishedAt), log: r.log.map(l => ({t: l.t.toISOString(), text: l.text})),
});
export const RUN_LIST_INCLUDE = RUN_INCLUDE;

// How a simulated run turns out. Tests pass a fixed outcome and no delay.
export interface Executor { delayMs: number; succeeds(): boolean }
export const simulatedExecutor: Executor = {delayMs: 3500, succeeds: () => randomInt(100) < 85};

export interface Runs {
  list(viewerId: string, opts?: {state?: AutomationRun['state']}): Promise<AutomationRun[]>;
  request(incidentId: string, actionId: string, actor: Principal, meta: RequestMeta): Promise<AutomationRun>;
  decide(runId: string, approve: boolean, actor: Principal, meta: RequestMeta): Promise<AutomationRun>;
  // Runs left "running" when the API stopped cannot finish: mark them failed, with the reason
  recoverInterrupted(): Promise<number>;
  // Resolves when every simulated run started so far has finished (tests and shutdown)
  idle(): Promise<void>;
}

export function automationRuns(db: PrismaClient, audit: AuditLog, publish: (e: RunEvent) => void, executor: Executor = simulatedExecutor, now = () => new Date()): Runs {
  const pending = new Set<Promise<void>>();
  const label = (kind: string) => AUTOMATIONS.find(a => a.id === kind);

  // A change to the incident a run belongs to: timeline entry, version bump, announcement
  async function touchIncident(tx: Prisma.TransactionClient, incidentId: string, text: string, by: string, at: Date, patch: Prisma.IncidentUpdateInput = {}) {
    const inc = await tx.incident.update({where: {id: incidentId}, data: {...patch, updatedAt: at, version: {increment: 1}}, select: {version: true}});
    await tx.timelineEntry.create({data: {incidentId, t: at, text, by}});
    return inc.version;
  }

  // Starts the simulated execution of a run that has just become "running"
  function execute(runId: string) {
    const p = (async () => {
      if (executor.delayMs) await new Promise(r => setTimeout(r, executor.delayMs));
      const ok = executor.succeeds(), at = now(), by = 'Automation (simulated)';
      const result = await db.$transaction(async tx => {
        const r = await tx.automationRun.findUnique({where: {id: runId}});
        if (!r || r.state !== 'running') return null;
        await tx.automationRun.update({where: {id: runId}, data: {state: ok ? 'succeeded' : 'failed', finishedAt: at}});
        await tx.runLogEntry.create({data: {runId, t: at, text: ok ? 'Simulated result: succeeded'
          : 'Simulated result: failed. The target did not respond (sample failure). Retry, or do it by hand and mark the action done.'}});
        const action = await tx.responseAction.findUnique({where: {id: r.actionId}});
        let patch: Prisma.IncidentUpdateInput = {};
        if (ok && action && action.state !== 'done') {
          await tx.responseAction.update({where: {id: action.id}, data: {state: 'done', by, changedAt: at}});
          if (action.kind === 'Containment') {
            const inc = await tx.incident.findUniqueOrThrow({where: {id: r.incidentId}, select: {respondAt: true}});
            if (!inc.respondAt) patch = {respondAt: at};
          }
        }
        const version = await touchIncident(tx, r.incidentId, `Simulated automation ${r.id} ${ok ? 'succeeded' : 'failed'}: ${r.text}`, by, at, patch);
        return {incidentId: r.incidentId, version};
      });
      if (!result) return;
      await audit({actorId: null, actorName: by, action: ok ? 'run.succeeded' : 'run.failed', target: runId, details: {incident: result.incidentId}});
      publish({type: 'run.changed', id: runId, state: ok ? 'succeeded' : 'failed'});
      publish({type: 'incident.changed', id: result.incidentId, version: result.version});
    })().catch(e => { console.error('Simulated run failed to finish', e); });
    pending.add(p); p.finally(() => pending.delete(p));
  }

  const get = async (id: string, viewerId: string | null) => runOut(await db.automationRun.findUniqueOrThrow({where: {id}, include: RUN_INCLUDE}), viewerId);

  return {
    async list(viewerId, opts = {}) {
      const rows = await db.automationRun.findMany({where: opts.state ? {state: opts.state} : {}, include: RUN_INCLUDE, orderBy: [{requestedAt: 'desc'}, {id: 'desc'}], take: 500});
      return rows.map(r => runOut(r, viewerId));
    },

    async request(incidentId, actionId, actor, meta) {
      const at = now(), by = actor.name;
      const out = await db.$transaction(async tx => {
        const inc = await tx.incident.findUnique({where: {id: incidentId}});
        if (!inc) throw new RunError('not_found', `${incidentId} does not exist.`);
        if (!(OPEN_STATUSES as readonly string[]).includes(inc.status)) throw new RunError('bad_request', `${incidentId} is closed.`);
        const x = await tx.responseAction.findFirst({where: {id: actionId, incidentId}});
        if (!x) throw new RunError('not_found', 'That action is not part of this incident.');
        if (x.state === 'done' || x.state === 'skipped') throw new RunError('bad_request', 'That action is already finished.');
        const auto = automationFor(x.text);
        if (!auto) throw new RunError('bad_request', 'No automation matches that action.');
        // One live run per action, and one new run number at a time
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7242004)`;
        if (await tx.automationRun.findFirst({where: {actionId, state: {in: ['pending', 'running']}}})) throw new RunError('conflict', 'This action has already been requested.');
        const ids = await tx.automationRun.findMany({select: {id: true}});
        const id = `RUN-${ids.reduce((m, r) => Math.max(m, Number(r.id.slice(4)) || 0), 1000) + 1}`;
        const state = auto.approval ? 'pending' as const : 'running' as const;
        await tx.automationRun.create({data: {id, incidentId, actionId, kind: auto.id, text: x.text, state, requestedBy: by, requestedById: actor.userId,
          requestedAt: at, source: 'sample'}});
        await tx.runLogEntry.create({data: {runId: id, t: at, text: `Requested by ${by}${auto.approval ? '. Needs approval from a second person.' : '. No approval needed.'}`}});
        if (!auto.approval) await tx.runLogEntry.create({data: {runId: id, t: at, text: `Simulated ${auto.system} call sent`}});
        if (x.state === 'planned') await tx.responseAction.update({where: {id: x.id}, data: {state: 'in_progress', by, changedAt: at}});
        const version = await touchIncident(tx, incidentId, `Simulated automation requested: ${auto.label} (${id})${auto.approval ? ', waiting for approval' : ''}`, by, at);
        return {id, state, version, approval: auto.approval};
      });
      await audit({actorId: actor.userId, actorName: actor.name, action: 'run.requested', target: out.id, ...meta, details: {incident: incidentId, needsApproval: out.approval}});
      publish({type: 'run.changed', id: out.id, state: out.state});
      publish({type: 'incident.changed', id: incidentId, version: out.version});
      if (out.state === 'running') execute(out.id);
      return get(out.id, actor.userId);
    },

    async decide(runId, approve, actor, meta) {
      const at = now(), by = actor.name;
      const out = await db.$transaction(async tx => {
        const r = await tx.automationRun.findUnique({where: {id: runId}});
        if (!r) throw new RunError('not_found', `${runId} does not exist.`);
        if (r.state !== 'pending') throw new RunError('conflict', `${runId} is no longer waiting for approval.`);
        // The two-person rule, by account
        if (r.requestedById && r.requestedById === actor.userId) throw new RunError('forbidden', 'You asked for this run, so someone else has to approve it.');
        // Only one decision wins, even if two approvers press at the same moment
        const n = await tx.automationRun.updateMany({where: {id: runId, state: 'pending'},
          data: approve ? {state: 'running', approvedBy: by, approvedById: actor.userId, decidedAt: at} : {state: 'rejected', decidedAt: at, finishedAt: at}});
        if (n.count !== 1) throw new RunError('conflict', `${runId} is no longer waiting for approval.`);
        await tx.runLogEntry.create({data: {runId, t: at, text: `${approve ? 'Approved' : 'Rejected'} by ${by}`}});
        if (approve) await tx.runLogEntry.create({data: {runId, t: at, text: `Simulated ${label(r.kind)?.system ?? 'target'} call sent`}});
        else {
          const x = await tx.responseAction.findUnique({where: {id: r.actionId}});
          if (x && x.state === 'in_progress') await tx.responseAction.update({where: {id: x.id}, data: {state: 'planned', by, changedAt: at}});
        }
        const version = await touchIncident(tx, r.incidentId, `Simulated automation ${runId} ${approve ? 'approved' : 'rejected'} by ${by}`, by, at);
        return {incidentId: r.incidentId, version};
      });
      await audit({actorId: actor.userId, actorName: actor.name, action: approve ? 'run.approved' : 'run.rejected', target: runId, ...meta, details: {incident: out.incidentId}});
      publish({type: 'run.changed', id: runId, state: approve ? 'running' : 'rejected'});
      publish({type: 'incident.changed', id: out.incidentId, version: out.version});
      if (approve) execute(runId);
      return get(runId, actor.userId);
    },

    async recoverInterrupted() {
      const stuck = await db.automationRun.findMany({where: {state: 'running'}, select: {id: true}});
      const at = now();
      for (const r of stuck) {
        await db.$transaction([
          db.automationRun.update({where: {id: r.id}, data: {state: 'failed', finishedAt: at}}),
          db.runLogEntry.create({data: {runId: r.id, t: at, text: 'Simulated result: failed. The API stopped while this run was in progress.'}}),
        ]);
      }
      return stuck.length;
    },

    async idle() { while (pending.size) await Promise.all([...pending]); },
  };
}
