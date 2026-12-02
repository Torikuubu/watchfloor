/* =========================================================
   Alerts
   ========================================================= */
const alertFilter = {q:'', min:0, agent:'any', tactic:'all', time:'all'};
function renderAlerts(){
  const root = $('#view-alerts');
  if (!root.dataset.built){
    root.dataset.built = '1';
    root.innerHTML = `
      <div class="toolbar">
        <label class="search" style="margin:0;max-width:320px;flex:1 1 220px;display:flex" for="alSearch"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="alSearch" placeholder="Filter by rule, description, agent or IP"></label>
        <div class="seg" id="alMin">${[[0,'All levels'],[5,'5+'],[7,'7+'],[10,'10+'],[12,'12+']].map(([v,l]) => `<button data-v="${v}">${l}</button>`).join('')}</div>
        <select class="select" id="alAgent" aria-label="Agent filter"><option value="any">All agents</option>${HOSTS.map(h => `<option>${h}</option>`).join('')}</select>
        <select class="select" id="alTactic" aria-label="MITRE tactic filter"><option value="all">All tactics</option>${[...new Set(NOISE.map(n => n[3]).filter(Boolean))].sort().map(t => `<option>${esc(t)}</option>`).join('')}<option value="none">No tactic</option></select>
        <select class="select" id="alTime" aria-label="Time range"><option value="all">Any time</option><option value="15">Last 15 minutes</option><option value="60">Last hour</option><option value="180">Last 3 hours</option></select>
        <span class="muted" id="alLive" style="margin-left:auto;font-size:12.5px;display:flex;gap:8px;align-items:center"></span>
      </div>
      <details class="ov-sub" id="noisyRules">
        <summary>Noisiest rules <span class="muted">sample counts, last 24 hours · candidates for tuning</span><span class="chev" aria-hidden="true">${ICON.down}</span></summary>
        <div class="card" style="margin-top:8px"><div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>Rule ID</th><th>Description</th><th>Level</th><th style="text-align:right">Alerts</th><th>Share</th><th>Tuning idea</th></tr></thead>
          <tbody>${(() => { const total = hourly.reduce((a, b) => a + b, 0); return NOISY_RULES.map(r => {
            const share = r[3] / total * 100;
            return `<tr class="linkrow" data-noisy="${r[0]}" data-tip="Filter the stream to rule ${r[0]}"><td class="mono">${r[0]}</td><td>${esc(r[1])}</td><td><span class="lvl" style="--c:${lvlColor(r[2])}">${r[2]}</span></td><td class="mono" style="text-align:right">${r[3].toLocaleString()}</td><td style="min-width:120px"><div class="hbar" style="grid-template-columns:1fr 44px;padding:0"><span class="track"><i style="width:${Math.min(100, share * 2)}%"></i></span><span class="n">${share.toFixed(1)}%</span></div></td><td class="muted">${r[4] || '—'}</td></tr>`; }).join(''); })()}</tbody>
        </table></div></div>
      </details>
      <div class="fmeta" id="alMeta"></div>
      <div class="card"><div class="tbl-wrap" id="alTable" style="max-height:calc(100vh - 220px)"></div></div>`;
    $('#noisyRules').addEventListener('click', e => { const r = e.target.closest('[data-noisy]'); if (!r) return; alertFilter.q = r.dataset.noisy; $('#alSearch').value = alertFilter.q; alRows(); $('#alTable').scrollIntoView({block:'nearest', behavior:'smooth'}); });
    $('#alSearch').addEventListener('input', e => { alertFilter.q = e.target.value.trim().toLowerCase(); alRows(); });
    $('#alMin').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; alertFilter.min = +b.dataset.v; alRows(); });
    $('#alAgent').addEventListener('change', e => { alertFilter.agent = e.target.value; alRows(); });
    $('#alTactic').addEventListener('change', e => { alertFilter.tactic = e.target.value; alRows(); });
    $('#alTime').addEventListener('change', e => { alertFilter.time = e.target.value; alRows(); });
    $('#alTable').addEventListener('click', e => {
      const b = e.target.closest('[data-promote]'); if (!b) return;
      const al = alerts.find(x => x.id === +b.dataset.promote); if (!al || al.promoted || !can('incidents.create')) return;
      promoteAlert(al);
    });
  }
  $('#alSearch').value = alertFilter.q;
  $('#alAgent').value = alertFilter.agent;
  $('#alTactic').value = alertFilter.tactic;
  $('#alTime').value = alertFilter.time;
  alRows();
}
function alRows(){
  $$('#alMin button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.v === alertFilter.min));
  $('#alLive').innerHTML = prefs.live ? `<i class="dot sim"></i>Simulated stream · new sample alerts every ~${prefs.liveInterval}s` : `<i class="dot" style="background:var(--faint)"></i>Simulation paused`;
  const f = alertFilter;
  const matched = alerts.filter(a => a.level >= f.min && (f.agent === 'any' || a.agent === f.agent) &&
    (f.tactic === 'all' || (f.tactic === 'none' ? !a.tactic : a.tactic === f.tactic)) &&
    (f.time === 'all' || now() - a.t <= +f.time * MIN) &&
    (!f.q || (/^#\d+$/.test(f.q) ? '#' + a.id === f.q : [a.rule, a.desc, a.agent, a.ip, a.promoted || ''].join(' ').toLowerCase().includes(f.q))));
  const rows = matched.slice(0, 200);
  const active = f.q || f.min || f.agent !== 'any' || f.tactic !== 'all' || f.time !== 'all';
  $('#alMeta').innerHTML = fmeta(matched.length, alerts.length, 'alerts', active, 'al') + (matched.length > 200 ? ' · newest 200 listed' : '');
  $('#alTable').innerHTML = `<table class="tbl">
    <thead><tr><th>Time</th><th>Level</th><th>Rule</th><th>Description</th><th>Agent</th><th>Source IP</th><th>Tactic</th><th></th></tr></thead>
    <tbody>${rows.map(a => `<tr>
      <td class="mono" style="white-space:nowrap">${fmtClockS(a.t)}</td>
      <td><span class="lvl" style="--c:${lvlColor(a.level)}">${a.level}</span></td>
      <td class="mono">${a.rule}</td>
      <td>${esc(a.desc)}</td>
      <td class="mono">${esc(a.agent)}</td>
      <td class="mono">${esc(a.ip)}</td>
      <td class="muted">${esc(a.tactic) || '—'}</td>
      <td style="text-align:right">${a.promoted ? `<button class="link-btn" data-inc="${a.promoted}">${a.promoted}</button>` : a.level >= 7 ? `<button class="btn sm" data-promote="${a.id}" ${can('incidents.create') ? '' : 'disabled title="Your role cannot create incidents"'}>Promote</button>` : ''}</td>
    </tr>`).join('') || `<tr><td colspan="8"><div class="empty">No alerts match these filters.</div></td></tr>`}</tbody></table>`;
}
async function promoteAlert(al){
  // In API mode the server makes the incident and marks the alert (ADR-0005)
  if (API_MODE){ const made = await promoteAlertOnServer(al); if (made) announcePromotion(made); return made; }
  const tIdx = Math.max(0, TPL.findIndex(t => t.rule === al.rule));
  const sev = al.level >= 12 ? 'high' : al.level >= 10 ? 'medium' : 'low';
  const inc = makeIncident(tIdx, sev, 'new', null, now(), al.agent, al.ip);
  inc.title = al.desc.charAt(0).toUpperCase() + al.desc.slice(1); inc.rule = al.rule; inc.level = al.level;
  inc.timeline[0].text = `Promoted from alert ${al.id} (rule ${al.rule}, level ${al.level})`;
  addIncident(inc); markAlertPromoted(al, inc.id);
  announcePromotion(inc);
  return inc;
}
function announcePromotion(inc){
  toast(`${inc.id} created`, 'Promoted from the alert stream', sevColor(inc.severity), inc.id);
  chatNotify(inc.severity === 'high' ? 'high' : null, `New high incident: ${inc.title}`, `${inc.id} on ${inc.host} · promoted by ${meName()}`, inc.id);
}

