/* =========================================================
   Persistence
   ---------------------------------------------------------
   Settings-type data (preferences, users and roles, playbooks, handovers,
   saved hunts, intel status, terminal history and snippets, notification
   read state) is stored per key, each validated when read back.
   The operational state (incidents with their notes, evidence, actions and
   activity; alerts; automation runs; agent and seating state; ID counters)
   is stored as ONE versioned snapshot, "world", so it always restores
   as a consistent whole. On load:
     - a valid snapshot replaces the freshly generated sample,
     - a damaged one is moved to "world.damaged" (kept, not deleted) and the
       sample is used, with a message,
     - none: the generated sample is used.
   Everything stays in this browser. See docs/review-2.md, section 1.
   ========================================================= */
const SCHEMA_VERSION = 2;
// Upgrades from older saved data, in order. Each receives nothing and edits storage directly.
const MIGRATIONS = {
  // v1 → v2: single schema key; the free-text handover draft from early versions is folded into draft v2 elsewhere and can go
  2:() => { try { localStorage.removeItem('watchfloor:handoverDraft'); } catch(e){} },
};
const storageState = {ok:true, restored:null, damaged:false, savedAt:null, lastError:null};
(function migrate(){
  const v = clampInt(store.get('schema', 1), 1, 999, 1);
  if (v > SCHEMA_VERSION){ storageState.lastError = 'Saved data is from a newer version of Watchfloor; it was left untouched and not loaded.'; return; }
  for (let k = v + 1; k <= SCHEMA_VERSION; k++) if (MIGRATIONS[k]) MIGRATIONS[k]();
  if (v !== SCHEMA_VERSION) store.set('schema', SCHEMA_VERSION);
})();

/* ---------- Validation of the snapshot */
const CSS_COLOR = v => typeof v === 'string' && /^(var\(--[\w-]{1,30}\)|#[0-9a-f]{3,8})$/i.test(v) ? v : 'var(--accent)';
// Defined here, not taken from 12b-case.js: this file runs before that one loads
const ACTION_STATES = ['planned', 'in_progress', 'done', 'skipped'];
const tOk = v => Number.isFinite(v) && v > 0 ? v : null;
const strList = (v, max, len) => Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, max).map(x => cleanText(x, len)).filter(Boolean) : [];
// A malformed record is dropped; a programming error (ReferenceError etc.) is NOT swallowed, so it shows up in tests
const objList = (v, max, fn) => Array.isArray(v) ? v.slice(0, max).map((x, k) => { if (!isObj(x)) return null; try { return fn(x, k); } catch(e){ if (e instanceof ReferenceError || e instanceof SyntaxError) throw e; return null; } }).filter(Boolean) : [];
const personName = v => cleanText(v, 60);
function cleanChainItem(c){ return Number.isFinite(c.t) ? {id:clampInt(c.id, 0, 1e9, 0), t:c.t, rule:clampInt(c.rule, 0, 1e7, 0), level:clampInt(c.level, 0, 15, 0), desc:cleanText(c.desc, 300), n:clampInt(c.n, 1, 1e5, 1), why:cleanText(c.why, 200), agent:cleanText(c.agent, 60), ip:cleanText(c.ip, 45)} : null; }
function cleanIncident(x){
  if (typeof x.id !== 'string' || !/^INC-\d{1,8}$/.test(x.id) || !SEV_LABEL[x.severity] || !STATUS[x.status] || !Number.isInteger(x.tpl) || !TPL[x.tpl] || !tOk(x.created)) return null;
  const open = x.status !== 'resolved' && x.status !== 'false_positive';
  const o = {id:x.id, tpl:x.tpl, title:cleanText(x.title, 160) || TPL[x.tpl].title, severity:x.severity, status:x.status,
    assignee:analystById[x.assignee] ? x.assignee : null, owner:rosterById[x.owner] ? x.owner : undefined, created:x.created, updated:tOk(x.updated) || x.created,
    host:cleanText(x.host, 60) || HOSTS[0], ip:cleanText(x.ip, 45), rule:clampInt(x.rule, 0, 1e7, 0), level:clampInt(x.level, 0, 15, 0),
    groups:cleanText(x.groups, 120), tactic:cleanText(x.tactic, 40), tech:cleanText(x.tech, 20), techName:cleanText(x.techName, 80), desc:cleanText(x.desc, 300),
    help:open && x.help === true, alertCount:clampInt(x.alertCount, 0, 1e6, 0), ackAt:tOk(x.ackAt), resolvedAt:open ? null : tOk(x.resolvedAt) || tOk(x.updated) || x.created,
    respondAt:tOk(x.respondAt), escalatedAt:tOk(x.escalatedAt), escalatedBy:rosterById[x.escalatedBy] ? x.escalatedBy : null, escalation:analystById[x.escalation] ? x.escalation : null,
    story:cleanText(x.story, 2000), priority:['P1', 'P2', 'P3', 'P4'].includes(x.priority) ? x.priority : priorityOf(x.severity, x.host),
    users:strList(x.users, 20, 60), systems:strList(x.systems, 20, 60), done:Array.isArray(x.done) ? x.done.filter(s => typeof s === 'string' && SAFE_ID.test(s)).slice(0, 100) : [],
    notes:objList(x.notes, 300, n => tOk(n.t) && cleanText(n.text, 2000, true) ? {t:n.t, text:cleanText(n.text, 2000, true), by:personName(n.by)} : null),
    timeline:objList(x.timeline, 500, e => tOk(e.t) ? {t:e.t, text:cleanText(e.text, 500), c:CSS_COLOR(e.c), by:personName(e.by)} : null),
    iocs:objList(x.iocs, 100, c => cleanText(c.value, 300) ? {type:cleanText(c.type, 40), value:cleanText(c.value, 300), verdict:cleanText(c.verdict, 30), note:cleanText(c.note, 300), firstSeen:tOk(c.firstSeen) || x.created} : null),
    evidence:objList(x.evidence, 200, (e, k) => cleanText(e.name, 160) ? {id:typeof e.id === 'string' && SAFE_ID.test(e.id) ? e.id : `ev-${x.id}-${k}`, name:cleanText(e.name, 160), kind:cleanText(e.kind, 40), detail:cleanText(e.detail, 300), desc:cleanText(e.desc, 1000, true),
      by:personName(e.by), t:tOk(e.t) || x.created, collectedAt:tOk(e.collectedAt) || undefined, source:cleanText(e.source, 200),
      // the attached file's record (API mode, ADR-0011)
      file:isObj(e.file) && /^[a-f0-9]{64}$/.test(e.file.sha256) && Number.isInteger(e.file.size) ? {name:cleanText(e.file.name, 200), size:e.file.size, sha256:e.file.sha256, by:personName(e.file.by), t:tOk(e.file.t)} : undefined,
      entity:isObj(e.entity) && typeof e.entity.type === 'string' && /^(incident|alert|user|host|ip|domain|hash|other)$/.test(e.entity.type) ? {type:e.entity.type, key:cleanText(e.entity.key, 300), label:cleanText(e.entity.label, 200)} : null,
      hash:typeof e.hash === 'string' && /^([a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/i.test(e.hash) ? e.hash.toLowerCase() : undefined} : null),
    chain:objList(x.chain, 500, cleanChainItem),
    actions:objList(x.actions, 100, a => typeof a.id === 'string' && SAFE_ID.test(a.id) && ACTION_STATES.includes(a.state) && cleanText(a.text, 160) ? {id:a.id, kind:a.kind === 'Remediation' ? 'Remediation' : 'Containment', text:cleanText(a.text, 160), state:a.state, by:a.by == null ? null : personName(a.by), t:tOk(a.t) || undefined} : null),
    closure:open || !isObj(x.closure) ? null : {reason:CLOSE_REASONS[x.closure.reason] ? x.closure.reason : 'tp_contained', lessons:cleanText(x.closure.lessons, 2000, true), by:personName(x.closure.by), t:tOk(x.closure.t) || x.created},
    corrKey:typeof x.corrKey === 'string' ? cleanText(x.corrKey, 120) : undefined, userTouched:x.userTouched === true,
    // the server's version of this incident (API mode); sent back with every change (ADR-0003)
    version:clampInt(x.version, 1, 1e9, 1),
    links:objList(x.links, 100, l => typeof l.inc === 'string' && /^INC-\d{1,8}$/.test(l.inc) && ['confirmed', 'dismissed'].includes(l.status) && tOk(l.t) ? {inc:l.inc, status:l.status, reason:cleanText(l.reason, 300), by:personName(l.by), t:l.t} : null)};
  if (!o.chain.length) return null; // every incident has at least one correlated alert
  o.alerts = o.chain; o.liveChain = null;
  if (!open && !o.closure) o.closure = {reason:o.status === 'false_positive' ? 'fp_tuning' : 'tp_contained', lessons:'', by:'Shift lead', t:o.resolvedAt};
  return o;
}
function cleanAlert(a){
  if (!Number.isFinite(a.id) || !tOk(a.t)) return null;
  return {id:a.id, t:a.t, level:clampInt(a.level, 0, 15, 0), rule:clampInt(a.rule, 0, 1e7, 0), desc:cleanText(a.desc, 300), tactic:cleanText(a.tactic, 40), agent:cleanText(a.agent, 60), ip:cleanText(a.ip, 45),
    promoted:typeof a.promoted === 'string' && /^INC-\d{1,8}$/.test(a.promoted) ? a.promoted : a.promoted === true, user:typeof a.user === 'string' ? cleanText(a.user, 60) : undefined,
    story:typeof a.story === 'string' ? cleanText(a.story, 20) : undefined, target:typeof a.target === 'string' ? cleanText(a.target, 60) : undefined};
}
function cleanRun(r){
  if (typeof r.id !== 'string' || !/^RUN-\d{1,8}$/.test(r.id) || !/^INC-\d{1,8}$/.test(r.inc) || !['pending', 'running', 'succeeded', 'failed', 'rejected'].includes(r.state) || !tOk(r.requestedAt)) return null;
  // A run that was "running" when the page closed cannot finish; record that honestly
  const interrupted = r.state === 'running';
  return {id:r.id, inc:r.inc, act:cleanText(r.act, 60), kind:cleanText(r.kind, 20), text:cleanText(r.text, 160), state:interrupted ? 'failed' : r.state, requestedBy:personName(r.requestedBy), requestedAt:r.requestedAt,
    approvedBy:r.approvedBy ? personName(r.approvedBy) : undefined, finishedAt:interrupted ? r.requestedAt : tOk(r.finishedAt) || undefined,
    mine:r.mine === true,
    log:objList(r.log, 50, l => tOk(l.t) ? {t:l.t, text:cleanText(l.text, 300)} : null).concat(interrupted ? [{t:now(), text:'Simulated result: failed. The page was closed while this run was in progress.'}] : [])};
}
// Returns a clean world, or null if the snapshot cannot be trusted
function cleanWorld(w){
  if (!isObj(w) || w.v !== SCHEMA_VERSION || !Array.isArray(w.incidents) || !Array.isArray(w.alerts)) return null;
  const inc = objList(w.incidents, 2000, cleanIncident);
  if (w.incidents.length && inc.length < w.incidents.length * 0.8) return null; // too much damage: do not half-restore
  const ids = new Set(); const uniq = inc.filter(i => !ids.has(i.id) && ids.add(i.id));
  return {savedAt:tOk(w.savedAt), incidents:uniq, alerts:objList(w.alerts, 600, cleanAlert),
    runs:Array.isArray(w.runs) ? objList(w.runs, 500, cleanRun).filter(r => ids.has(r.inc)) : null, runSeq:clampInt(w.runSeq, 1000, 1e8, 1000),
    incSeq:Math.max(clampInt(w.incSeq, 1, 1e8, 4120), ...uniq.map(i => +i.id.slice(4) + 1)), alertSeq:clampInt(w.alertSeq, 1, 1e9, 1),
    agents:objList(w.agents, 500, a => typeof a.id === 'string' ? {id:a.id, status:oneOf(a.status, ['active', 'disconnected', 'never_connected'], null), lastKA:tOk(a.lastKA), lastEvent:tOk(a.lastEvent), eps:clampInt(a.eps, 0, 1e5, 0)} : null),
    seats:objList(w.seats, 100, s => analystById[s.id] ? {id:s.id, desk:typeof s.desk === 'string' && DESKS.some(d => d.id === s.desk) ? s.desk : null, presence:oneOf(s.presence, ['online', 'away'], null)} : null)};
}

/* ---------- Where the snapshot is kept: the persistence adapter
   Restore and save talk only to this object, never to localStorage directly,
   so phase 2 can keep the snapshot on the API by swapping the adapter.
     read()          the saved snapshot as text, or null when there is none
     write(text)     replace the saved snapshot (throws when it cannot save)
     quarantine(raw) keep a damaged snapshot aside (never deleted) and clear the live one
     clear()         remove the saved snapshot and any damaged copy (Reset sample data)
   The calls are synchronous because the app restores before the rest of it loads.
   In API mode the loader in scripts/build.mjs fetches /api/v1/workspace first and
   starts the app with it (WF_BOOT), so read() has the data without waiting. */
const browserWorldAdapter = {
  name:'browser',
  read(){ return localStorage.getItem('watchfloor:world'); },
  write(text){ localStorage.setItem('watchfloor:world', text); },
  quarantine(raw){ localStorage.setItem('watchfloor:world.damaged', raw); localStorage.removeItem('watchfloor:world'); },
  clear(){ localStorage.removeItem('watchfloor:world'); localStorage.removeItem('watchfloor:world.damaged'); },
};
/* How this page was started (see scripts/build.mjs): {mode:'browser'}, or {mode:'api', workspace}
   once /api/v1/workspace has loaded, or {mode:'api', error} when it could not be reached. */
const BOOT = (typeof WF_BOOT !== 'undefined' && WF_BOOT) || {mode:'browser'};
const API_MODE = BOOT.mode === 'api';
// The API's incident shape -> the app's, checked by the same validators as stored data
function serverMapping(){
  const byName = new Map(ANALYSTS.map(a => [a.name, a.id]));
  const types = new Map(TPL.map((t, k) => [t.title, k]));
  const rosterByName = new Map(ROSTER.map(p => [p.name, p.id]));
  return {schemaVersion:SCHEMA_VERSION, analystId:n => (n && byName.get(n)) || null, rosterId:n => (n && rosterByName.get(n)) || null, typeIndex:t => types.get(t) ?? 0};
}
// One incident from the API (IncidentDetail) as an app incident, or null if it does not validate
function incidentFromServer(detail){
  const w = worldFromWorkspace({generatedAt:new Date().toISOString(), incidents:[detail], alerts:[]}, serverMapping());
  try { return cleanIncident(w.incidents[0]); } catch(e){ return null; }
}
// In API mode the server stores every change (07c-incident-store.js sends commands); this adapter only reads
const apiWorldAdapter = {
  name:'api',
  read(){ return BOOT.workspace ? JSON.stringify(worldFromWorkspace(BOOT.workspace, serverMapping())) : null; },
  write(){ /* the API is the record: nothing to write here */ },
  quarantine(){},
  clear(){},
};
let worldAdapter = API_MODE ? apiWorldAdapter : browserWorldAdapter;
// Swap where the snapshot is kept (tests now, the API adapter later). Returns the adapter that was in use.
function useWorldAdapter(a){ const was = worldAdapter; worldAdapter = a; return was; }

/* ---------- Restore (runs before history and everything that reads incidents) */
let WORLD = null;
(function restore(){
  if (storageState.lastError) return;
  let raw;
  try { raw = worldAdapter.read(); } catch(e){ storageState.ok = false; storageState.lastError = 'Browser storage is blocked, so nothing is saved.'; return; }
  if (!raw) return;
  let parsed = null; try { parsed = JSON.parse(raw); } catch(e){}
  let w = null;
  try { w = parsed && cleanWorld(parsed); } catch(e){ console.error('Watchfloor: could not restore the saved session', e); w = null; }
  if (!w){
    // API mode: never show the page's own sample data as if it were the server's; say so plainly
    if (API_MODE){ storageState.ok = false; storageState.lastError = "The server data did not pass this page's checks, so this page shows its own sample data and saves nothing. Reload; if it stays, tell an administrator."; return; }
    try { worldAdapter.quarantine(raw); } catch(e){}
    storageState.damaged = true;
    return;
  }
  WORLD = w;
  incidents.length = 0; incidents.push(...w.incidents);
  alerts.length = 0; alerts.push(...w.alerts.sort((a, b) => b.t - a.t));
  incSeq = Math.max(incSeq, w.incSeq); alertSeq = Math.max(alertSeq, w.alertSeq, ...alerts.map(a => a.id + 1), ...incidents.flatMap(i => i.chain.map(c => c.id + 1)));
  w.agents.forEach(s => { const a = AGENTS.find(x => x.id === s.id); if (a && s.status){ Object.assign(a, {status:s.status, lastKA:s.lastKA, lastEvent:s.lastEvent, eps:s.eps}); } });
  // API mode: the server's seating is complete and consistent, so start from empty desks (ADR-0010)
  if (API_MODE) w.seats.forEach(s => { if (analystById[s.id]) analystById[s.id].desk = null; });
  w.seats.forEach(s => { const a = analystById[s.id]; if (s.desk && !ANALYSTS.some(x => x !== a && x.desk === s.desk)) a.desk = s.desk; if (s.presence) a.presence = s.presence; });
  storageState.restored = w.savedAt; storageState.savedAt = w.savedAt;
})();
// If the API could not be reached, the page runs on its own sample data and saves nothing: say so plainly
if (API_MODE && BOOT.error){
  storageState.ok = false;
  storageState.lastError = 'The Watchfloor API could not be reached, so this page shows its own sample data. Changes are not saved.';
}

/* ---------- Save */
let worldTimer = null;
function worldSnapshot(){
  return {v:SCHEMA_VERSION, savedAt:now(), incSeq, alertSeq, runSeq,
    // Closed incidents older than 14 days and the oldest alerts are dropped to keep the snapshot small
    incidents:incidents.filter(i => isOpen(i) || now() - (i.resolvedAt || i.updated) < 14 * 24 * HR).map(i => { const o = Object.assign({}, i); delete o.alerts; delete o.liveChain; return o; }),
    alerts:alerts.slice(0, 400), runs:RUNS.slice(0, 300),
    agents:AGENTS.map(a => ({id:a.id, status:a.status, lastKA:a.lastKA, lastEvent:a.lastEvent, eps:a.eps})),
    seats:ANALYSTS.map(a => ({id:a.id, desk:a.desk, presence:a.presence}))};
}
function saveWorldNow(){
  clearTimeout(worldTimer); worldTimer = null;
  if (storageState.lastError && !storageState.ok) return false;
  if (API_MODE) return true; // the server already stored each change as it was made
  try {
    worldAdapter.write(JSON.stringify(worldSnapshot()));
    storageState.ok = true; storageState.savedAt = now();
  } catch(e){
    const was = storageState.ok; storageState.ok = false; storageState.lastError = /quota/i.test(String(e && e.name || e)) ? 'Browser storage is full.' : 'Browser storage is blocked.';
    if (was) setTimeout(() => toast('Changes are not being saved', storageState.lastError + ' Your work stays on screen until you reload. See Preferences → Data & storage.', 'var(--crit)'), 0);
  }
  renderSaveState();
  return storageState.ok;
}
const saveWorld = () => { if (!worldTimer) worldTimer = setTimeout(saveWorldNow, 700); };
// Never lose the last few changes when the tab is closed or hidden
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && worldTimer) saveWorldNow(); });
window.addEventListener('pagehide', () => { if (worldTimer) saveWorldNow(); });
function renderSaveState(){
  const el = document.getElementById('saveState'); if (!el) return;
  el.hidden = storageState.ok;
  el.textContent = storageState.ok ? '' : 'Not saving: ' + (storageState.lastError || 'storage unavailable');
}

/* ---------- Reset */
const SAMPLE_KEYS = ['world', 'world.damaged', 'handovers', 'handoverDraft2', 'huntSaved', 'huntFindings', 'intelState', 'termHistory', 'termSnippets', 'notifRead', 'notifEvents'];
function resetSampleData(all){
  clearTimeout(worldTimer); worldTimer = null;
  window.removeEventListener('pagehide', saveWorldNow);
  try { worldAdapter.clear(); } catch(e){}
  try {
    if (all) Object.keys(localStorage).filter(k => k.startsWith('watchfloor:')).forEach(k => localStorage.removeItem(k));
    else SAMPLE_KEYS.forEach(k => localStorage.removeItem('watchfloor:' + k));
  } catch(e){}
  storageState.resetting = true;
  location.reload();
}
function storageUsage(){
  const out = []; let total = 0;
  try { for (let k = 0; k < localStorage.length; k++){ const key = localStorage.key(k); if (!key || !key.startsWith('watchfloor:')) continue; const n = (localStorage.getItem(key) || '').length * 2; total += n; out.push([key.slice(11), n]); } } catch(e){}
  return {items:out.sort((a, b) => b[1] - a[1]), total};
}
