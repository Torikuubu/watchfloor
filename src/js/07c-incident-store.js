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
   Permission checks stay in the callers for now; in phase 2 the same actions
   become API calls and the server checks permissions.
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

/* ---------- Adding incidents */
// A new incident goes to the top of the list. Creating one does not make it the creator's work.
function addIncident(inc){
  if (incidents.some(x => x.id === inc.id)) return inc;
  incidents.unshift(inc);
  saveWorld();
  emit(incListeners, inc, {kind:'created'});
  emit(storeListeners, {kind:'created', incident:inc.id});
  return inc;
}

/* ---------- Activity */
function logActivity(i, text, c, by){ timelineEntry(i, text, c, by); commitIncident(i, by, {kind:'activity', text}); }

/* ---------- Ownership, status and help */
function assign(i, who, by){
  if (i.assignee === who) return;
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
  i.closure = {reason, lessons, by:meName(), t:now()};
  setStatus(i, reason === 'fp_tuning' || reason === 'benign' ? 'false_positive' : 'resolved', meName());
  logActivity(i, `Closed: ${CLOSE_REASONS[reason]}`, 'var(--st-available)');
}
function reopenIncident(i){ setStatus(i, 'triage', meName()); logActivity(i, 'Reopened', 'var(--high)'); }

/* ---------- Case work */
function addNote(i, text, by){
  const v = cleanText(text, 2000, true); if (!v) return null;
  const n = {t:now(), text:v, by:by || meName()};
  i.notes.push(n);
  commitIncident(i, by, {kind:'note'});
  return n;
}
function setPlaybookStep(i, step, done){
  const list = i.done || [], has = list.includes(step.id);
  if (!!done === has) return;
  i.done = done ? list.concat([step.id]) : list.filter(x => x !== step.id);
  logActivity(i, `Playbook step ${done ? 'done' : 'reopened'}: ${step.text}`, done ? 'var(--st-available)' : 'var(--faint)');
}
function addAction(i, kind, text){
  const v = cleanText(text, 160); if (!v) return null;
  const x = {id:i.id + '-a' + Date.now(), kind, text:v, state:'planned', by:meName(), t:now()};
  i.actions.push(x);
  logActivity(i, `${kind} action added: ${v}`);
  return x;
}
// `log` false: the caller writes its own timeline entry (automation does)
function setActionState(i, x, state, by, log = true){
  x.state = state; x.by = by || meName(); x.t = now();
  if (state === 'done' && x.kind === 'Containment' && !i.respondAt) i.respondAt = now();
  if (log) logActivity(i, `${x.kind} action "${x.text}" marked ${ACTION_STATE[state].toLowerCase()}`, state === 'done' ? 'var(--st-available)' : 'var(--accent)', by);
  else commitIncident(i, by, {kind:'action', id:x.id, state});
}
function addIoc(i, type, value){
  const v = cleanText(value, 300); if (!v) return null;
  const o = {type, value:v, verdict:'Suspicious', note:`Added by ${meName()}`, firstSeen:now()};
  i.iocs.push(o);
  logActivity(i, `Indicator added: ${type} ${v}`);
  return o;
}
// rec comes from makeEvidence(), which validates it
function addEvidence(i, rec){ i.evidence.push(rec); logActivity(i, `Evidence recorded: ${rec.name}`); return rec; }
// A reviewed link to another incident replaces any earlier review of the same pair
function recordLink(i, rec, text, c){
  i.links = (i.links || []).filter(l => l.inc !== rec.inc).concat([rec]);
  logActivity(i, text, c);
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

/* ---------- Changes made by the simulated correlation engine */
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
