/* =========================================================
   Incident store
   ---------------------------------------------------------
   The only code that changes an incident after it is created, or adds one to
   the list. Views and features call these named actions instead of editing
   fields, so every change is handled the same way:
     - the incident's "updated" time is set,
     - it is marked as this person's work when they made the change
       (the simulation then leaves it alone),
     - the world snapshot is saved (debounced),
     - listeners registered with onIncidentChange() are told what changed,
       and onStoreChange() listeners (the screen refresh) are told something did.
   Features therefore never call refresh() after a store action.
   `by` is who made the change: omitted or meName() means the person using the
   app; anything else (an analyst name, "Correlation engine", "Automation
   (simulated)") is the simulation and does not mark the incident as theirs.

   API mode (ADR-0003): each action sends a command to the server instead and
   applies the incident the server returns. Nothing is changed locally first.
   The server checks permissions and rules again; a stale copy gets 409 and the
   page shows the other person's change. Live updates from other people arrive
   through startLiveUpdates().
   tests/store.test.mjs fails if another file changes incident data directly.
   ========================================================= */
const incListeners = new Set(), storeListeners = new Set();
// fn(incident, change) where change is {kind, ...details}; returns a function that removes the listener
function onIncidentChange(fn){ incListeners.add(fn); return () => incListeners.delete(fn); }
// fn(change) for any change the store makes (incidents and alerts); the screen refresh subscribes here
function onStoreChange(fn){ storeListeners.add(fn); return () => storeListeners.delete(fn); }
function emit(set, ...args){ set.forEach(fn => { try { fn(...args); } catch(e){ console.error('Store listener failed', e); } }); }
const isMe = by => !by || by === meName();

function commitIncident(i, by, change){
  i.updated = now();
  if (isMe(by)) i.userTouched = true;
  saveWorld();
  emit(incListeners, i, change);
  emit(storeListeners, Object.assign({incident:i.id}, change));
}
const timelineEntry = (i, text, c, by) => i.timeline.push({t:now(), text, c:c || 'var(--accent)', by:by || meName()});

/* ---------- API mode: commands to the server (ADR-0003) */
// Replace the local copy with the server's (same object, so open views keep their reference)
function applyServerIncident(detail){
  const fresh = incidentFromServer(detail); if (!fresh) return null;
  let i = incidents.find(x => x.id === fresh.id);
  if (i){
    const keep = {alerts:i.alerts, liveChain:i.liveChain}; // display-only fields the server does not have
    Object.keys(i).forEach(k => { delete i[k]; });
    Object.assign(i, fresh, keep);
  } else { i = Object.assign(fresh, {alerts:[]}); incidents.unshift(i); }
  emit(incListeners, i, {kind:'server'});
  emit(storeListeners, {kind:'server', incident:i.id});
  return i;
}
const apiFetch = (url, init) => fetch(url, Object.assign({credentials:'same-origin', headers:{accept:'application/json', 'content-type':'application/json'}}, init));
// Shows why a change was not saved; returns false
async function apiTrouble(r){
  if (r.status === 401){ location.replace('/auth/login?returnTo=' + encodeURIComponent('/' + location.hash)); return false; }
  let msg = `The server answered ${r.status}.`;
  try { const b = await r.json(); if (b && b.error && typeof b.error.message === 'string') msg = b.error.message; } catch(e){}
  toast('Change not saved', msg, 'var(--crit)');
  return false;
}
// Sends one command for incident i. Resolves true when the server stored it.
async function apiCommand(i, command){
  let r;
  try { r = await apiFetch(`/api/v1/incidents/${encodeURIComponent(i.id)}/commands`, {method:'POST', body:JSON.stringify({expectedVersion:i.version || 1, command})}); }
  catch(e){ toast('Change not saved', 'The Watchfloor API could not be reached.', 'var(--crit)'); return false; }
  if (r.ok){ applyServerIncident(await r.json()); return true; }
  if (r.status === 409){
    const b = await r.json().catch(() => null);
    if (b && b.current) applyServerIncident(b.current);
    toast('Someone else changed this incident first', 'Your change was not saved. The page now shows their change; do it again if it is still needed.', 'var(--high)');
    return false;
  }
  return apiTrouble(r);
}
// Fetches one incident (after a live update) and shows the server's copy
async function refetchIncident(id){
  try { const r = await apiFetch(`/api/v1/incidents/${encodeURIComponent(id)}`); if (r.ok) applyServerIncident(await r.json()); } catch(e){}
}
// Live updates: the server says which incident changed and its version; anything newer is fetched
function startLiveUpdates(){
  if (!API_MODE || BOOT.error || typeof EventSource === 'undefined') return null;
  const es = new EventSource('/api/v1/events');
  es.onmessage = ev => {
    let e; try { e = JSON.parse(ev.data); } catch(err){ return; }
    if (e && e.type === 'run.changed' && typeof e.id === 'string' && /^RUN-\d{1,8}$/.test(e.id)) { reloadServerRuns(); return; }
    if (e && e.type === 'settings.changed'){ reloadTeamSettings(); return; }
    if (e && e.type === 'people.changed'){ reloadServerPeople(); return; }
    if (e && e.type === 'handover.signed' && Number.isInteger(e.id)){ if (!handovers.some(h => h.id === e.id)) reloadServerHandovers(); return; }
    if (e && e.type === 'alert.changed' && Number.isInteger(e.id) && typeof e.incident === 'string' && /^INC-\d{1,8}$/.test(e.incident)){
      const al = alerts.find(x => x.id === e.id); if (al) markAlertPromoted(al, e.incident);
      return;
    }
    if (!e || e.type !== 'incident.changed' || typeof e.id !== 'string' || !/^INC-\d{1,8}$/.test(e.id)) return;
    const i = incidents.find(x => x.id === e.id);
    if (i && (i.version || 0) >= e.version) return; // our own change, already applied
    refetchIncident(e.id);
  };
  return es;
}
// Not every change has a command yet; say so instead of changing only this page
const notInApiMode = what => { toast(`${what} is not available with the API yet`, 'It arrives in a later phase of the move to the server.', 'var(--accent)'); return null; };

/* ---------- Adding incidents */
// A new incident goes to the top of the list. Creating one does not make it the creator's work.
function addIncident(inc){
  if (API_MODE) return notInApiMode('Creating incidents from here');
  if (incidents.some(x => x.id === inc.id)) return inc;
  incidents.unshift(inc);
  saveWorld();
  emit(incListeners, inc, {kind:'created'});
  emit(storeListeners, {kind:'created', incident:inc.id});
  return inc;
}
// The "New incident" form. Resolves to the new incident, or null.
async function createIncident({tpl, severity, host, ip, assignee}){
  if (!API_MODE){
    const inc = addIncident(makeIncident(tpl, severity, 'new', null, now(), host, ip));
    if (assignee) assign(inc, assignee, meName());
    return inc;
  }
  let r;
  try { r = await apiFetch('/api/v1/incidents', {method:'POST', body:JSON.stringify({incidentType:TPL[tpl].title, severity, host, ip:ip || '',
    assignee:assignee && analystById[assignee] ? analystById[assignee].name : null})}); }
  catch(e){ toast('Incident not created', 'The Watchfloor API could not be reached.', 'var(--crit)'); return null; }
  if (!r.ok){ await apiTrouble(r); return null; }
  return applyServerIncident(await r.json());
}
// Promotes an alert to a new incident on the server (ADR-0005). Resolves to the new incident, or null.
async function promoteAlertOnServer(al){
  let r;
  try { r = await apiFetch(`/api/v1/alerts/${encodeURIComponent(al.id)}/promote`, {method:'POST', body:'{}'}); }
  catch(e){ toast('Alert not promoted', 'The Watchfloor API could not be reached.', 'var(--crit)'); return null; }
  if (!r.ok){ await apiTrouble(r); return null; }
  const inc = applyServerIncident(await r.json());
  if (inc) markAlertPromoted(al, inc.id);
  return inc;
}

/* ---------- Activity */
// Free-form timeline entries are written by the server in API mode, as part of each command
function logActivity(i, text, c, by){ if (API_MODE) return; timelineEntry(i, text, c, by); commitIncident(i, by, {kind:'activity', text}); }

/* ---------- Ownership, status and help */
function assign(i, who, by){
  if (i.assignee === who) return;
  if (API_MODE) return apiCommand(i, {type:'assign', assignee:who && analystById[who] ? analystById[who].name : null});
  i.assignee = who;
  if (who){
    if (!i.ackAt) i.ackAt = now();
    if (i.status === 'new') i.status = 'triage';
    timelineEntry(i, `Assigned to ${analystById[who].name}`, 'var(--accent)', by);
    if (prefs.notifyAssign) notify(`${i.id} assigned`, `${analystById[who].name} picked up "${i.title}"`, 'var(--accent)', i.id);
  } else timelineEntry(i, 'Unassigned', 'var(--faint)', by);
  commitIncident(i, by, {kind:'assign', who});
}
function setStatus(i, s, by){
  if (i.status === s) return;
  if (API_MODE){
    if (!['new', 'triage', 'in_progress', 'contained'].includes(s)) { toast('Close it from the incident page', 'Closing needs a reason and lessons learned.', 'var(--accent)'); return; }
    return apiCommand(i, {type:'setStatus', status:s});
  }
  i.status = s;
  if ((s === 'contained' || !isOpen(i)) && !i.respondAt) i.respondAt = now();
  if (!isOpen(i)){
    i.resolvedAt = now(); i.help = false;
    // Every closed incident keeps a reason. Closing through the workspace supplies one; automated closes get a default.
    if (!i.closure) i.closure = {reason:s === 'false_positive' ? 'fp_tuning' : 'tp_contained', lessons:'', by:by || meName(), t:now()};
  } else { i.resolvedAt = null; i.closure = null; }
  timelineEntry(i, `Status changed to ${STATUS[s]}`, STATUS_COLOR[s], by);
  commitIncident(i, by, {kind:'status', status:s});
  if (!isOpen(i) && prefs.notifyResolve) notify(`${i.id} closed`, i.title, 'var(--st-available)', i.id);
}
// The timeline names the owner (they asked for help); `by` says who pressed it, for "this person's work"
function setHelp(i, on, by){
  if (!!i.help === !!on) return;
  if (API_MODE) return apiCommand(i, {type:'setHelp', on:!!on});
  i.help = !!on;
  timelineEntry(i, on ? 'Help requested' : 'Help request cleared', 'var(--st-help)', i.assignee ? analystById[i.assignee].name : meName());
  commitIncident(i, by, {kind:'help', on:!!on});
  if (on){
    const a = i.assignee && analystById[i.assignee];
    if (prefs.notifyHelp) notify(`${a ? a.name : 'An analyst'} needs help`, `${i.id} · ${i.title}`, 'var(--st-help)', i.id);
    chatNotify('help', `${a ? a.name : 'An analyst'} needs help`, `${i.id} · ${i.title}${a ? ' · desk ' + a.desk : ''}`, i.id);
  }
}
function escalate(i, ownerId){
  if (i.escalation === (ownerId || null)) return;
  if (API_MODE) return apiCommand(i, {type:'escalate', owner:ownerId && analystById[ownerId] ? analystById[ownerId].name : null});
  i.escalation = ownerId || null;
  if (ownerId){
    i.escalatedAt = now(); i.escalatedBy = me().analyst || i.assignee || null;
    const o = analystById[ownerId];
    logActivity(i, `Escalated to ${o.name} (${o.role})`, 'var(--st-help)');
    notify(`${i.id} escalated to ${o.name}`, i.title, 'var(--st-help)', i.id);
    chatNotify('help', `${i.id} escalated to ${o.name}`, `${i.title} · ${PRIORITY_LABEL[i.priority]}`, i.id);
  } else logActivity(i, 'Escalation removed', 'var(--faint)');
}
function closeIncident(i, reason, lessons){
  if (API_MODE) return apiCommand(i, {type:'close', reason, lessons});
  i.closure = {reason, lessons, by:meName(), t:now()};
  setStatus(i, reason === 'fp_tuning' || reason === 'benign' ? 'false_positive' : 'resolved', meName());
  logActivity(i, `Closed: ${CLOSE_REASONS[reason]}`, 'var(--st-available)');
}
function reopenIncident(i){
  if (API_MODE) return apiCommand(i, {type:'reopen'});
  setStatus(i, 'triage', meName()); logActivity(i, 'Reopened', 'var(--high)');
}

/* ---------- Case work */
function addNote(i, text, by){
  const v = cleanText(text, 2000, true); if (!v) return null;
  if (API_MODE) return apiCommand(i, {type:'addNote', text:v});
  const n = {t:now(), text:v, by:by || meName()};
  i.notes.push(n);
  commitIncident(i, by, {kind:'note'});
  return n;
}
function setPlaybookStep(i, step, done){
  const list = i.done || [], has = list.includes(step.id);
  if (!!done === has) return;
  if (API_MODE) return apiCommand(i, {type:'setPlaybookStep', step:step.id, stepText:cleanText(step.text, 160), done:!!done});
  i.done = done ? list.concat([step.id]) : list.filter(x => x !== step.id);
  logActivity(i, `Playbook step ${done ? 'done' : 'reopened'}: ${step.text}`, done ? 'var(--st-available)' : 'var(--faint)');
}
function addAction(i, kind, text){
  const v = cleanText(text, 160); if (!v) return null;
  if (API_MODE) return apiCommand(i, {type:'addAction', kind, text:v});
  const x = {id:i.id + '-a' + Date.now(), kind, text:v, state:'planned', by:meName(), t:now()};
  i.actions.push(x);
  logActivity(i, `${kind} action added: ${v}`);
  return x;
}
// `log` false: the caller writes its own timeline entry (automation does)
function setActionState(i, x, state, by, log = true){
  if (API_MODE) return x.state === state ? undefined : apiCommand(i, {type:'setActionState', action:x.id, state});
  x.state = state; x.by = by || meName(); x.t = now();
  if (state === 'done' && x.kind === 'Containment' && !i.respondAt) i.respondAt = now();
  if (log) logActivity(i, `${x.kind} action "${x.text}" marked ${ACTION_STATE[state].toLowerCase()}`, state === 'done' ? 'var(--st-available)' : 'var(--accent)', by);
  else commitIncident(i, by, {kind:'action', id:x.id, state});
}
function addIoc(i, type, value){
  const v = cleanText(value, 300); if (!v) return null;
  if (API_MODE) return apiCommand(i, {type:'addIndicator', indicatorType:cleanText(type, 40), value:v});
  const o = {type, value:v, verdict:'Suspicious', note:`Added by ${meName()}`, firstSeen:now()};
  i.iocs.push(o);
  logActivity(i, `Indicator added: ${type} ${v}`);
  return o;
}
// rec comes from makeEvidence(), which validates it
function addEvidence(i, rec){
  if (API_MODE) return apiCommand(i, {type:'addEvidence', name:rec.name, kind:rec.kind, description:rec.desc || '', source:rec.source || '',
    collectedAt:rec.collectedAt ? new Date(rec.collectedAt).toISOString() : null, hash:rec.hash || null,
    entity:rec.entity ? {type:rec.entity.type, key:rec.entity.key, label:rec.entity.label} : null});
  i.evidence.push(rec); logActivity(i, `Evidence recorded: ${rec.name}`); return rec;
}
// A reviewed link to another incident replaces any earlier review of the same pair
function recordLink(i, rec, text, c){
  i.links = (i.links || []).filter(l => l.inc !== rec.inc).concat([rec]);
  logActivity(i, text, c);
}
// Reviews whether incidents A and B are related, on both of them
function reviewIncidentLink(A, B, status, reason){
  if (API_MODE) return apiCommand(A, {type:'reviewLink', other:B.id, status, reason:reason || ''});
  const rec = other => ({inc:other, status, reason:reason || 'Not related', by:meName(), t:now()});
  const text = status === 'confirmed' ? `Linked to ${B.id} as related: ${reason}` : `Suggested link to ${B.id} dismissed${reason ? ': ' + reason : ''}`;
  const c = status === 'confirmed' ? 'var(--accent)' : 'var(--faint)';
  recordLink(A, rec(B.id), text, c);
  recordLink(B, rec(A.id), text.replace(B.id, A.id), c);
}

/* ---------- Alerts: the list and the link to the incident an alert became */
const ALERT_CAP = 500; // the newest alerts kept in memory; the snapshot keeps fewer
function ingestAlerts(batch){
  if (!batch.length) return;
  alerts.unshift(...batch);
  alerts.sort((a, b) => b.t - a.t);
  if (alerts.length > ALERT_CAP) alerts.length = ALERT_CAP;
  saveWorld();
  emit(storeListeners, {kind:'alerts', added:batch.length});
}
function markAlertPromoted(al, incId){ if (al.promoted === incId) return; al.promoted = incId; saveWorld(); emit(storeListeners, {kind:'promoted', alert:al.id, incident:incId}); }

/* ---------- Changes made by the simulated correlation engine (off in API mode) */
function appendChain(i, items, by){
  if (!items.length) return;
  i.chain = i.chain.concat(items).sort((p, q) => p.t - q.t);
  i.alertCount = i.chain.reduce((s, c) => s + c.n, 0);
  commitIncident(i, by, {kind:'chain', added:items.length});
}
function setSeverity(i, sev, why, by){
  if (i.severity === sev) return;
  const rank = s => ['critical', 'high', 'medium', 'low'].indexOf(s), up = rank(sev) < rank(i.severity);
  i.severity = sev; i.priority = priorityOf(sev, i.host);
  timelineEntry(i, `Severity ${up ? 'raised' : 'lowered'} to ${SEV_LABEL[sev]}: ${why}`, up ? 'var(--crit)' : 'var(--accent)', by);
  commitIncident(i, by, {kind:'severity', severity:sev});
}
