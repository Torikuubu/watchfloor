/* Watchfloor API contracts (version 1).
   Every request and response the API accepts or returns is described here, and
   both the API and the web app validate against these schemas. Changing a field
   is a contract change: prefer adding; removing or renaming needs a new version.
   Times are ISO 8601 strings in UTC. */
import {z} from 'zod';

/* ---------- Vocabulary (same values as the web app) */
export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export const STATUSES = ['new', 'triage', 'in_progress', 'contained', 'resolved', 'false_positive'] as const;
export const OPEN_STATUSES = ['new', 'triage', 'in_progress', 'contained'] as const;
export const PRIORITIES = ['P1', 'P2', 'P3', 'P4'] as const;
// Where a record came from. "sample" is generated demo data; "live" will be a real source such as Wazuh.
export const SOURCES = ['sample', 'live'] as const;

export const Severity = z.enum(SEVERITIES);
export const Status = z.enum(STATUSES);
export const Priority = z.enum(PRIORITIES);
export const Source = z.enum(SOURCES);
export const IncidentId = z.string().regex(/^INC-\d{1,8}$/, 'An incident ID looks like INC-1234');
export const Timestamp = z.string().datetime({offset: true});

/* ---------- Permissions and roles (ADR-0002). The API checks these on every request;
   the web app uses the same list to show or hide controls. */
export const PERMISSIONS = [
  'incidents.view', 'incidents.create', 'incidents.assign', 'incidents.update', 'incidents.close', 'terminal.use',
  'agents.view', 'coverage.view', 'reports.view', 'analytics.view', 'analytics.people',
  'floor.view', 'team.view', 'floor.manage', 'handover.write', 'playbooks.manage', 'automation.approve',
  'settings.sla', 'settings.integrations', 'settings.notifications', 'admin.users',
] as const;
export const Permission = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof Permission>;
const ALL = [...PERMISSIONS];
export const DEFAULT_ROLES = [
  {id: 'admin', name: 'Administrator', description: 'Full access, including users, roles and the Wazuh connection.', permissions: ALL, locked: true},
  {id: 'manager', name: 'SOC manager', description: 'Runs the shift: assigns work, sets SLA targets and manages seating.',
    permissions: ALL.filter(p => p !== 'admin.users' && p !== 'settings.integrations'), locked: false},
  {id: 'l3', name: 'Incident responder (L3)', description: 'Owns serious incidents and can hand work to others.', locked: false,
    permissions: ['incidents.view', 'analytics.view', 'terminal.use', 'incidents.create', 'incidents.assign', 'incidents.update', 'incidents.close', 'agents.view',
      'coverage.view', 'floor.view', 'team.view', 'handover.write', 'playbooks.manage', 'reports.view', 'automation.approve']},
  {id: 'l2', name: 'SOC analyst (L2)', description: 'Investigates and closes incidents.', locked: false,
    permissions: ['incidents.view', 'analytics.view', 'terminal.use', 'incidents.create', 'incidents.update', 'incidents.close', 'agents.view', 'coverage.view',
      'floor.view', 'team.view', 'handover.write']},
  {id: 'l1', name: 'Triage analyst (L1)', description: 'Triages alerts, opens incidents and escalates.', locked: false,
    permissions: ['incidents.view', 'terminal.use', 'incidents.create', 'incidents.update', 'agents.view', 'floor.view']},
  {id: 'viewer', name: 'Read-only viewer', description: 'Sees dashboards and incidents but cannot change anything.', locked: false,
    permissions: ['incidents.view', 'analytics.view', 'agents.view', 'coverage.view', 'floor.view', 'team.view', 'reports.view']},
] as const satisfies readonly {id: string; name: string; description: string; permissions: readonly Permission[]; locked: boolean}[];

/* ---------- The signed-in person (GET /api/v1/me) */
export const Me = z.object({
  id: z.string(),
  username: z.string(),
  name: z.string(),
  role: z.object({id: z.string(), name: z.string()}).nullable(), // null: signed in, but no role assigned yet
  permissions: z.array(Permission),
  // The analyst on the roster this account belongs to (ADR-0012); null until an administrator links one
  analyst: z.object({id: z.string(), name: z.string()}).nullable(),
});
export type Me = z.infer<typeof Me>;

/* ---------- Users and roles (permission admin.users). Accounts are created by signing in;
   administrators assign roles, switch accounts on or off, and edit role permissions. */
export const RoleRecord = z.object({
  id: z.string(), name: z.string(), description: z.string(), permissions: z.array(Permission), locked: z.boolean(), users: z.number().int().nonnegative(),
});
export type RoleRecord = z.infer<typeof RoleRecord>;
export const RoleList = z.object({items: z.array(RoleRecord)});
export const UserRecord = z.object({
  id: z.string(), username: z.string(), name: z.string(), email: z.string().nullable(),
  role: z.object({id: z.string(), name: z.string()}).nullable(), active: z.boolean(),
  createdAt: Timestamp, lastSeenAt: Timestamp.nullable(),
  analyst: z.object({id: z.string(), name: z.string()}).nullable(), // ADR-0012
});
export type UserRecord = z.infer<typeof UserRecord>;
export const UserList = z.object({items: z.array(UserRecord)});
// POST /api/v1/users/:id
export const UserChange = z.discriminatedUnion('type', [
  z.object({type: z.literal('setRole'), role: z.string().regex(/^[\w-]{1,40}$/).nullable()}).strict(),
  z.object({type: z.literal('setActive'), active: z.boolean()}).strict(),
  // Link the account to an analyst on the roster (one account per analyst), or unlink it (ADR-0012)
  z.object({type: z.literal('setAnalyst'), analyst: z.string().regex(/^[\w-]{1,40}$/).nullable()}).strict(),
]);
export type UserChange = z.infer<typeof UserChange>;
// POST /api/v1/roles/:id  (the administrator role cannot be changed)
export const RoleChange = z.object({permissions: z.array(Permission).max(PERMISSIONS.length)}).strict();
export type RoleChange = z.infer<typeof RoleChange>;

// POST /auth/logout: where the browser goes next (the identity provider's end-session page, which returns to the app)
export const SignOutResult = z.object({redirect: z.string().url()});
export type SignOutResult = z.infer<typeof SignOutResult>;

/* ---------- Errors: every non-2xx response has this body */
export const ErrorBody = z.object({
  error: z.object({
    code: z.enum(['bad_request', 'unauthorized', 'forbidden', 'not_found', 'conflict', 'rate_limited', 'internal']),
    message: z.string(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

/* ---------- Health */
export const Health = z.object({
  status: z.enum(['ok', 'degraded']),
  database: z.enum(['up', 'down']),
  version: z.string(),
});
export type Health = z.infer<typeof Health>;

/* ---------- Data sources: drives the "simulated data" banner from the server, not from page code */
export const DataSource = z.object({
  name: z.string(),
  kind: Source,
  connected: z.boolean(),
  description: z.string(),
});
export const DataSourceList = z.object({items: z.array(DataSource)});
export type DataSource = z.infer<typeof DataSource>;

/* ---------- Incidents */
export const IncidentSummary = z.object({
  id: IncidentId,
  title: z.string(),
  severity: Severity,
  status: Status,
  priority: Priority,
  assignee: z.string().nullable(),
  host: z.string(),
  tactic: z.string(),
  help: z.boolean(),
  alertCount: z.number().int().nonnegative(),
  created: Timestamp,
  updated: Timestamp,
  resolvedAt: Timestamp.nullable(),
  source: Source,
  // Increases with every change; send it back as expectedVersion with a command (ADR-0003)
  version: z.number().int().positive(),
});
export type IncidentSummary = z.infer<typeof IncidentSummary>;

export const TimelineEntry = z.object({t: Timestamp, text: z.string(), by: z.string()});
export const Note = z.object({t: Timestamp, text: z.string(), by: z.string()});
export const Indicator = z.object({type: z.string(), value: z.string(), verdict: z.string(), note: z.string(), firstSeen: Timestamp.nullable()});
export const ResponseAction = z.object({
  id: z.string(), kind: z.string(), text: z.string(),
  state: z.enum(['planned', 'in_progress', 'done', 'skipped']), by: z.string().nullable(), changedAt: Timestamp.nullable(),
});
export const Evidence = z.object({
  id: z.string(), name: z.string(), kind: z.string(), detail: z.string(), description: z.string(), by: z.string(), t: Timestamp,
  collectedAt: Timestamp.nullable(), source: z.string(),
  entity: z.object({type: z.enum(['incident', 'alert', 'user', 'host', 'ip', 'domain', 'hash', 'other']), key: z.string(), label: z.string()}).nullable(),
  hash: z.string().regex(/^([a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/).nullable(),
  // The attached file, if any (ADR-0011): its record, never its contents
  file: z.object({name: z.string(), size: z.number().int().nonnegative(), sha256: z.string().regex(/^[a-f0-9]{64}$/), uploadedBy: z.string(), uploadedAt: Timestamp}).nullable(),
});
// Evidence files (ADR-0011): POST and GET /api/v1/incidents/:id/evidence/:evidenceId/file
export const EVIDENCE_MAX_BYTES = 25 * 1024 * 1024;
export const IncidentLink = z.object({incident: IncidentId, status: z.enum(['confirmed', 'dismissed']), reason: z.string(), by: z.string(), t: Timestamp});
export const CorrelatedAlert = z.object({
  alert: z.number().int().nonnegative(), t: Timestamp, rule: z.number().int(), level: z.number().int().min(0).max(15),
  description: z.string(), count: z.number().int().positive(), reason: z.string(), agent: z.string(), ip: z.string(),
});
export const Closure = z.object({reason: z.string(), lessons: z.string(), by: z.string(), t: Timestamp});

export const IncidentDetail = IncidentSummary.extend({
  description: z.string(),
  story: z.string(),
  ip: z.string(),
  users: z.array(z.string()),
  systems: z.array(z.string()),
  escalation: z.string().nullable(),
  // Detection and type (added in contract version 1.1, additive)
  incidentType: z.string(),
  rule: z.number().int().nonnegative(),
  level: z.number().int().min(0).max(15),
  ruleGroups: z.string(),
  technique: z.string(),
  techniqueName: z.string(),
  ackAt: Timestamp.nullable(),
  respondAt: Timestamp.nullable(),
  escalatedAt: Timestamp.nullable(),
  escalatedBy: z.string().nullable(),
  closure: Closure.nullable(),
  completedSteps: z.array(z.string()),
  notes: z.array(Note),
  timeline: z.array(TimelineEntry),
  indicators: z.array(Indicator),
  actions: z.array(ResponseAction),
  evidence: z.array(Evidence),
  links: z.array(IncidentLink),
  correlatedAlerts: z.array(CorrelatedAlert),
});
export type IncidentDetail = z.infer<typeof IncidentDetail>;

// Query string for GET /api/v1/incidents. Repeated filters are comma-separated: ?severity=critical,high
const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z.string().transform(s => s.split(',').map(x => x.trim()).filter(Boolean)).pipe(z.array(z.enum(values)).min(1));
export const IncidentListQuery = z.object({
  status: csv(STATUSES).optional(),
  severity: csv(SEVERITIES).optional(),
  open: z.enum(['true', 'false']).transform(v => v === 'true').optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  // Opaque: pass back the nextCursor from the previous page
  cursor: z.string().max(200).optional(),
}).strict();
export type IncidentListQuery = z.infer<typeof IncidentListQuery>;

export const IncidentList = z.object({items: z.array(IncidentSummary), nextCursor: z.string().nullable()});
export type IncidentList = z.infer<typeof IncidentList>;

/* ---------- Alerts */
export const Alert = z.object({
  id: z.number().int().nonnegative(),
  t: Timestamp,
  level: z.number().int().min(0).max(15),
  rule: z.number().int().nonnegative(),
  description: z.string(),
  agent: z.string(),
  ip: z.string(),
  tactic: z.string(),
  incident: IncidentId.nullable(),
  source: Source,
});
export type Alert = z.infer<typeof Alert>;

export const AlertListQuery = z.object({
  minLevel: z.coerce.number().int().min(0).max(15).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  cursor: z.string().max(200).optional(),
}).strict();
export type AlertListQuery = z.infer<typeof AlertListQuery>;
export const AlertList = z.object({items: z.array(Alert), nextCursor: z.string().nullable()});
export type AlertList = z.infer<typeof AlertList>;

/* Promoting an alert to an incident (ADR-0005): POST /api/v1/alerts/:id/promote, incidents.create.
   The same rules as the web app's Promote button: level 7 and up, once per alert. */
export const AlertId = z.coerce.number().int().nonnegative().max(2147483647);
export const PROMOTE_MIN_LEVEL = 7;
export const severityForAlertLevel = (level: number): 'high' | 'medium' | 'low' => level >= 12 ? 'high' : level >= 10 ? 'medium' : 'low';

/* ---------- Changing incidents (ADR-0003): one command at a time, with optimistic locking */

// The same cleaning as the web app's cleanText(): no control, zero-width or direction-override
// characters, whitespace collapsed (or blank lines limited, for multi-line text), length capped.
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g;
export const SafeText = (max: number, {multiline = false, optional = false} = {}) => z.string()
  .transform(s => {
    const t = s.replace(UNSAFE_CHARS, '');
    return (multiline ? t.replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n') : t.replace(/\s+/g, ' ')).trim();
  })
  .pipe(optional ? z.string().max(max) : z.string().min(1, 'must not be empty').max(max));
const SafeId = z.string().regex(/^[\w-]{1,60}$/, 'letters, digits, _ and - only');

export const CLOSE_REASONS = ['tp_contained', 'tp_noimpact', 'fp_tuning', 'benign', 'duplicate'] as const;
export const ACTION_KINDS = ['Containment', 'Remediation'] as const;
export const ACTION_STATES = ['planned', 'in_progress', 'done', 'skipped'] as const;
export const EVIDENCE_KINDS = ['Log export', 'File sample', 'Memory image', 'Disk image', 'Screenshot', 'Email', 'PCAP', 'Report', 'Other'] as const;
const PersonName = SafeText(60);

export const IncidentCommand = z.discriminatedUnion('type', [
  z.object({type: z.literal('assign'), assignee: PersonName.nullable()}).strict(),
  // Moving along the open stages; closing has its own command because it needs a reason
  z.object({type: z.literal('setStatus'), status: z.enum(OPEN_STATUSES)}).strict(),
  z.object({type: z.literal('close'), reason: z.enum(CLOSE_REASONS), lessons: SafeText(2000, {multiline: true})}).strict(),
  z.object({type: z.literal('reopen')}).strict(),
  z.object({type: z.literal('setHelp'), on: z.boolean()}).strict(),
  z.object({type: z.literal('escalate'), owner: PersonName.nullable()}).strict(),
  z.object({type: z.literal('addNote'), text: SafeText(2000, {multiline: true})}).strict(),
  z.object({type: z.literal('setPlaybookStep'), step: SafeId, stepText: SafeText(160), done: z.boolean()}).strict(),
  z.object({type: z.literal('addAction'), kind: z.enum(ACTION_KINDS), text: SafeText(160)}).strict(),
  z.object({type: z.literal('setActionState'), action: SafeId, state: z.enum(ACTION_STATES)}).strict(),
  z.object({type: z.literal('addIndicator'), indicatorType: SafeText(40), value: SafeText(300)}).strict(),
  z.object({type: z.literal('addEvidence'), name: SafeText(160), kind: z.enum(EVIDENCE_KINDS), description: SafeText(1000, {multiline: true, optional: true}),
    collectedAt: Timestamp.nullable(), source: SafeText(200, {optional: true}),
    entity: z.object({type: z.enum(['incident', 'alert', 'user', 'host', 'ip', 'domain', 'hash', 'other']), key: SafeText(300), label: SafeText(160)}).strict().nullable(),
    hash: z.string().trim().toLowerCase().regex(/^([a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/, 'must be an MD5, SHA-1 or SHA-256 value in hexadecimal').nullable()}).strict(),
  z.object({type: z.literal('reviewLink'), other: IncidentId, status: z.enum(['confirmed', 'dismissed']), reason: SafeText(300, {optional: true})}).strict(),
]);
export type IncidentCommand = z.infer<typeof IncidentCommand>;
export type CommandType = IncidentCommand['type'];

// The same permissions as the buttons in the web app
export const COMMAND_PERMISSION: Record<CommandType, Permission> = {
  assign: 'incidents.assign', setStatus: 'incidents.update', close: 'incidents.close', reopen: 'incidents.close', setHelp: 'incidents.update',
  escalate: 'incidents.update', addNote: 'incidents.update', setPlaybookStep: 'incidents.update', addAction: 'incidents.update',
  setActionState: 'incidents.update', addIndicator: 'incidents.update', addEvidence: 'incidents.update', reviewLink: 'incidents.update',
};

// POST /api/v1/incidents/:id/commands. expectedVersion is the incident's version the change was based on.
export const CommandRequest = z.object({expectedVersion: z.number().int().positive(), command: IncidentCommand}).strict();
export type CommandRequest = z.infer<typeof CommandRequest>;

// POST /api/v1/incidents (permission incidents.create)
export const CreateIncident = z.object({
  incidentType: SafeText(160), severity: Severity, host: SafeText(60), ip: SafeText(45, {optional: true}), assignee: PersonName.nullable(),
}).strict();
export type CreateIncident = z.infer<typeof CreateIncident>;

// 409 Conflict: someone else changed the incident first; this is what it looks like now
export const ConflictBody = ErrorBody.extend({current: z.lazy(() => IncidentDetail)});

/* ---------- Automation runs and approvals (ADR-0004). Running is simulated: nothing
   outside Watchfloor is called. The catalogue is shared by the browser and the server. */
export const AUTOMATIONS = [
  {id: 'block', label: 'Block indicator', system: 'Firewall / proxy / DNS', pattern: '^(Block|Sinkhole)\\b', approval: false, hint: '"Block" or "Sinkhole"'},
  {id: 'isolate', label: 'Isolate host', system: 'Endpoint protection (EDR)', pattern: '^Isolate\\b', approval: true, hint: '"Isolate"'},
  {id: 'disable', label: 'Disable account', system: 'Directory', pattern: '^(Disable|Lock)\\b(?! the task)', approval: true, hint: '"Disable" or "Lock" (accounts)'},
  {id: 'reset', label: 'Reset password and sessions', system: 'Directory', pattern: '^(Reset|Revoke)\\b', approval: true, hint: '"Reset" or "Revoke"'},
  {id: 'purge', label: 'Remove message from mailboxes', system: 'Mail', pattern: '^Remove the message from all mailboxes', approval: true, hint: '"Remove the message from all mailboxes"'},
] as const;
export type Automation = (typeof AUTOMATIONS)[number];
// The automation a response action's text matches, if any
export const automationFor = (actionText: string): Automation | null =>
  AUTOMATIONS.find(a => new RegExp(a.pattern, 'i').test(actionText)) ?? null;

export const RUN_STATES = ['pending', 'running', 'succeeded', 'failed', 'rejected'] as const;
export const RunId = z.string().regex(/^RUN-\d{1,8}$/, 'A run ID looks like RUN-1234');
export const AutomationRun = z.object({
  id: RunId,
  incident: IncidentId,
  action: z.string(),
  kind: z.enum(['block', 'isolate', 'disable', 'reset', 'purge']),
  text: z.string(),
  state: z.enum(RUN_STATES),
  requestedBy: z.string(),
  requestedAt: Timestamp,
  // true when the signed-in person asked for it (they cannot approve it)
  requestedByMe: z.boolean(),
  approvedBy: z.string().nullable(),
  decidedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  log: z.array(z.object({t: Timestamp, text: z.string()})),
});
export type AutomationRun = z.infer<typeof AutomationRun>;
export const RunList = z.object({items: z.array(AutomationRun)});
// POST /api/v1/incidents/:id/runs (incidents.update)
export const RunRequest = z.object({action: SafeId}).strict();
// POST /api/v1/runs/:id/decision (automation.approve; not the person who asked)
export const RunDecision = z.object({approve: z.boolean()}).strict();

/* ---------- Shift handovers (ADR-0006). A signed handover is a record that does not change.
   The server works out the incident facts (what is open, opened and closed since the shift
   started, who owns what); the person signing adds the notes and two counts only their
   screen knows (incidents past their SLA targets, agents not reporting). */
export const HandoverCounts = z.object({opened: z.number().int().nonnegative(), closed: z.number().int().nonnegative(), open: z.number().int().nonnegative(),
  breached: z.number().int().nonnegative(), help: z.number().int().nonnegative(), down: z.number().int().nonnegative()});
export const HandoverIncident = z.object({id: IncidentId, title: z.string(), priority: Priority, owner: z.string().nullable(), status: Status, note: z.string()});
export const Handover = z.object({
  id: z.number().int().positive(),
  t: Timestamp,
  by: z.string(),
  shift: z.string(),
  window: z.string(),
  to: z.string(),
  shiftStart: Timestamp,
  counts: HandoverCounts,
  incidents: z.array(HandoverIncident),
  observations: z.string(),
  pending: z.string(),
  nextSteps: z.string(),
});
export type Handover = z.infer<typeof Handover>;
export const HandoverList = z.object({items: z.array(Handover)});
// POST /api/v1/handovers (handover.write)
const HandoverText = SafeText(4000, {multiline: true, optional: true});
export const SignHandover = z.object({
  shift: SafeText(40),
  window: SafeText(20, {optional: true}),
  to: SafeText(40),
  // when the shift being handed over started; at most 24 hours ago
  shiftStart: Timestamp,
  // a note per open incident, by incident ID
  notes: z.record(IncidentId, SafeText(1000, {multiline: true, optional: true})).refine(r => Object.keys(r).length <= 500, 'too many notes'),
  observations: HandoverText,
  pending: HandoverText,
  nextSteps: HandoverText,
  breached: z.number().int().min(0).max(100000),
  agentsDown: z.number().int().min(0).max(100000),
}).strict();
export type SignHandover = z.infer<typeof SignHandover>;

/* ---------- Team settings (ADR-0007): response targets in minutes, per severity.
   Everyone signed in reads them; settings.sla changes them. */
const Minutes = (min: number) => z.number().int().min(min).max(100000);
const PerSeverity = (min: number) => z.object({critical: Minutes(min), high: Minutes(min), medium: Minutes(min), low: Minutes(min)}).strict();
export const TeamTargets = z.object({
  sla: PerSeverity(5),   // time to resolve
  ack: PerSeverity(1),   // time to acknowledge (first owner)
}).strict();
export type TeamTargets = z.infer<typeof TeamTargets>;
export const DEFAULT_TARGETS: TeamTargets = {sla: {critical: 60, high: 240, medium: 720, low: 2880}, ack: {critical: 15, high: 30, medium: 120, low: 480}};
// Shift times (ADR-0007, part 2): three 8-hour shifts change at `start` and every 8 hours after it,
// in the team's time zone (an IANA name such as "Africa/Accra" or "UTC")
const isTimeZone = (tz: string) => { try { new Intl.DateTimeFormat('en', {timeZone: tz}); return true; } catch { return false; } };
export const TeamShifts = z.object({
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time like 14:00'),
  timeZone: z.string().min(1).max(64).refine(isTimeZone, 'an IANA time zone such as Africa/Accra or UTC'),
}).strict();
export type TeamShifts = z.infer<typeof TeamShifts>;
export const DEFAULT_SHIFTS: TeamShifts = {start: '14:00', timeZone: 'UTC'};
export const TeamSettings = z.object({targets: TeamTargets, shifts: TeamShifts, updatedAt: Timestamp.nullable(), updatedBy: z.string().nullable()});
export type TeamSettings = z.infer<typeof TeamSettings>;

/* ---------- Teams/Slack delivery (ADR-0007). Channels are set in the server's environment;
   webhook addresses never leave the server. */
export const CHAT_EVENTS = ['critical', 'high', 'help', 'breach', 'handover', 'reminder', 'test'] as const;
export type ChatEvent = (typeof CHAT_EVENTS)[number];
export const ChatChannel = z.object({name: z.string(), provider: z.enum(['teams', 'slack']), events: z.array(z.enum(CHAT_EVENTS))});
export const ChatDelivery = z.object({
  id: z.number().int().positive(), t: Timestamp, channel: z.string(), provider: z.enum(['teams', 'slack']), event: z.enum(CHAT_EVENTS),
  title: z.string(), body: z.string(), incident: IncidentId.nullable(),
  state: z.enum(['queued', 'sent', 'failed']), status: z.number().int().nullable(), sentAt: Timestamp.nullable(),
});
export type ChatDelivery = z.infer<typeof ChatDelivery>;
// GET /api/v1/chat (settings.integrations)
export const ChatOverview = z.object({channels: z.array(ChatChannel), deliveries: z.array(ChatDelivery)});
export type ChatOverview = z.infer<typeof ChatOverview>;

/* ---------- Nightly statistics (ADR-0007, part 2): one row per finished day in the team's time zone.
   GET /api/v1/stats/daily (analytics.view). Minutes are medians; null when nothing happened. */
export const DailyStat = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  opened: z.number().int().nonnegative(), closed: z.number().int().nonnegative(),
  ackMedianMinutes: z.number().nonnegative().nullable(), resolveMedianMinutes: z.number().nonnegative().nullable(),
  ackMissed: z.number().int().nonnegative(), resolveMissed: z.number().int().nonnegative(), handovers: z.number().int().nonnegative(),
});
export type DailyStat = z.infer<typeof DailyStat>;
export const DailyStatList = z.object({timeZone: z.string(), items: z.array(DailyStat)});

/* ---------- Data retention (ADR-0007, part 2). Periods come from the server's environment; with
   none set nothing is deleted, and this report says how much data each period would remove.
   GET /api/v1/retention (admin.users). The audit log is never deleted. */
export const RETENTION_CATEGORIES = ['sessions', 'closedIncidents', 'alerts', 'handovers', 'chatDeliveries'] as const;
export const RetentionCategory = z.object({
  key: z.enum(RETENTION_CATEGORIES),
  label: z.string(),
  periodDays: z.number().int().positive().nullable(),
  olderThan: z.object({d30: z.number().int().nonnegative(), d90: z.number().int().nonnegative(), d365: z.number().int().nonnegative()}),
  lastRun: z.object({at: Timestamp, deleted: z.number().int().nonnegative()}).nullable(),
});
export const RetentionReport = z.object({categories: z.array(RetentionCategory), auditLog: z.literal('kept')});
export type RetentionReport = z.infer<typeof RetentionReport>;

/* ---------- The roster and the agents (ADR-0010) */
// The desks on the floor plan (apps/web: DESKS); a web test keeps the two equal
export const DESK_IDS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'L1', 'T1', 'T2'] as const;
export const DeskId = z.enum(DESK_IDS);
export const Person = z.object({
  id: z.string(), name: z.string(), tier: z.string(), role: z.string(),
  shift: z.enum(['A', 'B', 'C']), onFloor: z.boolean(), desk: DeskId.nullable(), presence: z.enum(['online', 'away']),
});
export type Person = z.infer<typeof Person>;
// POST /api/v1/people/:id: move someone to a desk (whoever sits there moves to theirs; floor.manage), or mark them
// away (floor.manage, or the analyst linked to the signed-in account, for themselves: ADR-0012)
export const PersonChange = z.object({desk: DeskId.optional(), presence: z.enum(['online', 'away']).optional()}).strict()
  .refine(c => c.desk !== undefined || c.presence !== undefined, 'give a desk or a presence');
export type PersonChange = z.infer<typeof PersonChange>;
export const AgentRecord = z.object({
  id: z.string(), name: z.string(), ip: z.string(), os: z.string(), group: z.string(), version: z.string(),
  status: z.enum(['active', 'disconnected', 'never_connected']), lastKeepAlive: Timestamp.nullable(), lastEvent: Timestamp.nullable(),
  eps: z.number().int().nonnegative(), registered: Timestamp, source: Source,
});
export type AgentRecord = z.infer<typeof AgentRecord>;

// GET /api/v1/events (server-sent events). Events carry IDs and states only, no content.
export const ServerEvent = z.discriminatedUnion('type', [
  z.object({type: z.literal('incident.changed'), id: IncidentId, version: z.number().int().positive()}),
  z.object({type: z.literal('run.changed'), id: RunId, state: z.enum(RUN_STATES)}),
  z.object({type: z.literal('alert.changed'), id: z.number().int().nonnegative(), incident: IncidentId}),
  z.object({type: z.literal('handover.signed'), id: z.number().int().positive()}),
  z.object({type: z.literal('settings.changed')}),
  z.object({type: z.literal('people.changed'), id: z.string()}),
  z.object({type: z.literal('hello'), at: Timestamp}),
]);
export type ServerEvent = z.infer<typeof ServerEvent>;

/* ---------- Workspace: everything the web app needs to start, in one bounded response.
   Open incidents plus incidents closed in the last 14 days, and the newest alerts. */
export const WORKSPACE_LIMITS = {closedDays: 14, incidents: 2000, alerts: 400, runs: 300, handovers: 60} as const;
export const Workspace = z.object({
  generatedAt: Timestamp,
  incidents: z.array(IncidentDetail).max(WORKSPACE_LIMITS.incidents),
  alerts: z.array(Alert).max(WORKSPACE_LIMITS.alerts),
  // the newest automation runs, every pending one included (ADR-0004)
  runs: z.array(AutomationRun).max(WORKSPACE_LIMITS.runs + 200),
  // the newest signed handovers (ADR-0006)
  handovers: z.array(Handover).max(WORKSPACE_LIMITS.handovers),
  // the team's response targets (ADR-0007)
  settings: TeamSettings,
  // the roster and the agents (ADR-0010)
  people: z.array(Person).max(500),
  agents: z.array(AgentRecord).max(5000),
  // alerts stored per hour over the last 14 days, oldest first; the last entry is the hour ending at generatedAt
  alertHours: z.array(z.number().int().nonnegative()).max(14 * 24),
  // what this server offers; evidenceFiles: storage for evidence files is set up (ADR-0011)
  features: z.object({evidenceFiles: z.boolean()}).default({evidenceFiles: false}),
  sources: z.array(DataSource),
});
export type Workspace = z.infer<typeof Workspace>;
