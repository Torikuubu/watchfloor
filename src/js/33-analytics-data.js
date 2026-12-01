/* =========================================================
   Analytics engine
   Every number in Analytics comes from one list of incident records:
   the 14-day sample history (HIST_INC) plus the live sample incidents,
   normalised to the same shape. Metrics are event-based: a resolution
   counts in the period it happened in, an acknowledgement in the period
   it happened in, and so on. See docs/analytics.md for definitions.
   ========================================================= */
const AN_RANGES = {shift:'This shift', '24h':'Last 24 hours', '7d':'Last 7 days', '14d':'Last 14 days'};
const AN_DEFAULT = {range:'7d', analyst:'all', team:'all', shift:'all', sev:'all', status:'all'};
const anFilter = Object.assign({}, AN_DEFAULT);
const AN_STATUS = {all:'Any status', open:'Open now', closed:'Closed'};
const HIST_FROM = T0 - HIST_N * HR;

// Complexity of a live incident from what was recorded on it (0 low, 1 medium, 2 high)
function liveComplexity(i){
  let s = 0;
  s += i.alertCount >= 20 ? 2 : i.alertCount >= 6 ? 1 : 0;
  s += (i.chain || []).length >= 4 ? 1 : 0;
  s += ((i.users || []).length + (i.systems || []).length) >= 3 ? 1 : 0;
  s += (i.iocs || []).length >= 4 ? 1 : 0;
  s += (i.actions || []).length >= 4 ? 1 : 0;
  return s >= 4 ? 2 : s >= 2 ? 1 : 0;
}
const shiftChanges = (a, b) => { let n = 0, x = shiftStartOf(a) + 8 * HR; while (x <= b){ n++; x += 8 * HR; } return n; };
const loadPts = r => SEV_W[r.sev] * CPLX_F[r.cx];

function anRecords(){
  const hist = HIST_INC.map(x => ({id:x.id, live:false, title:`${x.cat} incident (sample history)`, sev:x.sev, cat:x.cat, status:x.status,
    created:x.created, ackAt:x.ackAt, respondAt:x.respondAt, resolvedAt:x.resolvedAt, owner:x.owner, closedBy:x.closedBy, shift:x.shift, cx:x.cx, esc:x.esc, carried:x.carried}));
  const live = incidents.map(i => {
    const open = isOpen(i), resolvedAt = open ? null : (i.resolvedAt || (i.closure && i.closure.t) || i.updated);
    const et = i.escalatedAt || i.ackAt || i.created;
    return {id:i.id, live:true, title:i.title, sev:i.severity, cat:i.tactic, status:i.status, created:i.created, ackAt:i.ackAt || null, respondAt:i.respondAt || null, resolvedAt,
      owner:i.assignee || null, closedBy:i.assignee || null, shift:shiftOf(i.created), cx:liveComplexity(i),
      esc:i.escalation ? {t:et, from:i.escalatedBy || i.assignee || null, to:i.escalation, shift:shiftOf(et)} : null,
      carried:shiftChanges(i.created, resolvedAt || now()), overdue:open && slaBreached(i), actionsOpen:(i.actions || []).filter(x => x.state === 'planned' || x.state === 'in_progress').length, help:!!i.help};
  });
  return hist.concat(live);
}
function anWindow(range){
  const end = now();
  const len = range === 'shift' ? Math.max(HR, end - shiftStartOf(end)) : range === '24h' ? 24 * HR : range === '7d' ? 7 * 24 * HR : 14 * 24 * HR;
  const a = end - len, pa = a - len;
  return {a, b:end, len, pa, pb:a, hasPrev:pa >= HIST_FROM - HR};
}
// Filters other than the date range
function anMatch(r, f){
  if (f.sev !== 'all' && r.sev !== f.sev) return false;
  if (f.shift !== 'all' && r.shift !== f.shift) return false;
  if (f.status === 'open' && r.resolvedAt) return false;
  if (f.status === 'closed' && !r.resolvedAt) return false;
  const who = r.owner && rosterById[r.owner];
  if (f.analyst !== 'all' && r.owner !== f.analyst && r.closedBy !== f.analyst && !(r.esc && r.esc.to === f.analyst)) return false;
  if (f.team !== 'all' && (!who || who.team !== f.team)) return false;
  return true;
}
const inWin = (t, a, b) => t != null && t >= a && t < b;
const mean = l => l.length ? l.reduce((s, x) => s + x, 0) / l.length : NaN;
const median = l => { if (!l.length) return NaN; const s = l.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// Core metrics for one window
function anStats(recs, a, b){
  const opened = recs.filter(r => inWin(r.created, a, b));
  const resolved = recs.filter(r => inWin(r.resolvedAt, a, b));
  const acked = recs.filter(r => inWin(r.ackAt, a, b));
  const responded = recs.filter(r => inWin(r.respondAt, a, b));
  const esc = recs.filter(r => r.esc && inWin(r.esc.t, a, b));
  const resMin = r => (r.resolvedAt - r.created) / MIN;
  const withinSla = resolved.filter(r => resMin(r) <= prefs.sla[r.sev]);
  const lateResolved = resolved.length - withinSla.length;
  return {opened:opened.length, resolved:resolved.length, escalations:esc.length,
    mtta:mean(acked.map(r => (r.ackAt - r.created) / MIN)), mttr:mean(responded.map(r => (r.respondAt - r.created) / MIN)), ttr:median(resolved.map(resMin)),
    sla:resolved.length ? withinSla.length / resolved.length * 100 : NaN, lateResolved, openedList:opened, resolvedList:resolved, escList:esc};
}
const backlogAt = (recs, t) => recs.filter(r => r.created <= t && (!r.resolvedAt || r.resolvedAt > t));
function anBuckets(range){
  const w = anWindow(range), step = range === 'shift' ? HR : range === '24h' ? 2 * HR : range === '7d' ? 12 * HR : 24 * HR;
  const n = Math.max(1, Math.ceil(w.len / step)), out = [];
  for (let k = 0; k < n; k++){ const a = w.b - (n - k) * step; out.push({a, b:a + step}); }
  return {w, step, buckets:out};
}
const fmtMin = m => isFinite(m) ? fmtDur(m * MIN).trim() : '—';
const pctTxt = v => isFinite(v) ? Math.round(v) + '%' : '—';
const bucketLabel = (t, step) => { const d = new Date(t); return step >= 24 * HR ? d.toLocaleDateString([], {weekday:'short', day:'numeric'}) : step >= 12 * HR ? d.toLocaleDateString([], {weekday:'short'}) + ' ' + String(d.getHours()).padStart(2, '0') + 'h' : String(d.getHours()).padStart(2, '0') + ':00'; };

/* ---------- People (needs analytics.people) */
function anPerson(p, recs, w){
  const mine = recs.filter(r => r.owner === p.id || r.closedBy === p.id || (r.esc && (r.esc.to === p.id || r.esc.from === p.id)));
  const own = mine.filter(r => r.owner === p.id);
  const assigned = own.filter(r => inWin(r.created, w.a, w.b));
  const resolved = mine.filter(r => (r.closedBy || r.owner) === p.id && inWin(r.resolvedAt, w.a, w.b));
  const openNow = own.filter(r => r.live && !r.resolvedAt);
  const sevMix = {critical:0, high:0, medium:0, low:0}; assigned.forEach(r => sevMix[r.sev]++);
  return {p, assigned:assigned.length, resolved:resolved.length, open:openNow.length,
    inProgress:openNow.filter(r => r.status === 'in_progress' || r.status === 'contained').length,
    overdue:openNow.filter(r => r.overdue).length + resolved.filter(r => (r.resolvedAt - r.created) / MIN > prefs.sla[r.sev]).length,
    mtta:median(own.filter(r => inWin(r.ackAt, w.a, w.b)).map(r => (r.ackAt - r.created) / MIN)),
    mttr:median(own.filter(r => inWin(r.respondAt, w.a, w.b)).map(r => (r.respondAt - r.created) / MIN)),
    ttr:median(resolved.map(r => (r.resolvedAt - r.created) / MIN)),
    escRaised:mine.filter(r => r.esc && r.esc.from === p.id && inWin(r.esc.t, w.a, w.b)).length,
    escHandled:mine.filter(r => r.esc && r.esc.to === p.id && inWin(r.esc.t, w.a, w.b)).length,
    cx:mean(assigned.map(r => r.cx)), sevMix, load:openNow.reduce((s, r) => s + loadPts(r), 0),
    tasks:openNow.reduce((s, r) => s + (r.actionsOpen || 0), 0) + RUNS.filter(x => x.state === 'pending' && openNow.some(r => r.id === x.inc)).length,
    records:mine};
}
// Analysts in scope for the current filters
const anPeople = f => ROSTER.filter(p => (f.analyst === 'all' || p.id === f.analyst) && (f.team === 'all' || p.team === f.team) && (f.shift === 'all' || p.shift === f.shift));

/* ---------- Shifts and handovers */
// Every shift change in [a, b): from the sample history, or from the real handover log for the live period
function anHandovers(a, b){
  const out = HIST_HANDOVERS.filter(h => inWin(h.t, a, b)).map(h => Object.assign({source:'history'}, h));
  for (let t = shiftStartOf(Math.max(a, LIVE_START - HR)) + 8 * HR; t < b; t += 8 * HR){
    if (t < LIVE_START - HR || out.some(h => Math.abs(h.t - t) < HR)) continue;
    const from = shiftOf(t - MIN), to = shiftOf(t + MIN), real = handovers.find(h => Math.abs(h.t - t) < 2 * HR);
    const carriedLive = backlogAt(anRecords().filter(r => r.live), t).length;
    const inc = real && Array.isArray(real.incidents) ? real.incidents : null;
    out.push({t, from, to, source:'log', by:real ? real.by : (crewLead(from) || {}).name, signed:!!real, lateMin:real ? Math.max(0, Math.round((real.t - t) / MIN)) : null,
      carried:inc ? inc.length : real ? (real.counts.open || carriedLive) : carriedLive, notesPct:inc && inc.length ? Math.round(inc.filter(x => x.note).length / inc.length * 100) : real ? 100 : 0,
      pendingTasks:real && real.pending ? real.pending.split('\n').filter(Boolean).length : 0});
  }
  return out.sort((x, y) => x.t - y.t);
}
function anShiftRows(recs, w){
  const hs = anHandovers(w.a, w.b);
  return SHIFT_KEYS.map(k => {
    const crew = crewOf(k), times = [];
    for (let t = shiftStartOf(w.a); t < w.b; t += 8 * HR) if (shiftOf(t + MIN) === k) times.push(t);
    const opened = recs.filter(r => r.shift === k && inWin(r.created, w.a, w.b));
    const resolved = recs.filter(r => r.resolvedAt && shiftOf(r.resolvedAt) === k && inWin(r.resolvedAt, w.a, w.b));
    const acked = recs.filter(r => r.ackAt && shiftOf(r.ackAt) === k && inWin(r.ackAt, w.a, w.b));
    const esc = recs.filter(r => r.esc && r.esc.shift === k && inWin(r.esc.t, w.a, w.b));
    const out = hs.filter(h => h.from === k), signed = out.filter(h => h.signed);
    return {k, crew:crew.length, shifts:times.length, opened:opened.length, resolved:resolved.length, perAnalyst:times.length ? opened.length / times.length / crew.length : 0,
      mtta:mean(acked.map(r => (r.ackAt - r.created) / MIN)), escalations:esc.length, escAcross:esc.filter(r => r.esc.shift !== r.shift).length,
      carriedAvg:mean(out.map(h => h.carried)), handoverPct:out.length ? signed.length / out.length * 100 : NaN, lateAvg:mean(signed.map(h => h.lateMin)), pendingAvg:mean(out.map(h => h.pendingTasks)), handovers:out.length};
  });
}
