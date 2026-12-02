/* Background jobs (ADR-0007) against real PostgreSQL: team targets, the deadline check,
   Teams/Slack delivery (with a fake webhook: no request leaves this machine) and pg-boss
   itself. Sign-in is faked (fake-auth.ts): the cookie names a role. */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {DEFAULT_SHIFTS, DEFAULT_TARGETS} from '@watchfloor/contracts';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {auditLog, verifyAuditChain} from '../src/audit.ts';
import {chatDelivery, message, type Chat, type Post} from '../src/chat.ts';
import {incidentCommands, type ChangeEvent} from '../src/commands.ts';
import type {ChatChannelConfig} from '../src/config.ts';
import {PrismaStore} from '../src/db.ts';
import {ANNOUNCE_WITHIN_MS, deadlineCheck} from '../src/deadlines.ts';
import {shiftHandovers} from '../src/handovers.ts';
import {startJobs, type JobRunner} from '../src/jobs.ts';
import {teamSettings} from '../src/settings.ts';
import {handoverReminder} from '../src/reminders.ts';
import {dataRetention} from '../src/retention.ts';
import {nightlyStats, computeDay} from '../src/stats.ts';
import {dayIn, nextDay} from '../src/zoned.ts';
import {seed} from '../prisma/seed.ts';
import {fakeAuth} from './fake-auth.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:5173';
const CHANNELS: ChatChannelConfig[] = [
  {name: 'SOC critical', provider: 'teams', url: 'https://contoso.webhook.office.com/webhookb2/SECRET-TEAMS', events: ['critical', 'help', 'breach', 'test']},
  {name: '#soc-shift', provider: 'slack', url: 'https://hooks.slack.com/services/SECRET-SLACK', events: ['handover', 'reminder', 'breach', 'test']},
];
let pg: StartedPostgreSqlContainer, db: PrismaClient, app: FastifyInstance, chat: Chat;
const events: ChangeEvent[] = [], queued: number[] = [], posted: {url: string; body: unknown}[] = [];
let answer: () => Promise<{status: number}> = async () => ({status: 200});
const post: Post = async (url, body) => { posted.push({url, body}); return answer(); };

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16.9-alpine').start();
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: pg.getConnectionUri()}, stdio: 'pipe', shell: process.platform === 'win32'});
  db = new PrismaClient({datasources: {db: {url: pg.getConnectionUri()}}});
  await seed(db);
  const audit = auditLog(db), store = new PrismaStore(db), publish = (e: ChangeEvent) => { events.push(e); };
  chat = chatDelivery(db, CHANNELS, async id => { queued.push(id); }, ORIGIN, post);
  app = buildApp({store, auth: fakeAuth(), commands: incidentCommands(db, store, audit, publish, undefined, chat.notify),
    handovers: shiftHandovers(db, audit, publish, undefined, chat.notify), settings: teamSettings(db, audit, publish), chat,
    stats: nightlyStats(db), retention: dataRetention(db, audit, {}),
    version: 'it', appOrigin: ORIGIN, logLevel: 'silent'});
}, 300_000);
afterAll(async () => { await app?.close(); await db?.$disconnect(); await pg?.stop(); });
beforeEach(() => { events.length = 0; queued.length = 0; posted.length = 0; answer = async () => ({status: 200}); });

const as = (role: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({method, url, headers: method === 'POST' ? {origin: ORIGIN} : {}, cookies: {[SESSION_COOKIE]: role}, ...(payload ? {payload} : {})});
const deliveries = () => db.chatDelivery.findMany({orderBy: {id: 'asc'}});
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe('team response targets', () => {
  it('start as the defaults; everyone signed in can read them; the workspace has them', async () => {
    const r = await as('viewer', 'GET', '/api/v1/settings');
    expect(r.json()).toEqual({targets: DEFAULT_TARGETS, shifts: DEFAULT_SHIFTS, updatedAt: null, updatedBy: null});
    expect((await new PrismaStore(db).workspace()).settings.targets).toEqual(DEFAULT_TARGETS);
  });
  it('settings.sla changes them; the change is audited with before and after, and announced', async () => {
    const next = {sla: {...DEFAULT_TARGETS.sla, high: 180}, ack: DEFAULT_TARGETS.ack};
    expect((await as('l2', 'POST', '/api/v1/settings/targets', next)).statusCode).toBe(403);
    const r = await as('admin', 'POST', '/api/v1/settings/targets', next);
    expect(r.json()).toMatchObject({targets: next, updatedBy: 'Administrator'});
    const a = await db.auditEvent.findFirstOrThrow({where: {action: 'settings.targets'}, orderBy: {seq: 'desc'}});
    expect(a.details).toMatchObject({'before.sla.high': 240, 'after.sla.high': 180});
    expect(events).toContainEqual({type: 'settings.changed'});
    await as('admin', 'POST', '/api/v1/settings/targets', DEFAULT_TARGETS);
  });
  it('refuses targets that are missing, too small or not whole minutes', async () => {
    for (const bad of [{sla: DEFAULT_TARGETS.sla}, {...DEFAULT_TARGETS, sla: {...DEFAULT_TARGETS.sla, low: 2}}, {...DEFAULT_TARGETS, ack: {...DEFAULT_TARGETS.ack, high: 1.5}},
      {...DEFAULT_TARGETS, extra: 1}]) expect((await as('admin', 'POST', '/api/v1/settings/targets', bad)).statusCode).toBe(400);
  });
});

describe('the deadline check', () => {
  const check = () => deadlineCheck(db, auditLog(db), e => { events.push(e); }, chat.notify);
  const fresh = async (severity: 'critical' | 'high', createdMinutesAgo: number, assignee: string | null = null) => {
    const id = `INC-${7000000 + Math.floor(Math.random() * 999999)}`;
    await db.incident.create({data: {id, title: 'Test incident', severity, status: assignee ? 'triage' : 'new', priority: severity === 'critical' ? 'P1' : 'P2', assignee,
      ackAt: assignee ? new Date() : null, host: 'wks-test-01', ip: '', tactic: '', description: '', source: 'sample',
      createdAt: minutesAgo(createdMinutesAgo), updatedAt: minutesAgo(createdMinutesAgo), users: [], systems: [], completedSteps: []}});
    return id;
  };

  it('quietly records misses that happened long ago (sample data, downtime)', async () => {
    const r = await check()(new Date());
    expect(r.announced).toEqual([]);
    expect(r.quiet.length).toBeGreaterThan(0);
    expect(await db.incidentAlarm.count({where: {announced: true}})).toBe(0);
    expect(posted).toEqual([]);
  });

  it('a fresh miss is announced once: timeline, audit, live update and a message', async () => {
    const id = await fresh('critical', 61); // 60 minutes to resolve, 15 to acknowledge: both missed, the ack one 46 minutes ago
    const r = await check()(new Date());
    expect(r.announced.sort()).toEqual([`${id}:ack`, `${id}:resolve`]);
    const inc = await db.incident.findUniqueOrThrow({where: {id}, include: {timeline: true}});
    expect(inc.timeline.map(t => t.text).sort()).toEqual(['No owner within the acknowledge target (15 min for Critical)', 'Past its resolve target (1 h for Critical)']);
    expect(inc.timeline.every(t => t.by === 'Watchfloor')).toBe(true);
    expect(inc.version).toBe(3);
    expect(await db.auditEvent.count({where: {target: id, action: {startsWith: 'deadline.'}}})).toBe(2);
    expect(events.filter(e => e.type === 'incident.changed').length).toBe(2);
    // breach goes to both channels, twice (ack and resolve)
    expect((await deliveries()).filter(d => d.incidentId === id).map(d => d.channel).sort()).toEqual(['#soc-shift', '#soc-shift', 'SOC critical', 'SOC critical']);
    // and never again
    expect((await check()(new Date())).announced).toEqual([]);
  });

  it('an owned incident has no acknowledge miss; targets come from the team settings', async () => {
    const id = await fresh('high', 200, 'Ama Owusu');
    expect((await check()(new Date())).announced).toEqual([]);  // high: 240 minutes to resolve
    await db.teamSetting.upsert({where: {key: 'targets'}, create: {key: 'targets', value: {...DEFAULT_TARGETS, sla: {...DEFAULT_TARGETS.sla, high: 180}}, updatedAt: new Date()},
      update: {value: {...DEFAULT_TARGETS, sla: {...DEFAULT_TARGETS.sla, high: 180}}}});
    // (sample incidents that are now late too are announced as well)
    expect((await check()(new Date())).announced).toContain(`${id}:resolve`);
    await db.teamSetting.delete({where: {key: 'targets'}});
  });

  it('two instances checking at the same moment announce each miss once', async () => {
    const id = await fresh('critical', 70, 'Ama Owusu');
    const [a, b] = await Promise.all([check()(new Date()), check()(new Date())]);
    expect([...a.announced, ...b.announced]).toEqual([`${id}:resolve`]);
  });

  it('the announce window is one hour', () => { expect(ANNOUNCE_WITHIN_MS).toBe(3600_000); });
});

describe('Teams/Slack delivery', () => {
  it('new critical incidents, help requests and signed handovers are queued for the channels that want them', async () => {
    const created = (await as('l2', 'POST', '/api/v1/incidents', {incidentType: (await db.incidentType.findFirstOrThrow()).name, severity: 'critical', host: 'wks-test-09', ip: '', assignee: null})).json();
    await as('l2', 'POST', `/api/v1/incidents/${created.id}/commands`, {expectedVersion: 1, command: {type: 'setHelp', on: true}});
    await as('l2', 'POST', '/api/v1/handovers', {shift: 'Shift B', window: '', to: 'Shift C', shiftStart: minutesAgo(60).toISOString(), notes: {}, observations: '', pending: '', nextSteps: '', breached: 0, agentsDown: 0});
    const rows = (await deliveries()).slice(-3);
    expect(rows.map(r => [r.event, r.channel])).toEqual([['critical', 'SOC critical'], ['help', 'SOC critical'], ['handover', '#soc-shift']]);
    expect(rows[0]!.title).toContain(created.id);
    expect(queued).toEqual(rows.map(r => r.id));
  });

  it('a delivery is posted to its channel; the record never holds the address', async () => {
    const [d] = (await deliveries()).slice(-1);
    await chat.deliver(d!.id, false);
    expect(posted[0]!.url).toBe('https://hooks.slack.com/services/SECRET-SLACK');
    const after = await db.chatDelivery.findUniqueOrThrow({where: {id: d!.id}});
    expect(after).toMatchObject({state: 'sent', status: 200, attempts: 1});
    expect(JSON.stringify(after)).not.toContain('SECRET');
    await chat.deliver(d!.id, false); // already sent: not posted again
    expect(posted.length).toBe(1);
  });

  it('a provider error is retried, and recorded as failed on the last attempt; a 4xx is not retried', async () => {
    await chat.notify('test', 'T', 'B');
    const [teams] = (await deliveries()).filter(d => d.event === 'test' && d.channel === 'SOC critical').slice(-1);
    answer = async () => ({status: 503});
    await expect(chat.deliver(teams!.id, false)).rejects.toThrow(/trying again/);
    expect((await db.chatDelivery.findUniqueOrThrow({where: {id: teams!.id}})).state).toBe('queued');
    await chat.deliver(teams!.id, true);
    expect(await db.chatDelivery.findUniqueOrThrow({where: {id: teams!.id}})).toMatchObject({state: 'failed', status: 503, attempts: 2});
    const [slack] = (await deliveries()).filter(d => d.event === 'test' && d.channel === '#soc-shift').slice(-1);
    answer = async () => ({status: 404});
    await chat.deliver(slack!.id, false);  // no throw: retrying will not help
    expect((await db.chatDelivery.findUniqueOrThrow({where: {id: slack!.id}})).state).toBe('failed');
    answer = async () => { throw new Error('ECONNRESET'); };
    await chat.notify('test', 'T2', 'B2');
    const [net] = (await deliveries()).slice(-1);
    await expect(chat.deliver(net!.id, false)).rejects.toThrow(/network error/);
  });

  it('messages: Slack text is escaped; Teams gets an Adaptive Card with a link', () => {
    const s = message('slack', {event: 'breach', title: 'INC-1 · <script>&', body: 'x', incidentId: 'INC-1'}, ORIGIN) as {text: string};
    expect(s.text).toContain('&lt;script&gt;&amp;');
    expect(s.text).toContain(`<${ORIGIN}/#incidents|Open Watchfloor>`);
    const t = message('teams', {event: 'critical', title: 'T', body: 'B', incidentId: 'INC-1'}, ORIGIN) as {attachments: {content: {type: string; actions: {url: string}[]}}[]};
    expect(t.attachments[0]!.content.type).toBe('AdaptiveCard');
    expect(t.attachments[0]!.content.actions[0]!.url).toBe(`${ORIGIN}/#incidents`);
  });

  it('the overview shows channels without addresses, to settings.integrations only; the test message reaches every channel that wants it', async () => {
    expect((await as('l2', 'GET', '/api/v1/chat')).statusCode).toBe(403);
    const r = await as('admin', 'GET', '/api/v1/chat');
    expect(r.json().channels).toEqual(CHANNELS.map(({name, provider, events}) => ({name, provider, events})));
    expect(r.body).not.toContain('SECRET');
    const before = (await deliveries()).length;
    expect((await as('admin', 'POST', '/api/v1/chat/test')).statusCode).toBe(202);
    expect((await deliveries()).length).toBe(before + 2);
  });

  it('with no channels set up, nothing is stored or sent', async () => {
    const none = chatDelivery(db, [], async () => { throw new Error('must not queue'); }, ORIGIN, post);
    const before = (await deliveries()).length;
    await none.notify('critical', 'T', 'B', null);
    expect((await deliveries()).length).toBe(before);
    expect((await none.overview()).channels).toEqual([]);
  });
});

describe('pg-boss', () => {
  let jobs: JobRunner | null = null;
  afterAll(async () => { await jobs?.stop(); });
  it('runs a queued delivery in the background and survives as rows in PostgreSQL', async () => {
    const runner = chatDelivery(db, CHANNELS, id => jobs!.enqueueDelivery(id), ORIGIN, post);
    jobs = await startJobs(pg.getConnectionUri(), {checkDeadlines: async () => ({announced: [], quiet: []}), chat: () => runner}, () => {});
    await runner.notify('handover', 'Background test', 'B');
    const [d] = (await deliveries()).slice(-1);
    for (let i = 0; i < 40 && (await db.chatDelivery.findUniqueOrThrow({where: {id: d!.id}})).state !== 'sent'; i++) await new Promise(r => setTimeout(r, 500));
    expect((await db.chatDelivery.findUniqueOrThrow({where: {id: d!.id}})).state).toBe('sent');
    const rows = await db.$queryRaw<{n: bigint}[]>`SELECT count(*) AS n FROM pgboss.schedule WHERE name = 'deadline-check'`;
    expect(Number(rows[0]!.n)).toBe(1);
  }, 60_000);
});

describe('audit', () => {
  it('the chain verifies and holds no message text or addresses', async () => {
    const rows = await db.auditEvent.findMany({where: {action: {startsWith: 'deadline.'}}});
    expect(JSON.stringify(rows.map(r => [r.target, r.details]))).not.toMatch(/SECRET|Test incident/);
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });
});

/* ---------- Part 2: shift times, handover reminders, nightly statistics, clean-up */
describe('team shift times', () => {
  it('settings.sla changes the shift start and time zone; bad values are refused', async () => {
    expect((await as('l2', 'POST', '/api/v1/settings/shifts', {start: '06:00', timeZone: 'Africa/Accra'})).statusCode).toBe(403);
    for (const bad of [{start: '6am', timeZone: 'UTC'}, {start: '06:00', timeZone: 'Nowhere/Here'}, {start: '06:00'}])
      expect((await as('admin', 'POST', '/api/v1/settings/shifts', bad)).statusCode).toBe(400);
    const r = await as('admin', 'POST', '/api/v1/settings/shifts', {start: '06:00', timeZone: 'Africa/Accra'});
    expect(r.json()).toMatchObject({shifts: {start: '06:00', timeZone: 'Africa/Accra'}, updatedBy: 'Administrator'});
    const a = await db.auditEvent.findFirstOrThrow({where: {action: 'settings.shifts'}, orderBy: {seq: 'desc'}});
    expect(a.details).toMatchObject({'before.start': '14:00', 'after.start': '06:00', 'after.timeZone': 'Africa/Accra'});
    await db.teamSetting.delete({where: {key: 'shifts'}});
  });
});

describe('the handover reminder', () => {
  const remind = () => handoverReminder(db, auditLog(db), chat.notify);
  // with the default shifts (14:00 UTC), 21:40 UTC is 20 minutes before the 22:00 change
  const late = new Date('2026-12-05T21:40:00Z'), early = new Date('2026-12-05T18:00:00Z');
  it('waits until the last 30 minutes of the shift', async () => {
    expect(await remind()(early)).toBe('not_due');
  });
  it('reminds once when nobody has signed a handover, to the channels that take reminders', async () => {
    const reminderChannels = CHANNELS.filter(c => c.events.includes('reminder')).length;
    const before = (await deliveries()).length;
    expect(await remind()(late)).toBe('sent');
    expect(await remind()(new Date(late.getTime() + 5 * 60_000))).toBe('already_sent');
    expect((await deliveries()).length).toBe(before + reminderChannels);
    expect(await db.auditEvent.count({where: {action: 'handover.reminder'}})).toBe(1);
  });
  it('does not remind when a handover was signed during the shift', async () => {
    await db.handover.create({data: {t: new Date('2026-12-06T21:00:00Z'), by: 'Ada', shift: 'Shift B', to: 'Shift C', shiftStart: new Date('2026-12-06T14:00:00Z'),
      opened: 0, closed: 0, open: 0, breached: 0, help: 0, down: 0}});
    expect(await remind()(new Date('2026-12-06T21:40:00Z'))).toBe('signed');
  });
});

describe('nightly statistics', () => {
  it('stores each finished day once, never today', async () => {
    const now = new Date();
    const stored = await nightlyStats(db).run(now);
    expect(stored.length).toBe(14);
    expect(stored).not.toContain(dayIn(now, 'UTC'));
    expect(await nightlyStats(db).run(now)).toEqual([]);
    const r = await as('l2', 'GET', '/api/v1/stats/daily');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({timeZone: 'UTC'});
    expect(r.json().items[0].day).toBe(stored[0]);
    expect((await as('norole', 'GET', '/api/v1/stats/daily')).statusCode).toBe(403);
  });
  it("counts a day's incidents, response times, misses and handovers", async () => {
    // a day well before the sample history, so only these two incidents fall on it
    const day = '2026-06-10', at = (hhmm: string) => new Date(`${day}T${hhmm}:00Z`);
    const mk = (id: string, created: string, ack: string | null, resolved: string | null) => db.incident.create({data: {id, title: 't', severity: 'high', priority: 'P2',
      status: resolved ? 'resolved' : 'triage', host: 'h', ip: '', tactic: '', description: '', source: 'sample', createdAt: at(created), updatedAt: at(created),
      ackAt: ack ? at(ack) : null, resolvedAt: resolved ? at(resolved) : null, users: [], systems: [], completedSteps: []}});
    await mk('INC-8800001', '08:00', '08:10', '10:00');
    await mk('INC-8800002', '09:00', '09:30', null);
    await db.incidentAlarm.create({data: {incidentId: 'INC-8800002', kind: 'resolve', dueAt: at('13:00'), seenAt: at('13:01'), announced: true}});
    expect(await computeDay(db, day, 'UTC')).toEqual({opened: 2, closed: 1, ackMedianMinutes: 20, resolveMedianMinutes: 120, ackMissed: 0, resolveMissed: 1, handovers: 0});
    // 10:00 UTC is already midnight of the next day in a zone 14 hours ahead
    expect(await computeDay(db, nextDay(day), 'Pacific/Kiritimati')).toMatchObject({opened: 0, closed: 1});
  });
});

describe('the clean-up job', () => {
  it('with no periods set it deletes nothing and records that it ran', async () => {
    const before = await db.incident.count();
    const r = await dataRetention(db, auditLog(db), {}).run();
    expect(Object.values(r).every(n => n === 0)).toBe(true);
    expect(await db.incident.count()).toBe(before);
    expect(await db.retentionRun.count({where: {periodDays: null}})).toBe(5);
  });
  it('reports how much each period would remove, to admins only; the audit log is kept', async () => {
    expect((await as('l3', 'GET', '/api/v1/retention')).statusCode).toBe(403);
    const r = (await as('admin', 'GET', '/api/v1/retention')).json();
    expect(r.auditLog).toBe('kept');
    expect(r.categories.map((c: {key: string}) => c.key)).toEqual(['sessions', 'closedIncidents', 'alerts', 'handovers', 'chatDeliveries']);
    const h = r.categories.find((c: {key: string}) => c.key === 'handovers');
    expect(h).toMatchObject({periodDays: null, lastRun: {deleted: 0}});
    expect(h.olderThan.d30).toBeGreaterThanOrEqual(0);
  });
  it('with a period set it deletes only what is older, and audits the count', async () => {
    await db.chatDelivery.create({data: {t: new Date(Date.now() - 400 * 24 * 3600_000), channel: 'x', provider: 'slack', event: 'test', title: 'old', body: ''}});
    const keep = await db.chatDelivery.count({where: {t: {gte: new Date(Date.now() - 365 * 24 * 3600_000)}}});
    const r = await dataRetention(db, auditLog(db), {chatDeliveries: 365}).run();
    expect(r.chatDeliveries).toBe(1);
    expect(await db.chatDelivery.count()).toBe(keep);
    const a = await db.auditEvent.findFirstOrThrow({where: {action: 'retention.delete'}, orderBy: {seq: 'desc'}});
    expect(a.details).toEqual({periodDays: 365, deleted: 1});
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });
  it('closed incidents go with everything attached to them; open ones stay', async () => {
    const t = new Date(Date.now() - 500 * 24 * 3600_000);
    await db.incident.create({data: {id: 'INC-8800009', title: 'old closed', severity: 'low', priority: 'P4', status: 'resolved', host: 'h', ip: '', tactic: '', description: '',
      source: 'sample', createdAt: t, updatedAt: t, resolvedAt: t, users: [], systems: [], completedSteps: [], timeline: {create: [{t, text: 'x', by: 'y'}]}}});
    const open = await db.incident.count({where: {status: {notIn: ['resolved', 'false_positive']}}});
    await dataRetention(db, auditLog(db), {closedIncidents: 365}).run();
    expect(await db.incident.findUnique({where: {id: 'INC-8800009'}})).toBeNull();
    expect(await db.timelineEntry.count({where: {incidentId: 'INC-8800009'}})).toBe(0);
    expect(await db.incident.count({where: {status: {notIn: ['resolved', 'false_positive']}}})).toBe(open);
  });
});
