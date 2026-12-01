/* =========================================================
   Overview
   Three sections, most urgent first:
     Right now   - the current state (ignores the time range)
     Trends      - what changed over the selected range, compared with the range before it
     Performance - response targets and analyst workload for the selected range
   Filters: time range and severity. All figures are simulated sample data.
   ========================================================= */
const OV_RANGES = {shift:'This shift', '24h':'Last 24 hours', '7d':'Last 7 days'};
const OV_SEV = {all:'All severities', ch:'Critical & high'};
const SLA_GOAL = 90; // sample goal for "% within target"
const ovState = (s => ({range:oneOf(s.range, Object.keys(OV_RANGES), '24h'), sev:oneOf(s.sev, Object.keys(OV_SEV), 'all'), measure:oneOf(s.measure, ['incidents', 'alerts'], 'incidents')}))(isObj(store.get('ovFilter', {})) ? store.get('ovFilter', {}) : {});
const ovOpen = (s => ({trends:bool(s.trends, true), perf:bool(s.perf, true), pattern:bool(s.pattern, false)}))(isObj(store.get('ovOpen', {})) ? store.get('ovOpen', {}) : {});

function ovHours(){
  if (ovState.range === '7d') return 168;
  if (ovState.range === '24h') return 24;
  return Math.max(1, Math.min(24, Math.ceil((T0 - shiftStartTime()) / HR)));
}
const ovSevOk = sev => ovState.sev === 'all' || sev === 'critical' || sev === 'high';

// Per-hour buckets combining the simulated history with the live sample incidents.
function ovBuckets(){
  const N = HIST_N;
  const B = Array.from({length:N}, (_, i) => ({opened:0, closed:0, alerts:0, cats:{}, acks:[], ress:[]}));
  const bi = t => Math.max(0, Math.min(N - 1, N - 1 - Math.floor((T0 - t) / HR)));
  HIST.forEach((h, i) => {
    const b = B[i];
    b.alerts = i >= N - 24 ? hourly[i - (N - 24)] : h.alerts;
    if (i >= N - LIVE_H) return; // the live sample covers these hours
    h.opens.forEach(o => { if (ovSevOk(o.sev)){ b.opened++; b.cats[o.cat] = (b.cats[o.cat] || 0) + 1; } });
    h.closes.forEach(c => { if (ovSevOk(c.sev)){ b.closed++; b.acks.push({sev:c.sev, m:c.ack}); b.ress.push({sev:c.sev, m:c.res}); } });
  });
  incidents.forEach(inc => {
    if (!ovSevOk(inc.severity)) return;
    const b = B[bi(inc.created)]; b.opened++; b.cats[inc.tactic] = (b.cats[inc.tactic] || 0) + 1;
    if (inc.ackAt) B[bi(inc.ackAt)].acks.push({sev:inc.severity, m:(inc.ackAt - inc.created) / MIN});
    if (inc.resolvedAt){ const r = B[bi(inc.resolvedAt)]; r.closed++; r.ress.push({sev:inc.severity, m:(inc.resolvedAt - inc.created) / MIN}); }
  });
  return B;
}
function ovStat(B, a, b){
  const s = {opened:0, closed:0, alerts:0, cats:{}, acks:[], ress:[]};
  for (let i = Math.max(0, a); i < b; i++){
    const x = B[i];
    s.opened += x.opened; s.closed += x.closed; s.alerts += x.alerts;
    for (const k in x.cats) s.cats[k] = (s.cats[k] || 0) + x.cats[k];
    s.acks.push(...x.acks); s.ress.push(...x.ress);
  }
  const avg = l => l.length ? l.reduce((t, r) => t + r.m, 0) / l.length : 0;
  s.mtta = avg(s.acks); s.mttr = avg(s.ress);
  s.ackPct = s.acks.length ? s.acks.filter(r => r.m <= prefs.ack[r.sev]).length / s.acks.length * 100 : NaN;
  s.slaPct = s.ress.length ? s.ress.filter(r => r.m <= prefs.sla[r.sev]).length / s.ress.length * 100 : NaN;
  return s;
}

function renderOverview(){
  const h = ovHours(), N = HIST_N, B = ovBuckets();
  const cur = ovStat(B, N - h, N), prev = ovStat(B, N - 2 * h, N - h);
  const rangeWord = ovState.range === 'shift' ? 'previous shift-length period' : `previous ${OV_RANGES[ovState.range].replace('Last ', '')}`;

  // ---------- Right now (current state, filtered by severity only)
  const open = incidents.filter(i => isOpen(i) && ovSevOk(i.severity));
  const urgent = open.filter(i => i.severity === 'critical' || i.severity === 'high');
  const breached = open.filter(slaBreached);
  const unassigned = open.filter(i => !i.assignee);
  const oldestWait = unassigned.reduce((m, i) => Math.min(m, i.created), Infinity);
  const sc = stateCounts();
  const agentsDown = AGENTS.filter(agentDown).length;
  const attention = [
    ...open.filter(i => i.help).map(i => ({i, why:'Help requested', c:'var(--st-help)'})),
    ...breached.filter(i => !i.help).map(i => ({i, why:'Past SLA', c:'var(--crit)'})),
    ...open.filter(i => !i.help && !slaBreached(i) && i.severity === 'critical').map(i => ({i, why:'Critical', c:'var(--crit)'})),
    ...unassigned.filter(i => !slaBreached(i) && i.severity !== 'critical').sort((p, q) => sevSortKey(p) - sevSortKey(q)).map(i => ({i, why:'Unassigned', c:'var(--high)'})),
  ].slice(0, 6);

  // ---------- Trends
  const bs = h <= 24 ? 1 : 6, pts = Math.ceil(h / bs);
  const chunk = (from, fn) => Array.from({length:pts}, (_, k) => { let v = 0; for (let j = 0; j < bs; j++){ const i = from + k * bs + j; if (i >= 0 && i < N) v += fn(B[i]); } return v; });
  const startCur = N - pts * bs, startPrev = startCur - pts * bs;
  const label = k => { const d = new Date(T0 - (N - 1 - (startCur + k * bs)) * HR - HR); return bs === 1 ? `${String(d.getHours()).padStart(2, '0')}:00` : `${d.toLocaleDateString([], {weekday:'short'})} ${String(d.getHours()).padStart(2, '0')}:00`; };
  const labels = Array.from({length:pts}, (_, k) => label(k));
  let series, tips;
  if (ovState.measure === 'alerts'){
    const a = chunk(startCur, b => b.alerts), p = chunk(startPrev, b => b.alerts);
    series = [{name:'Alerts', color:'var(--series-1)', values:a}, {name:'Previous period', color:'var(--series-1)', values:p, dashed:true}];
    tips = labels.map((l, k) => `${l}${bs > 1 ? ' (6 h)' : ''}\nAlerts: ${fmtNum(a[k])}\nSame point, previous period: ${fmtNum(p[k])}`);
  } else {
    const o = chunk(startCur, b => b.opened), c = chunk(startCur, b => b.closed), p = chunk(startPrev, b => b.opened);
    series = [{name:'Opened', color:'var(--series-1)', values:o}, {name:'Closed', color:'var(--series-2)', values:c}, {name:'Opened, previous period', color:'var(--series-1)', values:p, dashed:true}];
    tips = labels.map((l, k) => `${l}${bs > 1 ? ' (6 h)' : ''}\nOpened: ${o[k]} · Closed: ${c[k]}\nOpened in the previous period: ${p[k]}`);
  }
  const catRows = Object.entries(cur.cats).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([t, n]) => ({
    label:t, value:n, prev:prev.cats[t] || 0,
    tip:`${t}\nThis period: ${n} incidents\nPrevious period: ${prev.cats[t] || 0}\nClick to see open ${t} incidents`,
    attrs:J('incidents', {tactic:t, status:'all'}),
  }));

  // Alert arrival heatmap: last 7 days x 24 hours
  const heatRows = [];
  for (let d = 6; d >= 0; d--){
    const cells = [];
    let dayLabel = '';
    for (let hh = 0; hh < 24; hh++){
      const i = N - 1 - d * 24 - (23 - hh);
      const t = T0 - (N - 1 - i) * HR - HR, dt = new Date(t);
      if (!dayLabel) dayLabel = dt.toLocaleDateString([], {weekday:'short', day:'numeric'});
      cells.push({v:B[i].alerts, tip:`${dt.toLocaleDateString([], {weekday:'long'})} ${String(dt.getHours()).padStart(2, '0')}:00\n${fmtNum(B[i].alerts)} alerts`});
    }
    heatRows.push({label:dayLabel, cells});
  }
  const heatCols = Array.from({length:24}, (_, k) => { const dt = new Date(T0 - (23 - k) * HR - HR); return String(dt.getHours()).padStart(2, '0'); });

  // ---------- Performance
  const load = ANALYSTS.filter(a => a.tier !== 'Lead').map(a => ({a, n:openFor(a.id).filter(i => ovSevOk(i.severity)).length})).sort((p, q) => q.n - p.n);
  const over = load.filter(x => x.n > prefs.capacity).length, idle = load.filter(x => x.n === 0 && x.a.presence === 'online').length;
  const loadRows = load.slice(0, 8).map(({a, n}) => ({
    label:a.name, value:n, cap:prefs.capacity,
    cls:n > prefs.capacity ? 'over' : n === prefs.capacity ? 'full' : '',
    valueText:`${n}${n > prefs.capacity ? ' · over' : n === prefs.capacity ? ' · full' : ''}`,
    tip:`${a.name} · ${a.role}\n${n} open incident${n === 1 ? '' : 's'} · capacity ${prefs.capacity}${a.presence === 'away' ? '\nCurrently away' : ''}\nClick to see their incidents`,
    attrs:J('incidents', {who:a.id, status:'open'}),
  }));

  const seg = (key, opts) => `<div class="seg" role="group" aria-label="${key === 'range' ? 'Time range' : 'Severity'}">${Object.entries(opts).map(([k, l]) => `<button data-ov="${key}" data-v="${k}" aria-pressed="${ovState[key] === k}">${l}</button>`).join('')}</div>`;
  const section = (id, title, sub, body, collapsible = true) => collapsible
    ? `<details class="ov-sec" data-sec="${id}" ${ovOpen[id] ? 'open' : ''}><summary><h2>${title}</h2><span class="muted">${sub}</span><span class="chev" aria-hidden="true">${ICON.down}</span></summary><div class="ov-body">${body}</div></details>`
    : `<section class="ov-sec"><div class="ov-head"><h2>${title}</h2><span class="muted">${sub}</span></div><div class="ov-body">${body}</div></section>`;

  const rightNow = `
    <div class="kpis">
      ${kpiBtn('', J('incidents', {status:'open', sev:ovState.sev === 'ch' ? 'all' : 'all'}), 'Open incidents', open.length, `${open.filter(i => i.status === 'new').length} new · ${open.filter(i => i.status === 'in_progress').length} in progress`, 'Show open incidents')}
      ${kpiBtn(urgent.length ? 'bad' : '', J('incidents', {status:'open', sev:'critical'}), 'Critical & high open', urgent.length, `${open.filter(i => i.severity === 'critical').length} critical`, 'Show critical incidents')}
      ${kpiBtn(breached.length ? 'bad' : '', J('incidents', {status:'breached'}), 'Past SLA', breached.length, breached.length ? 'resolve or escalate these first' : 'everything within target', 'Show incidents past their SLA')}
      ${kpiBtn(unassigned.length ? 'warn' : '', J('incidents', {who:'none'}), 'Unassigned', unassigned.length, unassigned.length ? `oldest waiting ${fmtDur(now() - oldestWait)}` : 'every incident has an owner', 'Show unassigned incidents')}
    </div>
    <div class="grid">
      <div class="card span-7">
        <div class="card-h"><h2>Needs attention</h2><span class="muted">help requests, past SLA, critical, unassigned</span></div>
        <div class="card-b"><div class="list">
          ${attention.length ? attention.map(({i, why, c}) => `
            <button class="item" data-inc="${i.id}">
              <span class="lvl" style="--c:${c};min-width:auto;padding:0 8px;font-family:var(--font-body)">${why}</span>
              <span class="grow"><span class="title">${esc(i.title)}</span><span class="sub mono">${i.id} · ${esc(i.host)} · open ${fmtDur(now() - i.created)}</span></span>
              ${whoCell(i.assignee)}
            </button>`).join('') : '<div class="empty">Nothing needs attention right now.</div>'}
        </div></div>
      </div>
      <div class="card span-5">
        <div class="card-h"><h2>Floor and sensors</h2><div class="right"><button class="link-btn" ${J('floor')}>Open floor</button></div></div>
        <div class="card-b" style="display:flex;flex-direction:column;gap:12px">
          <div class="mini-floor" id="miniFloor" ${J('floor')} data-tip="Open the analyst floor, or click a desk to go to it"></div>
          <div class="legend">${STATE_ORDER.filter(s => s !== 'empty').map(s => `<button style="--c:${STATE[s].color}" ${J('floor', {state:s})} data-tip="Highlight ${STATE[s].label.toLowerCase()} desks"><i style="border-radius:50%"></i>${STATE[s].label} <b class="mono">${sc[s]}</b></button>`).join('')}</div>
          ${can('agents.view') ? `<div class="list" style="border-top:1px solid var(--line-soft)"><button class="item" ${J('agents', {state:agentsDown ? 'disconnected' : 'all'})} data-tip="Open agent health"><span class="status" style="--c:${agentsDown ? 'var(--high)' : 'var(--st-available)'}"><i></i>${agentsDown ? `${agentsDown} agents not reporting` : 'All agents reporting'}</span><span class="grow"></span><span class="muted" style="font-size:12px">of ${AGENTS.length} sample agents</span></button></div>` : ''}
        </div>
      </div>
    </div>`;

  const trends = `
    <div class="stat-strip">
      <div><span class="lbl">Incidents opened</span><b>${fmtNum(cur.opened)}</b>${deltaTxt(cur.opened, prev.opened, true, rangeWord)}</div>
      <div><span class="lbl">Incidents closed</span><b>${fmtNum(cur.closed)}</b>${deltaTxt(cur.closed, prev.closed, false, rangeWord)}</div>
      <div data-tip="Alerts are raw detections, so the severity filter does not apply to them."><span class="lbl">Alerts${ovState.sev === 'ch' ? ' (all levels)' : ''}</span><b>${fmtNum(cur.alerts)}</b>${deltaTxt(cur.alerts, prev.alerts, true, rangeWord)}</div>
    </div>
    <div class="grid">
      <div class="card span-8">
        <div class="card-h" style="flex-wrap:wrap"><h2>${ovState.measure === 'alerts' ? 'Alerts over time' : 'Incidents opened and closed'}</h2>
          <div class="right"><div class="seg" role="group" aria-label="Measure"><button data-ov="measure" data-v="incidents" aria-pressed="${ovState.measure === 'incidents'}">Incidents</button><button data-ov="measure" data-v="alerts" aria-pressed="${ovState.measure === 'alerts'}">Alerts</button></div></div></div>
        <div class="card-b">
          <div class="legend" style="margin-bottom:8px">${series.map(s => `<span style="--c:${s.color}"><i class="${s.dashed ? 'dash' : ''}"></i>${s.name}</span>`).join('')}${ovState.measure === 'alerts' ? '' : '<span class="muted">Opened above closed means the queue is growing</span>'}</div>
          <div class="chart">${lineChart({labels, series, tips, aria:`${ovState.measure} per ${bs === 1 ? 'hour' : '6 hours'}, ${OV_RANGES[ovState.range].toLowerCase()}, compared with the previous period`})}</div>
        </div>
      </div>
      <div class="card span-4">
        <div class="card-h"><h2>Incidents by category</h2><span class="muted">MITRE tactic</span></div>
        <div class="card-b">
          <div class="legend" style="margin-bottom:10px"><span style="--c:var(--series-1)"><i></i>This period</span><span style="--c:var(--fg)"><i class="tick"></i>Previous period</span></div>
          ${catRows.length ? hbars(catRows) : '<div class="empty">No incidents in this period.</div>'}
        </div>
      </div>
    </div>
    <details class="ov-sub" data-sec="pattern" ${ovOpen.pattern ? 'open' : ''}>
      <summary>When do alerts arrive? <span class="muted">Alerts per hour over the last 7 days</span><span class="chev" aria-hidden="true">${ICON.down}</span></summary>
      <div class="card" style="margin-top:10px"><div class="card-b" style="padding-top:14px">${heatmap({rows:heatRows, cols:heatCols, unit:'alerts'})}</div></div>
    </details>`;

  const perf = `
    <div class="grid">
      <div class="card span-5">
        <div class="card-h"><h2>Response targets</h2><span class="muted">${OV_RANGES[ovState.range].toLowerCase()}</span></div>
        <div class="card-b" style="display:flex;flex-direction:column;gap:16px">
          ${progressRow({label:'Acknowledged within target', pct:cur.ackPct, goal:SLA_GOAL, sub:`${cur.acks.length} acknowledged`, tip:`Share of incidents picked up within the time-to-acknowledge target for their severity (Preferences → SLA targets).\nPrevious period: ${isFinite(prev.ackPct) ? prev.ackPct.toFixed(0) + '%' : 'no data'}`})}
          ${progressRow({label:'Resolved within SLA', pct:cur.slaPct, goal:SLA_GOAL, sub:`${cur.ress.length} resolved`, tip:`Share of incidents resolved within the resolve target for their severity.\nPrevious period: ${isFinite(prev.slaPct) ? prev.slaPct.toFixed(0) + '%' : 'no data'}`})}
          <div class="stat-strip compact">
            <div><span class="lbl">Mean time to acknowledge</span><b>${cur.acks.length ? fmtDur(cur.mtta * MIN) : '—'}</b>${deltaTxt(cur.mtta, prev.mtta, true, rangeWord)}</div>
            <div><span class="lbl">Mean time to resolve</span><b>${cur.ress.length ? fmtDur(cur.mttr * MIN) : '—'}</b>${deltaTxt(cur.mttr, prev.mttr, true, rangeWord)}</div>
          </div>
        </div>
      </div>
      <div class="card span-7">
        <div class="card-h"><h2>Analyst workload</h2><span class="muted">open incidents per analyst, now</span>${can('team.view') ? `<div class="right"><button class="link-btn" ${J('team')}>Team &amp; shift</button></div>` : ''}</div>
        <div class="card-b">
          <div class="legend" style="margin-bottom:10px"><span style="--c:var(--series-1)"><i></i>Open incidents</span><span style="--c:var(--fg)"><i class="tick"></i>Capacity (${prefs.capacity})</span>
            ${over ? `<span class="stat-word s-critical">${over} over capacity</span>` : '<span class="stat-word s-good">No one over capacity</span>'}${idle ? `<span class="muted">${idle} at desk with nothing open</span>` : ''}</div>
          ${hbars(loadRows)}
        </div>
      </div>
    </div>`;

  $('#view-overview').innerHTML = `
    <div class="ov-filters">
      ${seg('range', OV_RANGES)}${seg('sev', OV_SEV)}
      <span class="muted" style="font-size:12.5px">Trends and performance compare with the ${rangeWord}.</span>
      <span class="sample-tag" style="margin-left:auto" data-tip="Built from simulated incidents and 14 days of simulated history. Not real telemetry.">Simulated</span>
    </div>
    ${section('now', 'Right now', 'current state, not affected by the time range', rightNow, false)}
    ${section('trends', 'Trends', OV_RANGES[ovState.range].toLowerCase(), trends)}
    ${section('perf', 'Performance', 'response targets and workload', perf)}`;

  $('#miniFloor').innerHTML = floorSVG({mini:true});
  const v = $('#view-overview');
  $$('[data-ov]', v).forEach(b => b.addEventListener('click', () => { ovState[b.dataset.ov] = b.dataset.v; store.set('ovFilter', ovState); renderOverview(); }));
  $$('details[data-sec]', v).forEach(d => d.addEventListener('toggle', () => { ovOpen[d.dataset.sec] = d.open; store.set('ovOpen', ovOpen); }));
}
