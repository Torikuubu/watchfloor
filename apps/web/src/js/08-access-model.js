/* =========================================================
   Users, roles and permissions (sample accounts)
   ========================================================= */
const PERMS = [
  {id:'incidents.view', label:'View incidents and alerts', group:'Incidents'},
  {id:'incidents.create', label:'Create incidents and promote alerts', group:'Incidents'},
  {id:'incidents.assign', label:'Assign and reassign incidents', group:'Incidents'},
  {id:'incidents.update', label:'Change status, add notes, request help', group:'Incidents'},
  {id:'incidents.close', label:'Close incidents (resolved or false positive)', group:'Incidents'},
  {id:'terminal.use', label:'Use the analyst terminal', group:'Incidents'},
  {id:'agents.view', label:'View agent health', group:'Monitoring'},
  {id:'coverage.view', label:'View detection coverage', group:'Monitoring'},
  {id:'reports.view', label:'View and export reports', group:'Monitoring'},
  {id:'analytics.view', label:'View SOC analytics (operations, shifts, team totals)', group:'Monitoring'},
  {id:'analytics.people', label:'View named analyst performance and workload', group:'Monitoring'},
  {id:'floor.view', label:'View the analyst floor', group:'Floor and team'},
  {id:'team.view', label:'View team workload', group:'Floor and team'},
  {id:'floor.manage', label:'Change seating and mark analysts away', group:'Floor and team'},
  {id:'handover.write', label:'Write and sign off shift handovers', group:'Shift'},
  {id:'playbooks.manage', label:'Edit playbooks', group:'Shift'},
  {id:'automation.approve', label:'Approve simulated response actions', group:'Shift'},
  {id:'settings.sla', label:'Edit SLA targets', group:'Settings'},
  {id:'settings.integrations', label:'Edit the Wazuh connection', group:'Settings'},
  {id:'settings.notifications', label:'Manage Teams and Slack alerts', group:'Settings'},
  {id:'admin.users', label:'Manage users and roles', group:'Administration'},
];
const ALL_PERMS = PERMS.map(p => p.id);
const DEFAULT_ROLES = [
  {id:'admin', name:'Administrator', desc:'Full access, including users, roles and the Wazuh connection.', perms:ALL_PERMS.slice(), locked:true},
  {id:'manager', name:'SOC manager', desc:'Runs the shift: assigns work, sets SLA targets and manages seating.', perms:ALL_PERMS.filter(p => p !== 'admin.users' && p !== 'settings.integrations')},
  {id:'l3', name:'Incident responder (L3)', desc:'Owns serious incidents and can hand work to others.', perms:['incidents.view','analytics.view','terminal.use','incidents.create','incidents.assign','incidents.update','incidents.close','agents.view','coverage.view','floor.view','team.view','handover.write','playbooks.manage','reports.view','automation.approve']},
  {id:'l2', name:'SOC analyst (L2)', desc:'Investigates and closes incidents.', perms:['incidents.view','analytics.view','terminal.use','incidents.create','incidents.update','incidents.close','agents.view','coverage.view','floor.view','team.view','handover.write']},
  {id:'l1', name:'Triage analyst (L1)', desc:'Triages alerts, opens incidents and escalates.', perms:['incidents.view','terminal.use','incidents.create','incidents.update','agents.view','floor.view']},
  {id:'viewer', name:'Read-only viewer', desc:'Sees dashboards and incidents but cannot change anything.', perms:['incidents.view','analytics.view','agents.view','coverage.view','floor.view','team.view','reports.view']},
];
const TIER_ROLE = {Lead:'manager', L3:'l3', L2:'l2', Hunt:'l2', DE:'l2', L1:'l1'};
const REAL_USER = 'u-admin';
const DEFAULT_USERS = [
  {id:REAL_USER, name:'You', title:'SOC platform admin', role:'admin', active:true, mfa:true, last:T0, username:'admin'},
  ...ANALYSTS.map((a, k) => ({id:'u-' + a.id, analyst:a.id, name:a.name, title:a.role, role:TIER_ROLE[a.tier] || 'l1', active:true, mfa:k % 6 !== 4, last:T0 - (a.presence === 'away' ? 25 : 2 + k) * MIN})),
  {id:'u-kojo', name:'Kojo Asamoah', title:'Head of security operations', role:'manager', active:true, mfa:true, last:T0 - 3*HR},
  {id:'u-esi', name:'Esi Quaye', title:'Compliance auditor', role:'viewer', active:true, mfa:true, last:T0 - 26*HR},
  {id:'u-jm', name:'João Martins', title:'Former triage analyst', role:'l1', active:false, mfa:false, last:T0 - 21*24*HR},
];
const DEFAULT_AUDIT = [
  {t:T0 - 50*MIN, who:'You', text:"Changed Nadia Rahman's role from Triage analyst (L1) to SOC analyst (L2)"},
  {t:T0 - 4*HR, who:'You', text:'Disabled João Martins'},
  {t:T0 - 26*HR, who:'You', text:'Granted "Edit SLA targets" to SOC manager'},
  {t:T0 - 72*HR, who:'You', text:'Added Esi Quaye as Read-only viewer'},
];
// Saved access data is validated record by record: anything malformed is dropped, unknown
// permissions are discarded. This keeps the page working; it is NOT a security control,
// because anyone can rewrite browser storage. Real enforcement belongs on a server.
const ID_RE = /^[\w-]{1,40}$/;
function cleanRole(r){
  if (!isObj(r) || typeof r.id !== 'string' || !ID_RE.test(r.id)) return null;
  const name = cleanText(r.name, 40); if (!name) return null;
  return {id:r.id, name, desc:cleanText(r.desc, 200), perms:Array.isArray(r.perms) ? [...new Set(r.perms.filter(p => ALL_PERMS.includes(p)))] : [], locked:r.locked === true};
}
function cleanUser(u){
  if (!isObj(u) || typeof u.id !== 'string' || !ID_RE.test(u.id)) return null;
  const name = cleanText(u.name, 60); if (!name) return null;
  const o = {id:u.id, name, title:cleanText(u.title, 60), role:typeof u.role === 'string' && ID_RE.test(u.role) ? u.role : 'viewer', active:bool(u.active, false), mfa:bool(u.mfa, false), last:Number.isFinite(u.last) ? u.last : 0};
  if (typeof u.username === 'string' && /^[a-z0-9._-]{1,32}$/.test(u.username)) o.username = u.username;
  return o;
}
const cleanAudit = l => Array.isArray(l) ? l.filter(e => isObj(e) && Number.isFinite(e.t)).slice(0, 200).map(e => ({t:e.t, who:cleanText(e.who, 60) || 'Unknown', text:cleanText(e.text, 300), kind:oneOf(e.kind, ['access', 'terminal'], 'access')})) : null;
const savedAccess = (raw => isObj(raw) ? raw : null)(store.get('access', null));
const savedRoles = savedAccess && Array.isArray(savedAccess.roles) ? savedAccess.roles.map(cleanRole).filter(Boolean).filter((r, k, a) => a.findIndex(x => x.id === r.id) === k) : null;
let ROLES = savedRoles && savedRoles.length ? savedRoles : clone(DEFAULT_ROLES);
// Roles saved by an older version get newly added permissions according to the defaults
if (savedRoles && savedRoles.length){
  const known = Array.isArray(savedAccess.knownPerms) && savedAccess.knownPerms || ['incidents.view','incidents.create','incidents.assign','incidents.update','incidents.close','floor.view','team.view','floor.manage','settings.sla','settings.integrations','admin.users'];
  const fresh = ALL_PERMS.filter(p => !known.includes(p));
  ROLES.forEach(r => { const d = DEFAULT_ROLES.find(x => x.id === r.id); fresh.forEach(p => { if (d && d.perms.includes(p) && !r.perms.includes(p)) r.perms.push(p); }); });
}
let USERS = clone(DEFAULT_USERS);
if (savedAccess && Array.isArray(savedAccess.users)){
  savedAccess.users.slice(0, 500).map(cleanUser).filter(Boolean).forEach(su => { const u = USERS.find(x => x.id === su.id); if (u) Object.assign(u, {role:su.role, active:su.active, mfa:su.mfa}); else USERS.push(su); });
}
let audit = (savedAccess && cleanAudit(savedAccess.audit)) || clone(DEFAULT_AUDIT);
function normalizeAccess(){
  let admin = ROLES.find(r => r.id === 'admin');
  if (!admin){ admin = clone(DEFAULT_ROLES[0]); ROLES.unshift(admin); }
  admin.perms = ALL_PERMS.slice(); admin.locked = true;
  USERS.forEach(u => { if (!ROLES.find(r => r.id === u.role)) u.role = 'viewer'; });
  if (!ROLES.find(r => r.id === 'viewer')) ROLES.push(clone(DEFAULT_ROLES[5]));
}
normalizeAccess();
// API mode: the signed-in person (GET /api/v1/me) is "You", with the role and permissions the server gave them.
// Local role edits are ignored and nothing here is saved, so the screen never claims more than the server allows.
if (API_MODE && BOOT.me){
  ROLES = clone(DEFAULT_ROLES); normalizeAccess();
  const u = USERS.find(x => x.id === REAL_USER);
  Object.assign(u, {name:BOOT.me.name, username:BOOT.me.username, title:'Signed in through the identity provider', active:true,
    role:BOOT.me.role && ROLES.some(r => r.id === BOOT.me.role.id) ? BOOT.me.role.id : 'viewer'});
}
// API mode: "You" are the analyst an administrator linked to your account (ADR-0012), or nobody on the roster
function linkSignedInAnalyst(){
  if (!(API_MODE && BOOT.me)) return;
  const u = USERS.find(x => x.id === REAL_USER), id = BOOT.me.analyst && BOOT.me.analyst.id;
  u.analyst = id && analystById[id] ? id : undefined;
}
linkSignedInAnalyst();
const saveAccess = () => { if (!API_MODE) store.set('access', {roles:ROLES, users:USERS, audit:audit.slice(0, 200), knownPerms:ALL_PERMS}); };
let meId = REAL_USER;
const me = () => USERS.find(u => u.id === meId) || USERS[0];
const roleOf = u => ROLES.find(r => r.id === u.role) || ROLES.find(r => r.id === 'viewer');
const can = p => {
  // Signed in through the API: the server's permissions decide (it checks them again on every request)
  if (API_MODE && BOOT.me && meId === REAL_USER) return BOOT.me.permissions.includes(p);
  const u = me(); return !!(u && u.active && roleOf(u).perms.includes(p));
};
const dispName = u => u.id === REAL_USER ? 'You' : u.name;
const meName = () => dispName(me());
const avatarText = u => u.id === REAL_USER ? 'YO' : esc(initials(u.name));
function makeUsername(name){
  const p = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean);
  if (!p.length) return 'user';
  return p.length > 1 ? p[0][0] + p[p.length - 1] : p[0];
}
const uname = u => u.username || makeUsername(u.name);
const activeAdmins = () => USERS.filter(u => u.active && u.role === 'admin').length;
// floor.manage, or your own presence (in API mode: the analyst linked to your account, ADR-0012; the server checks again)
const canPresence = a => !!a && (can('floor.manage') || (!!me().analyst && me().analyst === a.id));
const presenceAttr = a => canPresence(a) ? '' : 'disabled title="Your role cannot change presence"';
function logAudit(text, who, kind){ audit.unshift({t:now(), who:who || meName(), text, kind:kind || 'access'}); if (audit.length > 200) audit.length = 200; saveAccess(); }

