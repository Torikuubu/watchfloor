/* Incident commands (ADR-0003): the server-side version of the web app's store actions
   in apps/web/src/js/07c-incident-store.js, with the same rules and the same timeline text.
   Each command runs in one transaction that only succeeds if the incident still has the
   version the browser saw (optimistic locking). Then it is audited and announced. */
import {randomBytes} from 'node:crypto';
import type {Prisma, PrismaClient} from '@prisma/client';
import {OPEN_STATUSES, PROMOTE_MIN_LEVEL, severityForAlertLevel, type CommandRequest, type CreateIncident, type IncidentCommand, type IncidentDetail} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Principal, RequestMeta} from './auth.ts';
import type {PrismaStore} from './db.ts';
import type {Notify} from './chat.ts';

export class CommandError extends Error {
  constructor(readonly code: 'bad_request' | 'not_found' | 'conflict', message: string, public current?: IncidentDetail) { super(message); }
}
export type ChangeEvent = {type: 'incident.changed'; id: string; version: number} | {type: 'run.changed'; id: string; state: 'pending' | 'running' | 'succeeded' | 'failed' | 'rejected'}
  | {type: 'alert.changed'; id: number; incident: string} | {type: 'handover.signed'; id: number} | {type: 'settings.changed'}
  | {type: 'people.changed'; id: string};
export type Publish = (e: ChangeEvent) => void;

const STATUS_LABEL: Record<string, string> = {new: 'New', triage: 'Triage', in_progress: 'In progress', contained: 'Contained', resolved: 'Resolved', false_positive: 'False positive'};
const CLOSE_LABEL: Record<string, string> = {tp_contained: 'True positive: contained and remediated', tp_noimpact: 'True positive: no impact found',
  fp_tuning: 'False positive: rule needs tuning', benign: 'Benign: expected or authorised activity', duplicate: 'Duplicate of another incident'};
const STATE_LABEL: Record<string, string> = {planned: 'planned', in_progress: 'in progress', done: 'done', skipped: 'not needed'};
const ESCALATION_TIERS = ['L3', 'Lead', 'Hunt'];
// Without an asset inventory on the server yet, priority follows severity
const PRIORITY = {critical: 'P1', high: 'P2', medium: 'P3', low: 'P4'} as const;
const isOpen = (s: string) => (OPEN_STATUSES as readonly string[]).includes(s);
const shortId = () => Date.now().toString(36) + randomBytes(3).toString('hex');

// What one command does to the incident row, the rows next to it, and the audit details (no free text)
interface Change {
  noop?: boolean;
  patch: Prisma.IncidentUpdateManyMutationInput;
  timeline: string[];
  audit: Record<string, string | number | boolean | null>;
  other?: {id: string; timeline: string};   // a second incident that changes too (link review)
  after?: (tx: Prisma.TransactionClient) => Promise<unknown>;
}

async function plan(tx: Prisma.TransactionClient, cur: Prisma.IncidentGetPayload<object>, c: IncidentCommand, by: string, at: Date): Promise<Change> {
  const id = cur.id, open = isOpen(cur.status);
  const needOpen = () => { if (!open) throw new CommandError('bad_request', `${id} is closed. Reopen it first.`); };
  const analyst = async (name: string) => {
    const a = await tx.analyst.findUnique({where: {name}});
    if (!a || !a.active) throw new CommandError('bad_request', 'That analyst is not on the roster.');
    return a;
  };
  switch (c.type) {
    case 'assign': {
      needOpen();
      if (cur.assignee === c.assignee) return {noop: true, patch: {}, timeline: [], audit: {}};
      if (!c.assignee) return {patch: {assignee: null}, timeline: ['Unassigned'], audit: {from: cur.assignee, to: null}};
      const a = await analyst(c.assignee);
      return {patch: {assignee: a.name, ...(cur.ackAt ? {} : {ackAt: at}), ...(cur.status === 'new' ? {status: 'triage'} : {})},
        timeline: [`Assigned to ${a.name}`], audit: {from: cur.assignee, to: a.name}};
    }
    case 'setStatus': {
      needOpen();
      if (cur.status === c.status) return {noop: true, patch: {}, timeline: [], audit: {}};
      return {patch: {status: c.status, ...(c.status === 'contained' && !cur.respondAt ? {respondAt: at} : {})},
        timeline: [`Status changed to ${STATUS_LABEL[c.status]}`], audit: {from: cur.status, to: c.status}};
    }
    case 'close': {
      needOpen();
      const status = c.reason === 'fp_tuning' || c.reason === 'benign' ? 'false_positive' : 'resolved';
      return {patch: {status, resolvedAt: at, help: false, ...(cur.respondAt ? {} : {respondAt: at}),
        closureReason: c.reason, closureLessons: c.lessons, closedBy: by, closedAt: at},
        timeline: [`Status changed to ${STATUS_LABEL[status]}`, `Closed: ${CLOSE_LABEL[c.reason]}`], audit: {from: cur.status, to: status, reason: c.reason}};
    }
    case 'reopen': {
      if (open) throw new CommandError('bad_request', `${id} is already open.`);
      return {patch: {status: 'triage', resolvedAt: null, closureReason: null, closureLessons: '', closedBy: null, closedAt: null},
        timeline: ['Status changed to Triage', 'Reopened'], audit: {from: cur.status, to: 'triage'}};
    }
    case 'setHelp': {
      needOpen();
      if (cur.help === c.on) return {noop: true, patch: {}, timeline: [], audit: {}};
      return {patch: {help: c.on}, timeline: [c.on ? 'Help requested' : 'Help request cleared'], audit: {on: c.on}};
    }
    case 'escalate': {
      needOpen();
      if (cur.escalation === c.owner) return {noop: true, patch: {}, timeline: [], audit: {}};
      if (!c.owner) return {patch: {escalation: null}, timeline: ['Escalation removed'], audit: {to: null}};
      const a = await analyst(c.owner);
      if (!ESCALATION_TIERS.includes(a.tier)) throw new CommandError('bad_request', 'Escalate to an L3, Lead or Hunt analyst.');
      return {patch: {escalation: a.name, escalatedAt: at, escalatedBy: by}, timeline: [`Escalated to ${a.name} (${a.tier})`], audit: {to: a.name}};
    }
    case 'addNote':
      // Notes are allowed on closed incidents too; the text stays on the incident, never in the audit log
      return {patch: {}, timeline: [], audit: {}, after: t => t.incidentNote.create({data: {incidentId: id, t: at, text: c.text, by}})};
    case 'setPlaybookStep': {
      needOpen();
      const has = cur.completedSteps.includes(c.step);
      if (has === c.done) return {noop: true, patch: {}, timeline: [], audit: {}};
      return {patch: {completedSteps: c.done ? [...cur.completedSteps, c.step] : cur.completedSteps.filter(s => s !== c.step)},
        timeline: [`Playbook step ${c.done ? 'done' : 'reopened'}: ${c.stepText}`], audit: {step: c.step, done: c.done}};
    }
    case 'addAction': {
      needOpen();
      const actionId = `${id}-a${shortId()}`;
      return {patch: {}, timeline: [`${c.kind} action added: ${c.text}`], audit: {action: actionId, kind: c.kind},
        after: t => t.responseAction.create({data: {id: actionId, incidentId: id, kind: c.kind, text: c.text, state: 'planned', by, changedAt: at}})};
    }
    case 'setActionState': {
      needOpen();
      const a = await tx.responseAction.findFirst({where: {id: c.action, incidentId: id}});
      if (!a) throw new CommandError('not_found', 'That action is not part of this incident.');
      if (a.state === c.state) return {noop: true, patch: {}, timeline: [], audit: {}};
      return {patch: c.state === 'done' && a.kind === 'Containment' && !cur.respondAt ? {respondAt: at} : {},
        timeline: [`${a.kind} action "${a.text}" marked ${STATE_LABEL[c.state]}`], audit: {action: a.id, from: a.state, to: c.state},
        after: t => t.responseAction.update({where: {id: a.id}, data: {state: c.state, by, changedAt: at}})};
    }
    case 'addIndicator': {
      needOpen();
      return {patch: {}, timeline: [`Indicator added: ${c.indicatorType} ${c.value}`], audit: {indicatorType: c.indicatorType},
        after: t => t.indicator.create({data: {incidentId: id, type: c.indicatorType, value: c.value, verdict: 'Suspicious', note: `Added by ${by}`, firstSeen: at}})};
    }
    case 'addEvidence': {
      needOpen();
      const collected = c.collectedAt ? new Date(c.collectedAt) : at;
      if (collected.getTime() > at.getTime() + 5 * 60_000) throw new CommandError('bad_request', 'The collection time is in the future.');
      if (collected.getTime() < cur.createdAt.getTime() - 30 * 24 * 3600_000) throw new CommandError('bad_request', 'The collection time is more than 30 days before the incident.');
      const evId = `ev-${shortId()}`;
      return {patch: {}, timeline: [`Evidence recorded: ${c.name}`], audit: {evidence: evId, kind: c.kind},
        after: t => t.evidence.create({data: {id: evId, incidentId: id, name: c.name, kind: c.kind, description: c.description, by, t: at,
          collectedAt: collected, source: c.source, entityType: c.entity?.type ?? null, entityKey: c.entity?.key ?? null, entityLabel: c.entity?.label ?? null, hash: c.hash}})};
    }
    case 'reviewLink': {
      if (c.other === id) throw new CommandError('bad_request', 'Choose two different incidents.');
      if (c.status === 'confirmed' && !c.reason) throw new CommandError('bad_request', 'Say why they are related.');
      const other = await tx.incident.findUnique({where: {id: c.other}});
      if (!other) throw new CommandError('not_found', `${c.other} does not exist.`);
      const reason = c.reason || 'Not related';
      const text = c.status === 'confirmed' ? `Linked to ${c.other} as related: ${reason}` : `Suggested link to ${c.other} dismissed${c.reason ? ': ' + c.reason : ''}`;
      const both = async (t: Prisma.TransactionClient) => {
        for (const [a, b] of [[id, c.other], [c.other, id]] as const) {
          await t.incidentLink.upsert({where: {incidentId_otherId: {incidentId: a, otherId: b}}, create: {incidentId: a, otherId: b, status: c.status, reason, by, t: at},
            update: {status: c.status, reason, by, t: at}});
        }
      };
      return {patch: {}, timeline: [text], audit: {other: c.other, status: c.status}, other: {id: c.other, timeline: text.replace(c.other, id)}, after: both};
    }
  }
}

export interface Commands {
  run(id: string, req: CommandRequest, actor: Principal, meta: RequestMeta): Promise<IncidentDetail>;
  create(body: CreateIncident, actor: Principal, meta: RequestMeta): Promise<IncidentDetail>;
  promote(alertId: number, actor: Principal, meta: RequestMeta): Promise<IncidentDetail>;
}

// The next incident number. Call inside a transaction: the lock holds until it ends.
async function nextIncidentId(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(7242002)`;
  const ids = await tx.incident.findMany({select: {id: true}});
  return `INC-${ids.reduce((m, r) => Math.max(m, Number(r.id.slice(4)) || 0), 4000) + 1}`;
}

export function incidentCommands(db: PrismaClient, store: PrismaStore, audit: AuditLog, publish: Publish, now: () => Date = () => new Date(),
  notify: Notify = async () => {}): Commands {
  // A new critical or high incident goes to the Teams/Slack channels that want it (ADR-0007)
  const announceNew = async (inc: IncidentDetail, how: string) => {
    if (inc.severity === 'critical' || inc.severity === 'high')
      await notify(inc.severity, `${inc.id} · ${inc.title}`, `${how}. ${inc.severity === 'critical' ? 'Critical' : 'High'} severity on ${inc.host}.`, inc.id);
    return inc;
  };
  const conflict = async (id: string) => {
    const current = await store.getIncident(id);
    return new CommandError('conflict', 'Someone else changed this incident first. Here is how it looks now.', current ?? undefined);
  };
  const versionOf = async (id: string) => (await db.incident.findUnique({where: {id}, select: {version: true}}))?.version ?? 0;

  return {
    async run(id, {expectedVersion, command}, actor, meta) {
      const at = now(), by = actor.name;
      let change: Change;
      try {
        change = await db.$transaction(async tx => {
          const cur = await tx.incident.findUnique({where: {id}});
          if (!cur) throw new CommandError('not_found', `${id} does not exist.`);
          if (cur.version !== expectedVersion) throw new CommandError('conflict', 'stale');
          const ch = await plan(tx, cur, command, by, at);
          if (ch.noop) return ch;
          // The lock: this only updates the row if nobody changed it since it was read
          const n = await tx.incident.updateMany({where: {id, version: expectedVersion}, data: {...ch.patch, updatedAt: at, version: {increment: 1}}});
          if (n.count !== 1) throw new CommandError('conflict', 'stale');
          for (const text of ch.timeline) await tx.timelineEntry.create({data: {incidentId: id, t: at, text, by}});
          if (ch.after) await ch.after(tx);
          if (ch.other) {
            await tx.incident.update({where: {id: ch.other.id}, data: {updatedAt: at, version: {increment: 1}}});
            await tx.timelineEntry.create({data: {incidentId: ch.other.id, t: at, text: ch.other.timeline, by}});
          }
          return ch;
        });
      } catch (e) {
        if (e instanceof CommandError && e.code === 'conflict') throw await conflict(id);
        throw e;
      }
      if (!change.noop) {
        await audit({actorId: actor.userId, actorName: actor.name, action: `incident.${command.type}`, target: id, ...meta, details: change.audit});
        publish({type: 'incident.changed', id, version: await versionOf(id)});
        if (change.other) publish({type: 'incident.changed', id: change.other.id, version: await versionOf(change.other.id)});
      }
      const after = (await store.getIncident(id))!;
      if (!change.noop && command.type === 'setHelp' && command.on)
        await notify('help', `${id} · ${after.title}`, `${actor.name} asked for help. Priority ${after.priority}, ${after.assignee ? `owner ${after.assignee}` : 'no owner yet'}.`, id);
      return after;
    },

    async create(body, actor, meta) {
      const at = now(), by = actor.name;
      const id = await db.$transaction(async tx => {
        const type = await tx.incidentType.findUnique({where: {name: body.incidentType}});
        if (!type) throw new CommandError('bad_request', 'Unknown incident type.');
        let assignee: string | null = null;
        if (body.assignee) {
          if (!actor.permissions.has('incidents.assign')) throw new CommandError('bad_request', 'Your role cannot assign incidents.');
          const a = await tx.analyst.findUnique({where: {name: body.assignee}});
          if (!a || !a.active) throw new CommandError('bad_request', 'That analyst is not on the roster.');
          assignee = a.name;
        }
        const newId = await nextIncidentId(tx);
        await tx.incident.create({data: {id: newId, title: type.name, severity: body.severity, status: assignee ? 'triage' : 'new', priority: PRIORITY[body.severity],
          assignee, host: body.host, ip: body.ip, tactic: type.tactic, description: type.description, incidentType: type.name, rule: type.rule, level: type.level,
          ruleGroups: type.ruleGroups, technique: type.technique, techniqueName: type.techniqueName, ackAt: assignee ? at : null,
          // Until a real data source is connected, everything in this environment is sample data
          source: 'sample', createdAt: at, updatedAt: at, users: [], systems: [body.host], completedSteps: []}});
        await tx.timelineEntry.create({data: {incidentId: newId, t: at, text: `Opened by ${by}`, by}});
        if (assignee) await tx.timelineEntry.create({data: {incidentId: newId, t: at, text: `Assigned to ${assignee}`, by}});
        return newId;
      });
      await audit({actorId: actor.userId, actorName: actor.name, action: 'incident.create', target: id, ...meta, details: {severity: body.severity, assigned: !!body.assignee}});
      publish({type: 'incident.changed', id, version: 1});
      return announceNew((await store.getIncident(id))!, `Opened by ${actor.name}`);
    },

    // Same result as the web app's promoteAlert: a new incident named after the alert, on its host
    async promote(alertId, actor, meta) {
      const at = now(), by = actor.name;
      const {id, level, severity} = await db.$transaction(async tx => {
        const al = await tx.alert.findUnique({where: {id: alertId}});
        if (!al) throw new CommandError('not_found', `Alert ${alertId} does not exist.`);
        if (al.incidentId) throw new CommandError('conflict', `Alert ${alertId} is already part of ${al.incidentId}.`);
        if (al.level < PROMOTE_MIN_LEVEL) throw new CommandError('bad_request', `Only alerts of level ${PROMOTE_MIN_LEVEL} or higher can be promoted.`);
        // The incident type whose rule raised the alert, if there is one; otherwise the alert's own details
        const type = await tx.incidentType.findFirst({where: {rule: al.rule}, orderBy: {name: 'asc'}});
        const severity = severityForAlertLevel(al.level);
        const newId = await nextIncidentId(tx);
        const title = (al.description.charAt(0).toUpperCase() + al.description.slice(1)).slice(0, 160);
        await tx.incident.create({data: {id: newId, title, severity, status: 'new', priority: PRIORITY[severity],
          host: al.agent, ip: al.ip, tactic: al.tactic || type?.tactic || '',
          description: type?.description || `Promoted from alert ${al.id}. No incident type matches rule ${al.rule}.`,
          incidentType: type?.name ?? '', rule: al.rule, level: al.level, ruleGroups: type?.ruleGroups ?? '',
          technique: type?.technique ?? '', techniqueName: type?.techniqueName ?? '', alertCount: 1,
          // the incident is as real as the alert it came from
          source: al.source, createdAt: at, updatedAt: at, users: [], systems: [al.agent], completedSteps: []}});
        await tx.correlatedAlert.create({data: {incidentId: newId, alertId: al.id, t: al.t, rule: al.rule, level: al.level,
          description: al.description, reason: `Promoted by ${by}`, agent: al.agent, ip: al.ip}});
        await tx.timelineEntry.create({data: {incidentId: newId, t: at, text: `Promoted from alert ${al.id} (rule ${al.rule}, level ${al.level})`, by}});
        // Only one promotion per alert, even when two people press at once
        const n = await tx.alert.updateMany({where: {id: al.id, incidentId: null}, data: {incidentId: newId}});
        if (n.count !== 1) throw new CommandError('conflict', `Alert ${alertId} was promoted by someone else a moment ago.`);
        return {id: newId, level: al.level, severity};
      });
      await audit({actorId: actor.userId, actorName: actor.name, action: 'alert.promote', target: id, ...meta, details: {alert: alertId, level, severity}});
      publish({type: 'incident.changed', id, version: 1});
      publish({type: 'alert.changed', id: alertId, incident: id});
      return announceNew((await store.getIncident(id))!, `Promoted from alert ${alertId} by ${actor.name}`);
    },
  };
}
