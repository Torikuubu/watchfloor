/* Loads the synthetic sample fixture (prisma/sample/world.json) into the database.
   Every record is marked source = sample. Times are shifted so the newest record is
   "now", so the data looks current whenever it is seeded.
     pnpm --filter @watchfloor/api run db:seed
   It replaces all sample rows and leaves any live rows alone. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {PrismaClient, type Prisma} from '@prisma/client';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sample', 'world.json');

type TypeRow = {name: string; severity: 'critical' | 'high' | 'medium' | 'low'; rule: number; level: number; ruleGroups: string; tactic: string; technique: string; techniqueName: string; description: string};
type Person = {id: string; name: string; tier: string; shift: string; onFloor: boolean; role: string; desk: string | null; presence: string};
type Past = {id: string; sev: string; cat: string; created: number; ackAt: number; respondAt: number; resolvedAt: number; status: string; owner: string;
  closedBy: string; cx: number; esc: {t: number; from: string; to: string} | null};
type PastHandover = {t: number; from: string; to: string; by?: string; signed: boolean; lateMin: number | null; carried: number};
type W = {analysts: {id: string; name: string; tier?: string}[]; people?: Person[]; agents?: any[]; history?: Past[]; historyHandovers?: PastHandover[];
  typeCatalogue?: TypeRow[]; types?: string[]; world: {savedAt: number; incidents: any[]; alerts: any[]; runs?: any[]}};
const PRIORITY: Record<string, 'P1' | 'P2' | 'P3' | 'P4'> = {critical: 'P1', high: 'P2', medium: 'P3', low: 'P4'};
const HOUR = 3600_000;

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function fixtureToRows(f: W, now = Date.now()) {
  const shift = now - f.world.savedAt, at = (t: number) => new Date(t + shift);
  const name = new Map([...f.analysts, ...(f.people ?? [])].map(a => [a.id, a.name]));
  const who = (id: unknown) => (typeof id === 'string' ? name.get(id) ?? null : null);
  const maybe = (t: unknown) => (typeof t === 'number' && t > 0 ? at(t) : null);
  const HASH = /^([a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/;
  const incidents = f.world.incidents.map(i => ({
    incident: {
      id: i.id, title: str(i.title), severity: i.severity, status: i.status, priority: i.priority, assignee: who(i.assignee),
      host: str(i.host), ip: str(i.ip), tactic: str(i.tactic), description: str(i.desc), story: str(i.story), help: i.help === true,
      alertCount: Number.isInteger(i.alertCount) ? i.alertCount : 0, users: strs(i.users), systems: strs(i.systems), escalation: who(i.escalation),
      incidentType: f.types?.[i.tpl] ?? '', rule: i.rule | 0, level: i.level | 0, ruleGroups: str(i.groups), technique: str(i.tech), techniqueName: str(i.techName),
      ackAt: maybe(i.ackAt), respondAt: maybe(i.respondAt), escalatedAt: maybe(i.escalatedAt), escalatedBy: who(i.escalatedBy),
      closureReason: i.closure ? str(i.closure.reason) : null, closureLessons: i.closure ? str(i.closure.lessons) : '',
      closedBy: i.closure ? str(i.closure.by) : null, closedAt: i.closure ? maybe(i.closure.t) : null, completedSteps: strs(i.done),
      source: 'sample', createdAt: at(i.created), updatedAt: at(i.updated), resolvedAt: i.resolvedAt ? at(i.resolvedAt) : null,
    } satisfies Prisma.IncidentCreateManyInput,
    notes: (i.notes ?? []).map((n: any) => ({incidentId: i.id, t: at(n.t), text: str(n.text), by: str(n.by, 'Unknown')})),
    timeline: (i.timeline ?? []).map((e: any) => ({incidentId: i.id, t: at(e.t), text: str(e.text), by: str(e.by, 'System')})),
    indicators: (i.iocs ?? []).map((o: any) => ({incidentId: i.id, type: str(o.type), value: str(o.value), verdict: str(o.verdict), note: str(o.note), firstSeen: maybe(o.firstSeen)})),
    actions: (i.actions ?? []).map((a: any) => ({id: a.id, incidentId: i.id, kind: str(a.kind), text: str(a.text), state: a.state, by: typeof a.by === 'string' ? a.by : null, changedAt: maybe(a.t)})),
    evidence: (i.evidence ?? []).map((e: any) => ({id: e.id, incidentId: i.id, name: str(e.name), kind: str(e.kind), detail: str(e.detail), description: str(e.desc),
      by: str(e.by, 'Unknown'), t: at(e.t), collectedAt: maybe(e.collectedAt), source: str(e.source),
      entityType: e.entity ? str(e.entity.type) : null, entityKey: e.entity ? str(e.entity.key) : null, entityLabel: e.entity ? str(e.entity.label) : null,
      hash: typeof e.hash === 'string' && HASH.test(e.hash) ? e.hash : null})),
    links: (i.links ?? []).map((l: any) => ({incidentId: i.id, otherId: l.inc, status: l.status, reason: str(l.reason), by: str(l.by, 'Unknown'), t: at(l.t)})),
    correlated: (i.chain ?? []).map((c: any) => ({incidentId: i.id, alertId: c.id | 0, t: at(c.t), rule: c.rule | 0, level: c.level | 0, description: str(c.desc),
      count: Math.max(1, c.n | 0), reason: str(c.why), agent: str(c.agent), ip: str(c.ip)})),
  }));
  const ids = new Set(incidents.map(x => x.incident.id));
  // a link to an incident that is not in the fixture would break the foreign key; drop it
  incidents.forEach(x => { x.links = x.links.filter((l: {otherId: string}) => ids.has(l.otherId)); });
  const alerts: Prisma.AlertCreateManyInput[] = f.world.alerts.map(a => ({
    id: a.id, t: at(a.t), level: a.level, rule: a.rule, description: str(a.desc), agent: str(a.agent), ip: str(a.ip), tactic: str(a.tactic),
    incidentId: typeof a.promoted === 'string' && ids.has(a.promoted) ? a.promoted : null, source: 'sample',
  }));
  // Automation runs (ADR-0004); sample runs have no requesting account, only a name
  const RUN_STATES = ['pending', 'running', 'succeeded', 'failed', 'rejected'];
  const runs = (f.world.runs ?? []).filter(r => ids.has(r.inc) && RUN_STATES.includes(r.state)).map(r => ({
    run: {id: r.id, incidentId: r.inc, actionId: str(r.act), kind: str(r.kind), text: str(r.text), state: r.state === 'running' ? 'failed' : r.state,
      requestedBy: str(r.requestedBy, 'Unknown'), requestedById: null, requestedAt: at(r.requestedAt), approvedBy: typeof r.approvedBy === 'string' ? r.approvedBy : null,
      decidedAt: null, finishedAt: maybe(r.finishedAt), source: 'sample'} satisfies Prisma.AutomationRunCreateManyInput,
    log: (r.log ?? []).filter((l: any) => typeof l.t === 'number').map((l: any) => ({runId: r.id, t: at(l.t), text: str(l.text)})),
  }));
  /* The 14 days before the live sample (ADR-0010): closed incidents with their times, owner,
     escalation and outcome, numbered INC-3001 and up so they sort before the live sample */
  const pastId = new Map((f.history ?? []).map((x, k) => [x.id, `INC-${3001 + k}`]));
  const past = (f.history ?? []).map(x => {
    const id = pastId.get(x.id)!, owner = who(x.owner);
    const timeline = [{incidentId: id, t: at(x.created), text: 'Incident opened by correlation', by: 'Correlation engine'}];
    if (owner) timeline.push({incidentId: id, t: at(x.ackAt), text: `Assigned to ${owner}`, by: owner});
    if (x.esc && who(x.esc.to)) timeline.push({incidentId: id, t: at(x.esc.t), text: `Escalated to ${who(x.esc.to)}`, by: who(x.esc.from) ?? 'Unknown'});
    timeline.push({incidentId: id, t: at(x.resolvedAt), text: x.status === 'false_positive' ? 'Closed as false positive' : 'Resolved and closed', by: who(x.closedBy) ?? 'Unknown'});
    return {incident: {id, title: `${x.cat} incident (sample history)`, severity: x.sev as 'critical' | 'high' | 'medium' | 'low', status: x.status as 'resolved' | 'false_positive',
      priority: PRIORITY[x.sev] ?? 'P3', assignee: owner, host: '', ip: '', tactic: str(x.cat),
      description: 'Sample history: a past incident kept for analytics. Only its times, owner, escalation and outcome are recorded.',
      alertCount: [3, 8, 22][x.cx] ?? 3, users: [], systems: [], escalation: x.esc ? who(x.esc.to) : null,
      ackAt: at(x.ackAt), respondAt: at(x.respondAt), escalatedAt: x.esc ? at(x.esc.t) : null, escalatedBy: x.esc ? who(x.esc.from) : null,
      closureReason: x.status === 'false_positive' ? 'fp_tuning' : 'tp_contained', closureLessons: '', closedBy: who(x.closedBy), closedAt: at(x.resolvedAt),
      completedSteps: [], source: 'sample', createdAt: at(x.created), updatedAt: at(x.resolvedAt), resolvedAt: at(x.resolvedAt)} satisfies Prisma.IncidentCreateManyInput,
      timeline,
      // every incident has at least one correlated detection; for the history it is a summary line
      correlated: [{incidentId: id, alertId: 0, t: at(x.created), rule: 0, level: ({critical: 13, high: 11, medium: 9, low: 7} as Record<string, number>)[x.sev] ?? 7,
        description: `${str(x.cat)} detection (sample history)`, count: [3, 8, 22][x.cx] ?? 3, reason: 'Sample history', agent: '', ip: ''}]};
  });
  // The signed handovers of those 14 days, with counts worked out from the past incidents
  const pastHandovers = (f.historyHandovers ?? []).filter(h => h.signed).map(h => {
    const start = h.t - 8 * HOUR, within = (t: number) => t >= start && t < h.t;
    return {t: at(h.t + (h.lateMin ?? 0) * 60_000), by: str(h.by, 'Unknown'), shift: `Shift ${h.from}`, window: '', to: `Shift ${h.to}`, shiftStart: at(start),
      opened: (f.history ?? []).filter(x => within(x.created)).length, closed: (f.history ?? []).filter(x => within(x.resolvedAt)).length, open: h.carried,
      breached: 0, help: 0, down: 0, observations: 'Sample history: a past shift handover kept for analytics.', source: 'sample' as const};
  });
  const people = (f.people ?? f.analysts.map(a => ({id: a.id, name: a.name, tier: a.tier ?? 'L1', shift: 'B', onFloor: true, role: '', desk: null, presence: 'online'})));
  const agents = (f.agents ?? []).map(a => ({id: str(a.id), name: str(a.name), ip: str(a.ip), os: str(a.os), group: str(a.group), version: str(a.version),
    status: ['active', 'disconnected', 'never_connected'].includes(a.status) ? a.status : 'active', lastKeepAlive: maybe(a.lastKeepAlive), lastEvent: maybe(a.lastEvent),
    eps: Number.isInteger(a.eps) ? a.eps : 0, registered: at(a.registered), source: 'sample' as const}));
  return {incidents, alerts, runs, past, pastHandovers, people, agents};
}

export async function seed(db: PrismaClient, fixturePath = FIXTURE, now = Date.now()) {
  const f = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as W;
  const {incidents, alerts, runs, past, pastHandovers, people, agents} = fixtureToRows(f, now);
  await db.$transaction([
    db.alert.deleteMany({where: {source: 'sample'}}),
    db.incident.deleteMany({where: {source: 'sample'}}), // notes, timeline, indicators and actions cascade
    db.incident.createMany({data: incidents.map(x => x.incident)}),
    db.incident.createMany({data: past.map(x => x.incident)}),
    db.timelineEntry.createMany({data: past.flatMap(x => x.timeline)}),
    db.correlatedAlert.createMany({data: past.flatMap(x => x.correlated)}),
    db.incidentNote.createMany({data: incidents.flatMap(x => x.notes)}),
    db.timelineEntry.createMany({data: incidents.flatMap(x => x.timeline)}),
    db.indicator.createMany({data: incidents.flatMap(x => x.indicators)}),
    db.responseAction.createMany({data: incidents.flatMap(x => x.actions)}),
    db.evidence.createMany({data: incidents.flatMap(x => x.evidence)}),
    db.incidentLink.createMany({data: incidents.flatMap(x => x.links)}),
    db.correlatedAlert.createMany({data: incidents.flatMap(x => x.correlated)}),
    db.alert.createMany({data: alerts}),
    db.automationRun.createMany({data: runs.map(x => x.run)}),
    db.runLogEntry.createMany({data: runs.flatMap(x => x.log)}),
    ...(f.typeCatalogue ?? []).map(t => db.incidentType.upsert({where: {name: t.name}, create: t, update: t})),
    // The roster: desks are cleared first, so two people never hold one desk while it is reloaded
    db.analyst.updateMany({data: {desk: null}}),
    ...people.map(p => { const row = {name: p.name, tier: p.tier, shift: p.shift, onFloor: p.onFloor, role: p.role, desk: p.desk, presence: p.presence === 'away' ? 'away' : 'online'};
      return db.analyst.upsert({where: {id: p.id}, create: {id: p.id, ...row}, update: row}); }),
    db.agent.deleteMany({where: {source: 'sample'}}),
    db.agent.createMany({data: agents}),
    db.handover.deleteMany({where: {source: 'sample'}}),
    db.handover.createMany({data: pastHandovers}),
    db.dataSource.upsert({where: {name: 'Sample data'},
      create: {name: 'Sample data', kind: 'sample', connected: true, description: 'Generated demo data. Not real people, hosts or events.'},
      update: {kind: 'sample', connected: true}}),
  ]);
  return {incidents: incidents.length, alerts: alerts.length, runs: runs.length, past: past.length, people: people.length, agents: agents.length, handovers: pastHandovers.length};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = new PrismaClient();
  seed(db).then(n => console.log(`Seeded ${n.incidents} sample incidents, ${n.past} past ones, ${n.alerts} alerts, ${n.people} people, ${n.agents} agents and ${n.handovers} past handovers`))
    .catch(e => { console.error('Seed failed:', e.message); process.exitCode = 1; })
    .finally(() => db.$disconnect());
}
