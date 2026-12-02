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
type W = {analysts: {id: string; name: string; tier?: string}[]; typeCatalogue?: TypeRow[]; types?: string[]; world: {savedAt: number; incidents: any[]; alerts: any[]; runs?: any[]}};

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function fixtureToRows(f: W, now = Date.now()) {
  const shift = now - f.world.savedAt, at = (t: number) => new Date(t + shift);
  const name = new Map(f.analysts.map(a => [a.id, a.name]));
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
  return {incidents, alerts, runs};
}

export async function seed(db: PrismaClient, fixturePath = FIXTURE, now = Date.now()) {
  const f = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as W;
  const {incidents, alerts, runs} = fixtureToRows(f, now);
  await db.$transaction([
    db.alert.deleteMany({where: {source: 'sample'}}),
    db.incident.deleteMany({where: {source: 'sample'}}), // notes, timeline, indicators and actions cascade
    db.incident.createMany({data: incidents.map(x => x.incident)}),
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
    ...f.analysts.map(a => db.analyst.upsert({where: {id: a.id}, create: {id: a.id, name: a.name, tier: a.tier ?? 'L1'}, update: {name: a.name, tier: a.tier ?? 'L1'}})),
    db.dataSource.upsert({where: {name: 'Sample data'},
      create: {name: 'Sample data', kind: 'sample', connected: true, description: 'Generated demo data. Not real people, hosts or events.'},
      update: {kind: 'sample', connected: true}}),
  ]);
  return {incidents: incidents.length, alerts: alerts.length, runs: runs.length};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = new PrismaClient();
  seed(db).then(n => console.log(`Seeded ${n.incidents} sample incidents and ${n.alerts} sample alerts`))
    .catch(e => { console.error('Seed failed:', e.message); process.exitCode = 1; })
    .finally(() => db.$disconnect());
}
