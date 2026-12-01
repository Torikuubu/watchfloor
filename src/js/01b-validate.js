/* =========================================================
   Input validation
   Everything a person types, and everything read back from browser
   storage, goes through these helpers before it is used. Browser storage
   can be edited by anyone with DevTools, so it is untrusted input, never
   a source of truth. Output is still escaped with esc() when rendered;
   validation keeps values well-formed, escaping keeps them inert.
   ========================================================= */
// Control characters, zero-width characters and bidirectional overrides (used to disguise text)
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g;
function cleanText(v, max = 200, multiline = false){
  let s = typeof v === 'string' ? v : v == null ? '' : typeof v === 'number' ? String(v) : '';
  s = s.replace(UNSAFE_CHARS, '');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n') : s.replace(/\s+/g, ' ');
  return s.trim().slice(0, max);
}
const isTime = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
function clampInt(v, min, max, d){
  if (v === '' || v === null || typeof v === 'boolean') return d;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
}
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneOf = (v, list, d) => list.includes(v) ? v : d;
const bool = (v, d) => typeof v === 'boolean' ? v : d;
// A URL is only accepted with an explicit http(s) scheme, so "javascript:" and friends never get through
function httpUrl(v){
  if (typeof v !== 'string' || v.length > 300) return null;
  try { const u = new URL(v.trim()); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href.replace(/\/$/, '') : null; } catch(e){ return null; }
}
// Read from storage, keeping the value only if `ok` accepts it
function storeGet(k, d, ok){ const v = store.get(k, d); try { return ok(v) ? v : d; } catch(e){ return d; } }

/* ---------- Preferences: one rule per key. A rule returns the clean value, or undefined to reject. */
const NOTIFY_EVENTS = ['critical', 'help', 'breach', 'handover', 'agent'];
const PREF_RULES = {
  theme:v => oneOf(v, ['system', 'light', 'dark']),
  density:v => oneOf(v, ['comfortable', 'compact']),
  floorMode:v => oneOf(v, ['3d', '2d']),
  liveInterval:v => clampInt(v, 3, 120),
  capacity:v => clampInt(v, 1, 20),
  shiftName:v => { const s = cleanText(v, 40); return s || undefined; },
  shiftStart:v => isTime(v) ? v : undefined,
  shiftEnd:v => isTime(v) ? v : undefined,
  wazuhApi:v => httpUrl(v) || undefined,
  indexer:v => httpUrl(v) || undefined,
  // A user name only: never a password or token
  apiUser:v => { const s = cleanText(v, 64); return /^[\w.@-]+$/.test(s) ? s : undefined; },
};
const PREF_HINT = {
  liveInterval:'Use a whole number of seconds between 3 and 120.', capacity:'Use a whole number between 1 and 20.',
  shiftName:'Give the shift a name (up to 40 characters).', shiftStart:'Use a 24-hour time such as 14:00.', shiftEnd:'Use a 24-hour time such as 22:00.',
  wazuhApi:'Use a full http:// or https:// address.', indexer:'Use a full http:// or https:// address.', apiUser:'Letters, numbers and . _ @ - only.',
};
const BOOL_PREFS = ['h24', 'live', 'labels', 'autoRotate', 'pulse', 'shadows', 'notifyCritical', 'notifyHelp', 'notifyAssign', 'notifyResolve', 'verifyTls'];
function cleanTargets(v, d, min){ const o = {}; for (const k of Object.keys(d)) o[k] = clampInt(isObj(v) ? v[k] : undefined, min, 100000, d[k]); return o; }
function cleanChannels(v, d){
  if (!Array.isArray(v)) return clone(d);
  return v.filter(isObj).slice(0, 20).map((c, k) => ({
    id:typeof c.id === 'string' && /^[\w-]{1,40}$/.test(c.id) ? c.id : 'c' + (k + 1), provider:oneOf(c.provider, ['teams', 'slack'], 'teams'),
    name:cleanText(c.name, 60) || 'Unnamed channel', on:bool(c.on, false),
    events:Array.isArray(c.events) ? [...new Set(c.events.filter(e => NOTIFY_EVENTS.includes(e)))] : [],
  }));
}
// Returns a complete, valid preferences object built from defaults plus whatever in `saved` passes its rule
function sanitizePrefs(saved, d){
  const s = isObj(saved) ? saved : {}, out = clone(d);
  for (const [k, rule] of Object.entries(PREF_RULES)){ if (k in s){ const v = rule(s[k]); if (v !== undefined) out[k] = v; } }
  for (const k of BOOL_PREFS) out[k] = bool(s[k], d[k]);
  out.sla = cleanTargets(s.sla, d.sla, 5);
  out.ack = cleanTargets(s.ack, d.ack, 1);
  out.channels = cleanChannels(s.channels, d.channels);
  return out;
}

/* ---------- Other stored records. Each cleaner returns valid data or null (caller uses its default). */
const SAFE_ID = /^[\w-]{1,60}$/;
const cleanList = (v, max, fn) => Array.isArray(v) ? v.slice(0, max).map(x => { try { return isObj(x) ? fn(x) : null; } catch(e){ return null; } }).filter(Boolean) : null;
function cleanPlaybooks(v){
  const l = cleanList(v, 50, p => {
    if (!SAFE_ID.test(p.id) || !Array.isArray(p.steps)) return null;
    return {id:p.id, name:cleanText(p.name, 60) || p.id, desc:cleanText(p.desc, 300),
      steps:cleanList(p.steps, 60, s => SAFE_ID.test(s.id) && PHASES.includes(s.phase) && cleanText(s.text, 160) ? {id:s.id, phase:s.phase, text:cleanText(s.text, 160)} : null)};
  });
  return l && l.length ? l : null;
}
const PRIORITIES = ['P1', 'P2', 'P3', 'P4'];
function cleanHandovers(v){
  return cleanList(v, 20, h => {
    if (!Number.isFinite(h.t)) return null;
    const c = isObj(h.counts) ? h.counts : {}, counts = {};
    for (const k of ['opened', 'closed', 'open', 'breached', 'help', 'down']) counts[k] = clampInt(c[k], 0, 100000, 0);
    return {t:h.t, by:cleanText(h.by, 60), shift:cleanText(h.shift, 40), window:cleanText(h.window, 20), to:cleanText(h.to, 40), counts,
      incidents:cleanList(h.incidents, 200, x => ({id:cleanText(x.id, 20), title:cleanText(x.title, 160), priority:oneOf(x.priority, PRIORITIES, 'P3'), owner:cleanText(x.owner, 60), status:cleanText(x.status, 30), note:cleanText(x.note, 1000, true)})) || [],
      observations:cleanText(h.observations || h.notes, 4000, true), pending:cleanText(h.pending, 4000, true), nextSteps:cleanText(h.nextSteps, 4000, true)};
  });
}
function cleanHandoverDraft(v){
  if (!isObj(v)) return null;
  const notes = {};
  if (isObj(v.incNotes)) for (const [k, n] of Object.entries(v.incNotes).slice(0, 200)) if (SAFE_ID.test(k) && typeof n === 'string') notes[k] = cleanText(n, 1000, true);
  return {incNotes:notes, observations:cleanText(v.observations, 4000, true), pending:cleanText(v.pending, 4000, true), nextSteps:cleanText(v.nextSteps, 4000, true)};
}
const cleanSavedQueries = v => cleanList(v, 50, s => { const name = cleanText(s.name, 60), q = cleanText(s.q, 300); return name && q ? {name, q} : null; });
const cleanFindings = v => cleanList(v, 100, f => {
  const title = cleanText(f.title, 140); if (!title || !Number.isFinite(f.t)) return null;
  return {title, sev:oneOf(f.sev, ['critical', 'high', 'medium', 'low'], 'medium'), notes:cleanText(f.notes, 1000, true), q:cleanText(f.q, 300), count:clampInt(f.count, 0, 1e6, 0),
    host:cleanText(f.host, 60), by:cleanText(f.by, 60), t:f.t, inc:typeof f.inc === 'string' && /^INC-\d{1,8}$/.test(f.inc) ? f.inc : undefined};
});
function cleanIntelState(v){
  if (!isObj(v)) return null;
  const o = {};
  for (const [k, s] of Object.entries(v).slice(0, 2000)) if (k.length <= 300 && isObj(s) && ['active', 'false_positive', 'expired'].includes(s.status))
    o[k] = {status:s.status, by:cleanText(s.by, 60), t:Number.isFinite(s.t) ? s.t : 0, note:cleanText(s.note, 300)};
  return o;
}
