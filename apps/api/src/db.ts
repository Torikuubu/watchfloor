/* DataStore backed by PostgreSQL through Prisma. Maps database rows to the
   contract shapes; the routes validate the result again before sending it. */
import {PrismaClient, type Prisma} from '@prisma/client';
import type {Alert as AlertOut, AlertListQuery, IncidentDetail, IncidentListQuery, IncidentSummary, Workspace} from '@watchfloor/contracts';
import {OPEN_STATUSES, WORKSPACE_LIMITS} from '@watchfloor/contracts';
import {BadCursor, decodeCursor, encodeCursor, type DataStore} from './data.ts';
import {RUN_LIST_INCLUDE, runOut} from './runs.ts';
import {HANDOVER_INCLUDE, handoverOut} from './handovers.ts';
import {readSettings} from './settings.ts';
import {alertHours, listAgents, listPeople} from './people.ts';

const iso = (d: Date) => d.toISOString();
const CLOSED_STATUSES = ['resolved', 'false_positive'] as const;

type IncidentRow = Prisma.IncidentGetPayload<object>;
const summary = (r: IncidentRow): IncidentSummary => ({
  id: r.id, title: r.title, severity: r.severity, status: r.status, priority: r.priority, assignee: r.assignee,
  host: r.host, tactic: r.tactic, help: r.help, alertCount: r.alertCount,
  created: iso(r.createdAt), updated: iso(r.updatedAt), resolvedAt: r.resolvedAt ? iso(r.resolvedAt) : null, source: r.source, version: r.version,
});

const isoOrNull = (d: Date | null) => (d ? iso(d) : null);
const ENTITY = ['incident', 'alert', 'user', 'host', 'ip', 'domain', 'hash', 'other'] as const;

// Everything an incident detail includes, in a stable order
const DETAIL = {
  notes: {orderBy: {t: 'asc'}}, timeline: {orderBy: {t: 'asc'}}, indicators: {orderBy: {id: 'asc'}}, actions: {orderBy: {id: 'asc'}},
  evidence: {orderBy: {t: 'asc'}, include: {file: true}}, links: {orderBy: {t: 'asc'}}, correlated: {orderBy: {t: 'asc'}},
} satisfies Prisma.IncidentInclude;
type DetailRow = Prisma.IncidentGetPayload<{include: typeof DETAIL}>;

function detail(r: DetailRow): IncidentDetail {
  return {
    ...summary(r), description: r.description, story: r.story, ip: r.ip, users: r.users, systems: r.systems, escalation: r.escalation,
    incidentType: r.incidentType, rule: r.rule, level: r.level, ruleGroups: r.ruleGroups, technique: r.technique, techniqueName: r.techniqueName,
    ackAt: isoOrNull(r.ackAt), respondAt: isoOrNull(r.respondAt), escalatedAt: isoOrNull(r.escalatedAt), escalatedBy: r.escalatedBy,
    closure: r.closureReason && r.closedAt ? {reason: r.closureReason, lessons: r.closureLessons, by: r.closedBy ?? 'Unknown', t: iso(r.closedAt)} : null,
    completedSteps: r.completedSteps,
    notes: r.notes.map(n => ({t: iso(n.t), text: n.text, by: n.by})),
    timeline: r.timeline.map(e => ({t: iso(e.t), text: e.text, by: e.by})),
    indicators: r.indicators.map(x => ({type: x.type, value: x.value, verdict: x.verdict, note: x.note, firstSeen: isoOrNull(x.firstSeen)})),
    actions: r.actions.map(a => ({id: a.id, kind: a.kind, text: a.text, state: a.state, by: a.by, changedAt: isoOrNull(a.changedAt)})),
    evidence: r.evidence.map(e => ({id: e.id, name: e.name, kind: e.kind, detail: e.detail, description: e.description, by: e.by, t: iso(e.t),
      collectedAt: isoOrNull(e.collectedAt), source: e.source, hash: e.hash,
      file: e.file ? {name: e.file.fileName, size: e.file.size, sha256: e.file.sha256, uploadedBy: e.file.uploadedBy, uploadedAt: iso(e.file.uploadedAt)} : null,
      entity: e.entityType && (ENTITY as readonly string[]).includes(e.entityType) ? {type: e.entityType as typeof ENTITY[number], key: e.entityKey ?? '', label: e.entityLabel ?? ''} : null})),
    links: r.links.map(l => ({incident: l.otherId, status: l.status, reason: l.reason, by: l.by, t: iso(l.t)})),
    correlatedAlerts: r.correlated.map(c => ({alert: c.alertId, t: iso(c.t), rule: c.rule, level: c.level, description: c.description, count: c.count,
      reason: c.reason, agent: c.agent, ip: c.ip})),
  };
}
const alertOut = (a: Prisma.AlertGetPayload<object>): AlertOut => ({id: a.id, t: iso(a.t), level: a.level, rule: a.rule, description: a.description,
  agent: a.agent, ip: a.ip, tactic: a.tactic, incident: a.incidentId, source: a.source});

export class PrismaStore implements DataStore {
  constructor(readonly db: PrismaClient = new PrismaClient()) {}

  async ping() { await this.db.$queryRaw`SELECT 1`; return true; }

  // Newest activity first; keyset pagination on (updatedAt, id) so pages stay stable while data changes
  async listIncidents(q: IncidentListQuery) {
    const where: Prisma.IncidentWhereInput = {};
    // "open" narrows any status filter to open (or closed) statuses
    let statuses = q.status;
    if (q.open !== undefined) {
      const wanted: readonly string[] = q.open ? OPEN_STATUSES : CLOSED_STATUSES;
      statuses = (statuses ?? [...OPEN_STATUSES, ...CLOSED_STATUSES]).filter(st => wanted.includes(st));
    }
    if (statuses) where.status = {in: statuses};
    if (q.severity) where.severity = {in: q.severity};
    if (q.cursor) {
      const c = decodeCursor(q.cursor), at = new Date(c.key);
      if (Number.isNaN(at.getTime())) throw new BadCursor('Invalid cursor');
      where.OR = [{updatedAt: {lt: at}}, {updatedAt: at, id: {lt: c.id}}];
    }
    const rows = await this.db.incident.findMany({where, orderBy: [{updatedAt: 'desc'}, {id: 'desc'}], take: q.limit + 1});
    const page = rows.slice(0, q.limit), last = page.at(-1);
    return {items: page.map(summary), nextCursor: rows.length > q.limit && last ? encodeCursor(iso(last.updatedAt), last.id) : null};
  }

  async getIncident(id: string): Promise<IncidentDetail | null> {
    const r = await this.db.incident.findUnique({where: {id}, include: DETAIL});
    return r ? detail(r) : null;
  }

  // Everything the web app needs to start: open incidents, incidents closed recently, newest alerts
  // viewerId marks the runs this person asked for (they cannot approve those)
  async workspace(viewerId: string | null = null, now = new Date()): Promise<Workspace> {
    const since = new Date(now.getTime() - WORKSPACE_LIMITS.closedDays * 24 * 3600 * 1000);
    const [incidents, alerts, sources, recentRuns, pendingRuns, handovers, settings, people, agents, hours] = await Promise.all([
      this.db.incident.findMany({
        where: {OR: [{status: {in: [...OPEN_STATUSES]}}, {resolvedAt: {gte: since}}, {AND: [{resolvedAt: null}, {updatedAt: {gte: since}}]}]},
        orderBy: [{updatedAt: 'desc'}, {id: 'desc'}], take: WORKSPACE_LIMITS.incidents, include: DETAIL,
      }),
      this.db.alert.findMany({orderBy: [{t: 'desc'}, {id: 'desc'}], take: WORKSPACE_LIMITS.alerts}),
      this.dataSources(),
      this.db.automationRun.findMany({include: RUN_LIST_INCLUDE, orderBy: [{requestedAt: 'desc'}, {id: 'desc'}], take: WORKSPACE_LIMITS.runs}),
      // every run still waiting for approval, however old, so the queue is complete
      this.db.automationRun.findMany({where: {state: 'pending'}, include: RUN_LIST_INCLUDE, take: 200}),
      this.db.handover.findMany({include: HANDOVER_INCLUDE, orderBy: [{t: 'desc'}, {id: 'desc'}], take: WORKSPACE_LIMITS.handovers}),
      readSettings(this.db),
      listPeople(this.db),
      listAgents(this.db),
      alertHours(this.db, now),
    ]);
    const runs = [...new Map([...recentRuns, ...pendingRuns].map(r => [r.id, r])).values()].map(r => runOut(r, viewerId));
    return {generatedAt: iso(now), incidents: incidents.map(detail), alerts: alerts.map(alertOut), runs, handovers: handovers.map(handoverOut), settings, people, agents, alertHours: hours, features: {evidenceFiles: false}, sources};
  }

  async listAlerts(q: AlertListQuery) {
    const where: Prisma.AlertWhereInput = {level: {gte: q.minLevel}};
    if (q.cursor) {
      const c = decodeCursor(q.cursor), at = new Date(c.key), id = Number(c.id);
      if (Number.isNaN(at.getTime()) || !Number.isInteger(id)) throw new BadCursor('Invalid cursor');
      where.OR = [{t: {lt: at}}, {t: at, id: {lt: id}}];
    }
    const rows = await this.db.alert.findMany({where, orderBy: [{t: 'desc'}, {id: 'desc'}], take: q.limit + 1});
    const page = rows.slice(0, q.limit), last = page.at(-1);
    const items: AlertOut[] = page.map(alertOut);
    return {items, nextCursor: rows.length > q.limit && last ? encodeCursor(iso(last.t), last.id) : null};
  }

  async dataSources() {
    const rows = await this.db.dataSource.findMany({orderBy: {name: 'asc'}});
    return rows.map(d => ({name: d.name, kind: d.kind, connected: d.connected, description: d.description}));
  }
}
