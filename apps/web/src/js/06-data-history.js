
/* =========================================================
   Simulated history: 14 days of incident records
   ---------------------------------------------------------
   HIST_INC holds one record per past incident: owner, shift, times to
   acknowledge, respond (contain) and resolve, complexity, escalation and
   whether it was carried across a shift change. Everything is closed
   before the live sample begins, so nothing is counted twice.
   HIST (hourly totals used by the Overview) is derived from HIST_INC,
   so the Overview and Analytics always agree.
   Bucket i covers the hour that ends (HIST_N - 1 - i) hours before page load.
   The last 24 alert buckets come from `hourly` (the live sample).
   Uses its own seed so the rest of the sample data stays unchanged.
   ========================================================= */
const HIST_N = 14 * 24;
const HIST_SEVS = ['critical','high','medium','low'];
// Hours covered by the live sample incidents. History ends where they begin.
const LIVE_H = Math.max(1, Math.ceil(Math.max(...incidents.map(i => T0 - i.created)) / HR));
const LIVE_START = T0 - LIVE_H * HR;
const SEV_W = {critical:4, high:3, medium:2, low:1};
const CPLX = ['Low', 'Medium', 'High'], CPLX_F = [1, 1.5, 2];
// Some people consistently take more work (realistic imbalance for the workload views)
const OWNER_BIAS = {a4:1.6, a8:1.25, a12:.8, xa5:1.35, xc3:1.4, xc6:.85};
const HIST_INC = [], HIST_HANDOVERS = [];
/* API mode (ADR-0010): the history is the server's. Past incidents arrive with the others (the sample
   loader puts 14 days of closed ones in the database), so nothing is generated here; the alert
   volume per hour is what the server has stored, and the shift handovers are the signed ones. */
const histFromServer = ws => {
  const counts = (ws && Array.isArray(ws.alertHours) ? ws.alertHours : []).filter(n => Number.isInteger(n) && n >= 0).slice(-HIST_N);
  const pad = Array(HIST_N - counts.length).fill(0).concat(counts);
  // The last 24 hours of the Overview's alert line, and the high-level share from the alerts on the page
  hourly.length = 0; hourly.push(...pad.slice(-24));
  hourlyHigh.length = 0; hourlyHigh.push(...Array(24).fill(0));
  alerts.forEach(a => { const h = Math.floor((T0 - a.t) / HR); if (h >= 0 && h < 24 && a.level >= 10) hourlyHigh[23 - h]++; });
  return pad.map((n, i) => ({t:T0 - (HIST_N - 1 - i) * HR, alerts:n, opens:[], closes:[]}));
};
const HIST = API_MODE && !BOOT.error ? histFromServer(BOOT.workspace) : (() => {
  let s = 99173;
  const r = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  const poisson = lam => { const L = Math.exp(-lam); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; };
  const pickSev = () => { const x = r(); return x < .07 ? 'critical' : x < .28 ? 'high' : x < .72 ? 'medium' : 'low'; };
  const pickW = l => { const tot = l.reduce((a, x) => a + x[1], 0); let v = r() * tot; for (const x of l){ v -= x[1]; if (v <= 0) return x[0]; } return l[l.length - 1][0]; };
  const tactics = TPL.slice(0, -1).map(t => t.tactic); // the agent template is not an attack category
  const WANT = {critical:{L3:3, L2:1, Lead:.5}, high:{L3:1.5, L2:2}, medium:{L2:2, L1:1.2, Hunt:.3}, low:{L1:2.5, L2:.6, DE:.3}};
  const CX_P = {critical:[.15, .45, .4], high:[.25, .5, .25], medium:[.5, .4, .1], low:[.75, .22, .03]};
  const ESC_P = {critical:.45, high:.25, medium:.08, low:.02};
  const owner = (shift, sev) => {
    const w = WANT[sev], crew = crewOf(shift);
    let l = crew.filter(p => w[p.tier]).map(p => [p, w[p.tier] * (OWNER_BIAS[p.id] || 1)]);
    if (!l.length) l = crew.filter(p => p.tier !== 'Lead').map(p => [p, 1]);
    return pickW(l);
  };
  const boundaries = (a, b) => { let n = 0, x = shiftStartOf(a) + 8 * HR; while (x <= b){ n++; x += 8 * HR; } return n; };
  const out = [];
  let seq = 1;
  for (let i = 0; i < HIST_N; i++){
    const t = T0 - (HIST_N - 1 - i) * HR;
    const d = new Date(t), hr = d.getHours(), dow = d.getDay();
    const recent = i >= HIST_N - 7 * 24;              // the latest week runs a little busier and a little faster
    const weekday = dow === 0 || dow === 6 ? 0.7 : 1;
    const wave = Math.sin((hr - 8) / 24 * Math.PI * 2);
    const alerts = Math.max(20, Math.round((240 + 150 * wave + r() * 60) * weekday * (recent ? 1.09 : 1)));
    const lam = (1.2 * (0.55 + 0.45 * wave) * weekday + 0.45) * (recent ? 1.1 : 1);   // about 1.2 incidents per hour, close to the live sample's rate
    out.push({t, alerts, opens:[], closes:[]});
    for (let k = poisson(lam); k > 0; k--){
      const created = t - HR + r() * HR, sev = pickSev(), cat = tactics[Math.floor(r() * tactics.length)];
      const cx = pickW(CX_P[sev].map((p, j) => [j, p]));
      const shift = shiftOf(created), own = owner(shift, sev);
      const ackAt = created + DEFAULT_PREFS.ack[sev] * (0.15 + r() * 1.05) * (recent ? .9 : 1) * MIN;
      const resMin = DEFAULT_PREFS.sla[sev] * (0.3 + r() * 0.95) * (recent ? .92 : 1) * [0.75, 1, 1.35][cx];
      let resolvedAt = created + resMin * MIN;
      const respondAt = ackAt + Math.max(2 * MIN, (resolvedAt - ackAt) * (0.2 + r() * 0.35));
      const escRoll = r(), escPos = r(), fp = r() < (sev === 'low' || sev === 'medium' ? .12 : .04), jitter = r();
      if (created >= LIVE_START) continue;                         // the live sample covers these hours
      if (resolvedAt >= LIVE_START){                               // keep history closed before the live sample starts
        resolvedAt = LIVE_START - (5 + jitter * 40) * MIN;
        if (resolvedAt <= respondAt + 5 * MIN) continue;
      }
      let esc = null;
      if (escRoll < ESC_P[sev] + (cx === 2 ? .12 : 0) + (own.tier === 'L1' ? .1 : 0)){
        const et = ackAt + (respondAt - ackAt) * escPos, es = shiftOf(et);
        const to = crewOf(es).filter(p => (p.tier === 'L3' || p.tier === 'Lead') && p.id !== own.id);
        if (to.length) esc = {t:et, from:own.id, to:to[Math.floor(escPos * to.length)].id, shift:es};
      }
      const carried = boundaries(created, resolvedAt);
      const rec = {id:'H-' + String(seq++).padStart(4, '0'), sev, cat, created, ackAt, respondAt, resolvedAt, status:fp ? 'false_positive' : 'resolved',
        owner:own.id, shift, cx, esc, carried, closedBy:carried ? (crewOf(shiftOf(resolvedAt)).find(p => p.tier === own.tier) || own).id : own.id};
      HIST_INC.push(rec);
    }
  }
  // Hourly totals for the Overview, from the records
  const bi = t => Math.max(0, Math.min(HIST_N - 1, HIST_N - 1 - Math.floor((T0 - t) / HR)));
  HIST_INC.forEach(x => {
    out[bi(x.created)].opens.push({sev:x.sev, cat:x.cat});
    out[bi(x.resolvedAt)].closes.push({sev:x.sev, ack:(x.ackAt - x.created) / MIN, res:(x.resolvedAt - x.created) / MIN});
  });
  // A handover record for every past shift change; the carried count comes from the records open at that moment
  for (let b = shiftStartOf(T0 - 14 * 24 * HR) + 8 * HR; b < LIVE_START - HR; b += 8 * HR){
    const from = shiftOf(b - MIN), to = shiftOf(b + MIN);
    const carried = HIST_INC.filter(x => x.created < b && x.resolvedAt >= b);
    const signed = r() < .9, late = signed ? Math.round(r() * r() * 50) : null;
    HIST_HANDOVERS.push({t:b, from, to, by:(crewLead(from) || {}).name, signed, lateMin:late,
      carried:carried.length, carriedIds:carried.map(x => x.id), pendingTasks:Math.round(carried.length * (1 + r() * 1.4)),
      notesPct:signed ? Math.round(55 + r() * 45) : 0});
  }
  return out;
})();
