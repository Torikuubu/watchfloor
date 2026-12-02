/* =========================================================
   Analytics view: Operations, Team performance, Workload, Shifts
   One filter bar for every tab. Charts drill down into the records
   behind them. Named people need the analytics.people permission.
   ========================================================= */
let anTab = 'ops', anSort = 'load', anActKind = 'all';
function anActivityHtml(p, w){
  const all = anActivity(p, w.a, w.b), list = all.filter(e => anActKind === 'all' || e.kind === anActKind);
  const counts = {}; all.forEach(e => { counts[e.kind] = (counts[e.kind] || 0) + 1; });
  let day = '';
  const rows = list.slice(0, 150).map(e => {
    const dl = new Date(e.t).toLocaleDateString([], {weekday:'long', day:'numeric', month:'short'}), head = dl !== day ? (day = dl, `<li class="act-day">${esc(dl)}</li>`) : '';
    const link = e.inc && /^INC-/.test(e.inc) ? ` <button class="link-btn mono" data-inc="${esc(e.inc)}">open</button>` : '';
    return head + `<li style="--c:${ACT_KIND[e.kind].c}"><span class="t mono">${fmtClock(e.t)}</span><span class="m"></span><span><span class="act-k">${ACT_KIND[e.kind].label}</span> ${esc(e.text)}${link}</span></li>`;
  }).join('');
  return `<div class="sec-h" style="margin-top:14px">Activity (${all.length})</div>
    <div class="act-filter">${[['all', 'All', all.length], ...Object.entries(ACT_KIND).filter(([k]) => counts[k]).map(([k, v]) => [k, v.label, counts[k]])].map(([k, l, c]) => `<button class="chip" data-actk="${k}" aria-pressed="${anActKind === k}">${esc(l)} · ${c}</button>`).join('')}</div>
    ${list.length ? `<ul class="timeline wide act-list">${rows}</ul>${list.length > 150 ? `<p class="muted" style="font-size:12px">Showing the newest 150 of ${list.length}.</p>` : ''}` : '<div class="empty">No recorded activity in this period.</div>'}
    <p class="muted" style="font-size:12px;margin:6px 0 0">Built from what is recorded on incidents, automation, hunting, handovers and the terminal. Sample history records show only ownership, containment, escalation and closure.</p>`;
}
const AN_TABS = {ops:'Operations', team:'Team performance', workload:'Workload', shifts:'Shifts'};
let anDrillSets = {}, anReport = null;
const anCanPeople = () => can('analytics.people');
const anName = id => { const p = id && rosterById[id]; return p ? p.name : id ? 'Unknown' : 'Unassigned'; };
// Which analyst records the current viewer may see by name
const anVisiblePeople = f => anCanPeople() ? anPeople(f) : (me().analyst && rosterById[me().analyst] ? [rosterById[me().analyst]] : []);
const drill = (key, title, recs) => { anDrillSets[key] = {title, recs}; return `data-drill="${key}"`; };

function anFilterBar(){
  const f = anFilter, people = anCanPeople();
  const sel = (id, label, opts, v) => `<select class="select" id="${id}" aria-label="${label}">${opts.map(([k, l]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `<div class="an-filters card"><div class="card-b">
    <div class="seg" role="group" aria-label="Date range">${Object.entries(AN_RANGES).map(([k, l]) => `<button data-anr="${k}" aria-pressed="${f.range === k}">${l}</button>`).join('')}</div>
    ${people ? sel('anAnalyst', 'Analyst', [['all', 'All analysts'], ...ROSTER.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => [p.id, `${p.name} · ${p.tier} · ${shiftLabel(p.shift)}`])], f.analyst) : ''}
    ${sel('anTeam', 'Team', [['all', 'All teams'], ...Object.entries(TEAMS)], f.team)}
    ${sel('anShift', 'Shift', [['all', 'All shifts'], ...SHIFT_KEYS.map(k => [k, `${shiftLabel(k)} · ${shiftWindow(k)}`])], f.shift)}
    ${sel('anSev', 'Severity', [['all', 'All severities'], ...Object.entries(SEV_LABEL)], f.sev)}
    ${sel('anStatus', 'Status', Object.entries(AN_STATUS), f.status)}
    <span class="right" style="display:flex;gap:6px;margin-left:auto">${JSON.stringify(f) !== JSON.stringify(AN_DEFAULT) ? '<button class="btn sm" id="anReset">Reset filters</button>' : ''}<button class="btn sm" id="anCsv" data-tip="Save this tab's figures as a CSV file">Export CSV</button><button class="btn sm" id="anCopy">Copy CSV</button></span>
  </div></div>`;
}
function anKpi(label, val, sub, delta, cls){ return `<div class="kpi an-kpi ${cls || ''}"><span class="lbl">${label}</span><span class="val">${val}</span><span class="sub">${sub || ''}</span>${delta || ''}</div>`; }
// betterLow: true (a drop is good), false (a rise is good) or null (neutral: no good or bad colour, e.g. escalations)
const anDelta = (cur, prev, w, betterLow) => !(w.hasPrev && isFinite(cur) && isFinite(prev)) ? '<span class="delta">no earlier data</span>' : betterLow === null ? deltaTxt(cur, prev).replace(/ar (good|bad)/, 'ar flat') : deltaTxt(cur, prev, betterLow);

/* ---------- Operations */
function anOps(recs, w){
  const cur = anStats(recs, w.a, w.b), prev = w.hasPrev ? anStats(recs, w.pa, w.pb) : null;
  const openNow = recs.filter(r => r.live && !r.resolvedAt);
  const {buckets, step} = anBuckets(anFilter.range);
  const series = buckets.map(b => anStats(recs, b.a, b.b));
  const prevSeries = w.hasPrev ? buckets.map(b => anStats(recs, b.a - w.len, b.b - w.len)) : null;
  const labels = buckets.map(b => bucketLabel(b.a, step));
  const sevRows = Object.keys(SEV_LABEL).map(s => { const l = cur.openedList.filter(r => r.sev === s); return {label:SEV_LABEL[s], value:l.length, prev:prev ? prev.openedList.filter(r => r.sev === s).length : null, tip:`${SEV_LABEL[s]}: ${l.length} opened`, attrs:drill('sev-' + s, `${SEV_LABEL[s]} incidents opened`, l)}; });
  const cats = {}; cur.openedList.forEach(r => { (cats[r.cat] = cats[r.cat] || []).push(r); });
  const catRows = Object.entries(cats).sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([c, l]) => ({label:c, value:l.length, tip:`${c}: ${l.length} opened`, attrs:drill('cat-' + c, `${c} incidents opened`, l)}));
  const AGE = [['Under 4 hours', 0, 4], ['4–12 hours', 4, 12], ['12–24 hours', 12, 24], ['Over a day', 24, 1e9]];
  const ageRows = AGE.map(([l, lo, hi]) => { const x = openNow.filter(r => (now() - r.created) / HR >= lo && (now() - r.created) / HR < hi); return {label:l, value:x.length, tip:`${x.length} open incidents aged ${l.toLowerCase()}`, attrs:drill('age-' + lo, `Open incidents aged ${l.toLowerCase()}`, x)}; });
  const covC = k => COV_ROWS.filter(r => r.status === k).length, gaps = COV_ROWS.filter(r => r.status !== 'covered').sort((a, b) => gapScore(b) - gapScore(a)).slice(0, 5);
  anReport = {title:'Operations', kpis:[['Opened', cur.opened], ['Resolved', cur.resolved], ['Open now', openNow.length], ['MTTA', fmtMin(cur.mtta)], ['MTTR (respond)', fmtMin(cur.mttr)], ['Median time to resolve', fmtMin(cur.ttr)], ['SLA compliance', pctTxt(cur.sla)], ['Escalations', cur.escalations]],
    tables:[{title:'Trend', head:['Period start', 'Opened', 'Resolved', 'Escalations'], rows:buckets.map((b, k) => [new Date(b.a).toISOString(), series[k].opened, series[k].resolved, series[k].escalations])},
      {title:'By severity', head:['Severity', 'Opened', 'Previous period'], rows:sevRows.map(r => [r.label, r.value, r.prev ?? ''])},
      {title:'By category', head:['Category', 'Opened'], rows:catRows.map(r => [r.label, r.value])},
      {title:'Open backlog by age', head:['Age', 'Open'], rows:ageRows.map(r => [r.label, r.value])}]};
  return `${serverStatsCard()}
    <div class="kpis an-kpis">
      ${anKpi('Opened', cur.opened, AN_RANGES[anFilter.range].toLowerCase(), anDelta(cur.opened, prev && prev.opened, w, null))}
      ${anKpi('Resolved', cur.resolved, `${cur.lateResolved} after target`, anDelta(cur.resolved, prev && prev.resolved, w))}
      ${anKpi('Open now', openNow.length, `${openNow.filter(r => r.overdue).length} past target`, '', openNow.some(r => r.overdue) ? 'warn' : '')}
      ${anKpi('MTTA', fmtMin(cur.mtta), 'created → acknowledged', anDelta(cur.mtta, prev && prev.mtta, w, true))}
      ${anKpi('MTTR (respond)', fmtMin(cur.mttr), 'created → contained', anDelta(cur.mttr, prev && prev.mttr, w, true))}
      ${anKpi('SLA compliance', pctTxt(cur.sla), `median resolve ${fmtMin(cur.ttr)}`, anDelta(cur.sla, prev && prev.sla, w))}
      ${anKpi('Escalations', cur.escalations, `${cur.opened ? Math.round(cur.escalations / cur.opened * 100) : 0}% of opened`, anDelta(cur.escalations, prev && prev.escalations, w, null))}
    </div>
    <div class="grid">
      <div class="card span-8"><div class="card-h"><h2>Incidents opened and resolved</h2><span class="muted">${labels.length} × ${fmtDur(step).trim()}${prevSeries ? ' · dashed: opened in the previous period' : ''}</span></div>
        <div class="card-b"><div class="chart">${lineChart({labels, series:[{name:'Opened', color:'var(--series-1)', values:series.map(s => s.opened)}, {name:'Resolved', color:'var(--series-2)', values:series.map(s => s.resolved)}, ...(prevSeries ? [{name:'Opened, previous period', color:'var(--series-1)', dashed:true, values:prevSeries.map(s => s.opened)}] : [])], aria:'Incidents opened and resolved over time'})}</div>
        <div class="legend"><span style="--c:var(--series-1)"><i></i>Opened</span><span style="--c:var(--series-2)"><i></i>Resolved</span>${prevSeries ? '<span style="--c:var(--series-1)"><i class="dash"></i>Opened, previous period</span>' : ''}</div></div></div>
      <div class="card span-4"><div class="card-h"><h2>By severity</h2><span class="muted">opened${prev ? ' · tick: previous period' : ''}</span></div><div class="card-b">${hbars(sevRows)}</div></div>
      <div class="card span-6"><div class="card-h"><h2>Backlog over time</h2><span class="muted">open incidents at the end of each interval</span></div>
        <div class="card-b"><div class="chart">${lineChart({labels, height:190, series:[{name:'Open', color:'var(--series-1)', values:buckets.map(b => backlogAt(recs, b.b).length)}], aria:'Open incident backlog over time'})}</div>${anFilter.range === '14d' ? '<p class="muted" style="margin:6px 0 0;font-size:12px">The sample history starts 14 days ago, so the first days undercount incidents opened before then.</p>' : ''}</div></div>
      <div class="card span-6"><div class="card-h"><h2>Open backlog by age</h2><span class="muted">${openNow.length} open now</span></div><div class="card-b">${hbars(ageRows)}</div></div>
      <div class="card span-6"><div class="card-h"><h2>By category</h2><span class="muted">MITRE tactic, top 8</span></div><div class="card-b">${catRows.length ? hbars(catRows) : '<div class="empty">No incidents in this period.</div>'}</div></div>
      <div class="card span-6"><div class="card-h"><h2>Resolved within target</h2><span class="muted">by severity</span></div><div class="card-b" style="display:grid;gap:12px">${Object.keys(SEV_LABEL).map(s => { const l = cur.resolvedList.filter(r => r.sev === s), ok = l.filter(r => (r.resolvedAt - r.created) / MIN <= prefs.sla[s]).length; return progressRow({label:SEV_LABEL[s], pct:l.length ? ok / l.length * 100 : NaN, goal:SLA_GOAL, sub:`${ok} of ${l.length} within ${fmtMin(prefs.sla[s])}`}); }).join('')}</div></div>
      ${(bn => `<div class="card span-6"><div class="card-h"><h2>Where incidents wait</h2><span class="muted">median time in each stage · incidents resolved in the period</span></div><div class="card-b">
        <div class="tbl-wrap"><table class="tbl an-bn"><thead><tr><th>Severity</th><th class="num">Waiting for an owner</th><th class="num">Owner → contained</th><th class="num">Contained → resolved</th><th class="num">n</th></tr></thead><tbody>${bn.rows.map(r => { const m = Math.max(r.owner || 0, r.contain || 0, r.resolve || 0); const c = v => `<td class="num ${isFinite(v) && v === m && r.n ? 'bn-max' : ''}">${fmtMin(v)}</td>`; return `<tr><th>${r.s === 'all' ? 'All' : SEV_LABEL[r.s]}</th>${c(r.owner)}${c(r.contain)}${c(r.resolve)}<td class="num muted">${r.n}</td></tr>`; }).join('')}</tbody></table></div>
        <ul class="an-notes"><li>Automation approvals took a median of <b>${fmtMin(bn.approval)}</b>${bn.approvals ? ` (${bn.approvals} approved)` : ''}; ${bn.pending ? `<b>${bn.pending}</b> waiting now, oldest ${fmtMin(bn.pendingOldest)}` : 'none waiting now'}.</li>
          <li>${bn.unowned ? `<b>${bn.unowned}</b> open incidents have no owner; the oldest has waited ${fmtMin(bn.unownedOldest)}.` : 'Every open incident has an owner.'}</li></ul>
        <p class="muted" style="margin:6px 0 0;font-size:12px">The longest stage in each row is highlighted. Long "contained → resolved" times are normal for low-severity work; long waits for an owner usually are not.</p></div></div>`)(anBottlenecks(recs, w))}
      <div class="card span-6"><div class="card-h"><h2>Escalations</h2><span class="muted">per interval</span></div>
        <div class="card-b"><div class="chart">${lineChart({labels, height:170, series:[{name:'Escalations', color:'var(--series-2)', values:series.map(s => s.escalations)}], aria:'Escalations over time'})}</div>
        <p class="muted" style="margin:6px 0 0;font-size:12.5px">${cur.escalations} escalations; ${cur.escList.filter(r => r.esc.shift !== r.shift).length} were raised in a later shift than the incident was opened in. Escalating is normal practice, not a failure.</p></div></div>
      <div class="card span-12"><div class="card-h"><h2>Detection coverage</h2><span class="chip">Illustrative</span><div class="right"><button class="link-btn" data-go="coverage">Open coverage</button></div></div>
        <div class="card-b"><div class="an-cov">${[['covered', 'Covered'], ['partial', 'Partial'], ['uncovered', 'No rules']].map(([k, l]) => `<div><b>${covC(k)}</b><span>${l}</span></div>`).join('')}</div>
        <div class="sec-h" style="margin-top:12px">Biggest gaps</div><div class="list">${gaps.map(g => `<div class="item" style="cursor:default;padding:5px 0"><span class="mono" style="min-width:64px">${esc(g.id)}</span><span class="grow">${esc(g.name)} <span class="muted">· ${esc(g.tactic)}</span></span><span class="chip">${esc(COV_STATUS[g.status].label)}</span></div>`).join('')}</div>
        <p class="muted" style="margin:8px 0 0;font-size:12px">Sample rule counts, not measured from Wazuh. Not affected by the filters above.</p></div></div>
    </div>`;
}

/* ---------- Team performance */
function anTeam(recs, w){
  const people = anVisiblePeople(anFilter);
  if (!people.length) return `<div class="perm-note">${ICON.lock}<span>Your role (${esc(roleOf(me()).name)}) can't see other analysts' performance, and your account has no analyst record. Ask a SOC manager for team figures.</span></div>`;
  const rows = people.map(p => anPerson(p, recs, w));
  const sorters = {load:(a, b) => b.load - a.load || a.p.name.localeCompare(b.p.name), name:(a, b) => a.p.name.localeCompare(b.p.name), assigned:(a, b) => b.assigned - a.assigned, team:(a, b) => a.p.team.localeCompare(b.p.team) || a.p.name.localeCompare(b.p.name)};
  rows.sort(sorters[anSort] || sorters.load);
  const sel = anFilter.analyst !== 'all' ? rows.find(r => r.p.id === anFilter.analyst) : (!anCanPeople() ? rows[0] : null);
  const mix = r => { const t = Object.values(r.sevMix).reduce((a, b) => a + b, 0) || 1; return `<span class="an-mix" data-tip="${esc(Object.entries(r.sevMix).map(([s, n]) => `${SEV_LABEL[s]}: ${n}`).join('\n'))}">${Object.entries(r.sevMix).map(([s, n]) => n ? `<i style="flex:${n / t};background:var(--${s === 'critical' ? 'crit' : s === 'high' ? 'high' : s === 'medium' ? 'med' : 'low'})"></i>` : '').join('')}</span>`; };
  anReport = {title:'Team performance', kpis:[], tables:[{title:'Analysts', head:['Analyst', 'Team', 'Shift', 'Assigned', 'Resolved', 'Open now', 'In progress', 'Overdue', 'Median MTTA', 'Median respond', 'Median resolve', 'Escalations raised', 'Escalations handled', 'Avg complexity', 'Open load points'],
    rows:rows.map(r => [r.p.name, TEAMS[r.p.team], shiftLabel(r.p.shift), r.assigned, r.resolved, r.open, r.inProgress, r.overdue, fmtMin(r.mtta), fmtMin(r.mttr), fmtMin(r.ttr), r.escRaised, r.escHandled, isFinite(r.cx) ? CPLX[Math.round(r.cx)] : '—', r.load.toFixed(1)])}]};
  let detail = '';
  if (sel){
    const prevW = {a:w.pa, b:w.pb}, pr = w.hasPrev ? anPerson(sel.p, recs, prevW) : null;
    const {buckets, step} = anBuckets(anFilter.range);
    const bs = buckets.map(b => anPerson(sel.p, recs, {a:b.a, b:b.b}));
    const list = sel.records.filter(r => inWin(r.created, w.a, w.b) || inWin(r.resolvedAt, w.a, w.b) || (r.live && !r.resolvedAt)).sort((a, b) => b.created - a.created);
    const lead = sel.p.tier === 'Lead' ? anHandovers(w.a, w.b).filter(h => h.from === sel.p.shift) : null;
    detail = `<div class="card an-person"><div class="card-h" style="flex-wrap:wrap"><h2>${esc(sel.p.name)}</h2><span class="muted">${esc(sel.p.tier)} · ${esc(TEAMS[sel.p.team])} · ${esc(shiftLabel(sel.p.shift))} (${shiftWindow(sel.p.shift)})</span>
      ${anCanPeople() ? '<div class="right"><button class="btn sm" id="anClearPerson">All analysts</button></div>' : ''}</div>
      <div class="card-b">
        <div class="kpis an-kpis">
          ${anKpi('Assigned', sel.assigned, AN_RANGES[anFilter.range].toLowerCase(), pr ? anDelta(sel.assigned, pr.assigned, w) : '')}
          ${anKpi('Resolved', sel.resolved, `median ${fmtMin(sel.ttr)} to resolve`, pr ? anDelta(sel.resolved, pr.resolved, w) : '')}
          ${anKpi('Open now', sel.open, `${sel.inProgress} in progress · ${sel.tasks} open tasks`)}
          ${anKpi('Median MTTA', fmtMin(sel.mtta), 'their acknowledgements', pr ? anDelta(sel.mtta, pr.mtta, w, true) : '')}
          ${anKpi('Escalations', `${sel.escRaised} / ${sel.escHandled}`, 'raised / handled for others')}
          ${anKpi('Overdue', sel.overdue, 'open past target, or resolved late', '', sel.overdue ? 'warn' : '')}
        </div>
        <div class="grid" style="margin-top:12px">
          <div class="span-8"><div class="chart">${lineChart({labels:buckets.map(b => bucketLabel(b.a, step)), height:180, series:[{name:'Assigned', color:'var(--series-1)', values:bs.map(x => x.assigned)}, {name:'Resolved', color:'var(--series-2)', values:bs.map(x => x.resolved)}], aria:`${sel.p.name}: assigned and resolved over time`})}</div>
            <div class="legend"><span style="--c:var(--series-1)"><i></i>Assigned</span><span style="--c:var(--series-2)"><i></i>Resolved</span></div></div>
          <div class="span-4"><div class="sec-h">Severity of assigned work</div>${hbars(Object.entries(sel.sevMix).map(([s, n]) => ({label:SEV_LABEL[s], value:n, tip:`${n} ${SEV_LABEL[s].toLowerCase()}`, attrs:drill('psev-' + s, `${sel.p.name}: ${SEV_LABEL[s].toLowerCase()} incidents`, list.filter(r => r.sev === s && r.owner === sel.p.id))})))}
            <p class="muted" style="font-size:12px;margin:8px 0 0">Average complexity ${isFinite(sel.cx) ? CPLX[Math.round(sel.cx)].toLowerCase() : '—'}. Closed counts depend on what someone was given: compare with severity, complexity and time taken, not on their own.</p></div>
        </div>
        ${lead ? `<div class="sec-h" style="margin-top:12px">Handovers as shift lead</div><p style="margin:0">${lead.filter(h => h.signed).length} of ${lead.length} signed${lead.length ? `, average ${Math.round(mean(lead.filter(h => h.signed).map(h => h.lateMin)) || 0)} min after the shift change` : ''}.</p>` : ''}
        ${anActivityHtml(sel.p, w)}
        <div class="sec-h" style="margin-top:14px">Incidents (${list.length})</div>${anRecTable(list.slice(0, 60), sel.p.id)}
      </div></div>`;
  }
  return `${!anCanPeople() ? `<div class="perm-note">${ICON.lock}<span>You are seeing your own record only. Team-wide performance needs the "View named analyst performance" permission.</span></div>` : ''}
    ${detail}
    ${anCanPeople() ? `<div class="card"><div class="card-h" style="flex-wrap:wrap;gap:10px"><h2>Analysts</h2><span class="muted">${rows.length} · ${AN_RANGES[anFilter.range].toLowerCase()} · select a name for details</span>
      <div class="right"><select class="select" id="anSort" aria-label="Sort by">${[['load', 'Open workload'], ['assigned', 'Assigned'], ['team', 'Team'], ['name', 'Name']].map(([k, l]) => `<option value="${k}" ${anSort === k ? 'selected' : ''}>Sort: ${l}</option>`).join('')}</select></div></div>
      <div class="tbl-wrap"><table class="tbl an-tbl"><thead><tr><th>Analyst</th><th>Team</th><th>Shift</th><th class="num">Assigned</th><th class="num">Resolved</th><th class="num">Open</th><th class="num">Overdue</th><th>Severity mix</th><th>Complexity</th><th class="num">Median MTTA</th><th class="num">Median respond</th><th class="num">Esc. raised / handled</th><th class="num">Open load</th></tr></thead>
      <tbody>${rows.map(r => `<tr class="${sel && sel.p.id === r.p.id ? 'sel' : ''}"><td><button class="link-btn" data-an-person="${esc(r.p.id)}">${esc(r.p.name)}</button>${r.p.onFloor ? '' : ' <span class="muted" style="font-size:11px">off shift</span>'}</td><td>${esc(TEAMS[r.p.team])}</td><td>${esc(shiftLabel(r.p.shift))}</td>
        <td class="num">${r.assigned}</td><td class="num">${r.resolved}</td><td class="num">${r.open}</td><td class="num">${r.overdue ? `<b style="color:var(--high)">${r.overdue}</b>` : 0}</td><td>${r.assigned ? mix(r) : '<span class="muted">—</span>'}</td><td>${isFinite(r.cx) ? CPLX[Math.round(r.cx)] : '—'}</td>
        <td class="num">${fmtMin(r.mtta)}</td><td class="num">${fmtMin(r.mttr)}</td><td class="num">${r.escRaised} / ${r.escHandled}</td><td class="num">${r.load ? r.load.toFixed(1) : '—'}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted" style="margin:0;padding:10px 16px 14px;font-size:12px">Not a ranking. Analysts get different work: L3s take critical incidents that run longer, L1s close many low-severity ones quickly, and escalating is expected. Open load = severity weight × complexity of incidents they hold now.</p></div>` : ''}`;
}
function anRecTable(list, personId){
  if (!list.length) return '<div class="empty">No incidents in this period.</div>';
  return `<div class="tbl-wrap" style="max-height:360px"><table class="tbl"><thead><tr><th>Incident</th><th>Severity</th><th>Complexity</th><th>Opened</th><th>Status</th><th>Owner</th><th class="num">Time to resolve</th>${personId ? '<th>Role</th>' : ''}</tr></thead><tbody>${list.map(r => `<tr>
    <td>${r.live ? `<button class="link-btn mono" data-inc="${esc(r.id)}">${esc(r.id)}</button>` : `<span class="mono muted" data-tip="Sample history record (closed). Not an open case.">${esc(r.id)}</span>`} <span class="muted">${esc(r.title)}</span></td>
    <td><span class="sev ${r.sev}">${SEV_LABEL[r.sev]}</span></td><td>${CPLX[r.cx]}</td><td class="mono" style="white-space:nowrap">${new Date(r.created).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:!prefs.h24})}</td>
    <td>${r.resolvedAt ? (r.status === 'false_positive' ? 'False positive' : 'Resolved') : esc(STATUS[r.status] || 'Open')}</td><td>${esc(anName(r.owner))}</td><td class="num">${r.resolvedAt ? fmtMin((r.resolvedAt - r.created) / MIN) : '<span class="muted">open</span>'}</td>
    ${personId ? `<td>${r.owner === personId ? 'Owner' : r.esc && r.esc.to === personId ? 'Escalated to' : r.closedBy === personId ? 'Took over' : 'Escalated'}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}

/* ---------- Workload (current state; the date range applies to the shift comparison only) */
function anWorkload(recs, w){
  const open = recs.filter(r => r.live && !r.resolvedAt), people = anCanPeople();
  const crew = anPeople(anFilter).filter(p => p.onFloor);
  const loads = crew.map(p => { const l = open.filter(r => r.owner === p.id); return {p, l, load:l.reduce((s, r) => s + loadPts(r), 0), tasks:l.reduce((s, r) => s + r.actionsOpen, 0), overdue:l.filter(r => r.overdue).length}; });
  const active = loads.filter(x => x.load > 0), med = median(active.map(x => x.load)) || 0;
  const flagged = loads.filter(x => (med && x.load > 1.5 * med) || x.l.length > prefs.capacity);
  const unassignedHot = open.filter(r => !r.owner && (r.sev === 'critical' || r.sev === 'high'));
  const byTeam = Object.keys(TEAMS).map(t => { const x = loads.filter(y => y.p.team === t); return {t, n:x.length, open:x.reduce((s, y) => s + y.l.length, 0), load:x.reduce((s, y) => s + y.load, 0)}; }).filter(x => x.n);
  const shiftRows = anShiftRows(recs, w);
  const matrix = Object.keys(SEV_LABEL).map(s => ({s, cells:[0, 1, 2].map(c => open.filter(r => r.sev === s && r.cx === c))}));
  const mmax = Math.max(1, ...matrix.flatMap(m => m.cells.map(c => c.length)));
  anReport = {title:'Workload', kpis:[['Open incidents', open.length], ['Unassigned critical or high', unassignedHot.length], ['Analysts flagged', flagged.length], ['Median open load', med.toFixed(1)]],
    tables:[people ? {title:'Open workload per analyst', head:['Analyst', 'Open', 'Load points', 'Open tasks', 'Overdue', 'Flag'], rows:loads.map(x => [x.p.name, x.l.length, x.load.toFixed(1), x.tasks, x.overdue, flagged.includes(x) ? 'imbalance' : ''])}
      : {title:'Open workload per team', head:['Team', 'People', 'Open', 'Load points'], rows:byTeam.map(x => [TEAMS[x.t], x.n, x.open, x.load.toFixed(1)])},
      {title:'Workload across shifts', head:['Shift', 'Crew', 'Opened', 'Opened per analyst per shift'], rows:shiftRows.map(x => [shiftLabel(x.k), x.crew, x.opened, x.perAnalyst.toFixed(2)])}]};
  const barRows = people ? loads.sort((a, b) => b.load - a.load).map(x => ({label:x.p.name, value:+x.load.toFixed(1), valueText:`${x.l.length} open · ${x.load.toFixed(1)} pts`, cls:flagged.includes(x) ? 'flag' : '',
      tip:`${x.p.name}\n${x.l.length} open (${x.l.map(r => SEV_LABEL[r.sev][0]).join(' ') || 'none'})\n${x.tasks} open tasks · ${x.overdue} overdue`, attrs:drill('load-' + x.p.id, `${x.p.name}: open incidents`, x.l)}))
    : byTeam.map(x => ({label:TEAMS[x.t], value:+(x.load / x.n).toFixed(1), valueText:`${x.open} open · ${(x.load / x.n).toFixed(1)} pts per person`, tip:`${TEAMS[x.t]}: ${x.n} people`}));
  return `
    <div class="kpis an-kpis">
      ${anKpi('Open incidents', open.length, `${open.filter(r => r.overdue).length} past target`)}
      ${anKpi('Unassigned critical / high', unassignedHot.length, unassignedHot.length ? 'need an owner now' : 'none waiting', '', unassignedHot.length ? 'bad' : '')}
      ${anKpi('Analysts over their share', flagged.length, `over 1.5× the median load (${med.toFixed(1)} pts) or over capacity`, '', flagged.length ? 'warn' : '')}
      ${anKpi('Open tasks', open.reduce((s, r) => s + r.actionsOpen, 0), (n => `${n} automation run${n === 1 ? '' : 's'} waiting for approval`)(RUNS.filter(x => x.state === 'pending').length))}
    </div>
    ${unassignedHot.length ? `<div class="card an-alert"><div class="card-h"><h2>Unassigned critical and high incidents</h2></div><div class="card-b"><div class="list">${unassignedHot.map(r => `<button class="item" data-inc="${esc(r.id)}"><span class="sev ${r.sev}">${SEV_LABEL[r.sev]}</span><span class="grow"><span class="title">${esc(r.title)}</span><span class="sub mono">${esc(r.id)} · open ${fmtMin((now() - r.created) / MIN)}</span></span></button>`).join('')}</div></div></div>` : ''}
    <div class="grid">
      <div class="card span-7"><div class="card-h"><h2>${people ? 'Open workload per analyst' : 'Open workload per team'}</h2><span class="muted">on the floor now · ${people ? 'flagged rows are well above their colleagues' : 'per person'}</span></div>
        <div class="card-b">${barRows.length ? hbars(barRows) : '<div class="empty">Nobody matches these filters.</div>'}
        <p class="muted" style="margin:10px 0 0;font-size:12px">Load points weigh each open incident by severity (critical 4 … low 1) and complexity (×1, ×1.5, ×2), so two critical, complex cases count for more than five low ones.</p></div></div>
      <div class="card span-5"><div class="card-h"><h2>Severity × complexity</h2><span class="muted">open incidents</span></div>
        <div class="card-b"><table class="an-matrix"><thead><tr><th></th>${CPLX.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${matrix.map(m => `<tr><th>${SEV_LABEL[m.s]}</th>${m.cells.map((c, k) => `<td><button class="hc h${c.length ? Math.min(5, 1 + Math.floor(c.length / mmax * 4.999)) : 0}" ${drill(`mx-${m.s}-${k}`, `Open ${SEV_LABEL[m.s].toLowerCase()} incidents, ${CPLX[k].toLowerCase()} complexity`, c)} data-tip="${c.length} open">${c.length || ''}</button></td>`).join('')}</tr>`).join('')}</tbody></table>
        <p class="muted" style="margin:10px 0 0;font-size:12px">Complexity comes from what is recorded on each incident: correlated alerts, alert groups, affected users and systems, indicators and response actions.</p></div></div>
      ${people ? `<div class="card span-6"><div class="card-h"><h2>Outstanding tasks and overdue work</h2><span class="muted">per analyst</span></div><div class="card-b">${hbars(loads.filter(x => x.tasks || x.overdue).sort((a, b) => b.tasks - a.tasks).map(x => ({label:x.p.name, value:x.tasks, valueText:`${x.tasks} tasks${x.overdue ? ` · ${x.overdue} overdue` : ''}`, cls:x.overdue ? 'flag' : '', tip:`${x.p.name}: ${x.tasks} open response actions, ${x.overdue} incidents past target`, attrs:drill('tasks-' + x.p.id, `${x.p.name}: open incidents`, x.l)}))) || '<div class="empty">No open tasks.</div>'}</div></div>` : ''}
      <div class="card span-${people ? 6 : 12}"><div class="card-h"><h2>Workload across shifts</h2><span class="muted">${AN_RANGES[anFilter.range].toLowerCase()} · incidents opened per analyst per shift</span></div>
        <div class="card-b">${hbars(shiftRows.map(x => ({label:`${shiftLabel(x.k)} · ${shiftWindow(x.k)}`, value:+x.perAnalyst.toFixed(2), valueText:`${x.perAnalyst.toFixed(2)} (${x.opened} over ${x.shifts} shifts, crew of ${x.crew})`, tip:`${shiftLabel(x.k)}: ${x.opened} incidents opened in ${x.shifts} shifts by a crew of ${x.crew}`})))}
        <p class="muted" style="margin:10px 0 0;font-size:12px">Per analyst, so a small night crew with fewer incidents can still be the busiest.</p></div></div>
      <div class="card span-12"><div class="card-h"><h2>Next shifts: capacity outlook</h2><span class="muted">average of the same shift over the last 7 days · not a prediction model</span></div>
        <div class="card-b an-forecast">${anForecast(anRecords()).map(f => `<div class="fc s-${f.status}"><div class="fc-h"><b>${esc(shiftLabel(f.k))}</b> <span class="muted mono">${shiftWindow(f.k)}</span> <span class="stat-word s-${f.status}">${{good:'Comfortable', warning:'Tight', critical:'Over capacity'}[f.status]}</span></div>
          <div class="fc-g"><div><span>New incidents</span><b>${f.avg.toFixed(1)}</b><em>${f.days ? `range ${f.min}–${f.max} over ${f.days} days` : 'no history'}</em></div><div><span>${f.carryFromNow ? 'Open now (carried in)' : 'Usually carried in'}</span><b>${f.carryIn}</b><em>${f.carryFromNow ? 'if nothing more is closed' : '7-day average'}</em></div>
          <div><span>Crew</span><b>${f.crew}</b><em>capacity ${prefs.capacity} each</em></div><div><span>Per analyst</span><b>${f.perAnalyst.toFixed(1)}</b><em>new + carried, ${f.ptsPer.toFixed(1)} pts per incident</em></div></div></div>`).join('')}</div></div>
      <div class="card span-12"><div class="card-h"><h2>Open workload trend</h2><span class="muted">load points open at the end of each day, last 7 days · all filters except the date range</span></div>
        <div class="card-b">${(t => `<div class="chart">${lineChart({labels:t.map(x => new Date(x.t).toLocaleDateString([], {weekday:'short', day:'numeric'})), height:190, series:[{name:'Open load', color:'var(--series-1)', values:t.map(x => +x.total.toFixed(1))}, {name:'Without an owner', color:'var(--series-2)', values:t.map(x => +x.unassigned.toFixed(1))}], tips:t.map(x => `${new Date(x.t).toLocaleDateString([], {weekday:'long', day:'numeric'})}\n${x.n} open incidents\nLoad: ${x.total.toFixed(1)} pts\nWithout an owner: ${x.unassigned.toFixed(1)} pts`), aria:'Open workload at the end of each day'})}</div>
        <div class="legend"><span style="--c:var(--series-1)"><i></i>Open load</span><span style="--c:var(--series-2)"><i></i>Without an owner</span></div>`)(anLoadTrend(recs, 7))}</div></div>
    </div>`;
}

/* ---------- Shifts */
function anShifts(recs, w){
  const rows = anShiftRows(recs, w), hs = anHandovers(w.a, w.b);
  const days = Math.min(14, Math.max(1, Math.ceil(w.len / (24 * HR))));
  const dayStarts = Array.from({length:days}, (_, k) => { const d = new Date(now() - (days - 1 - k) * 24 * HR); d.setHours(0, 0, 0, 0); return d.getTime(); });
  const order = SHIFT_KEYS.slice().sort((x, y) => shiftWindow(x).localeCompare(shiftWindow(y)));
  const cell = (day, k) => recs.filter(r => r.shift === k && r.created >= day && r.created < day + 24 * HR && inWin(r.created, w.a, w.b));
  const all = dayStarts.flatMap(d => order.map(k => cell(d, k).length)), max = Math.max(1, ...all);
  anReport = {title:'Shifts', kpis:[],
    tables:[{title:'By shift', head:['Shift', 'Window', 'Crew', 'Shifts in period', 'Opened', 'Resolved', 'Opened per analyst per shift', 'MTTA', 'Escalations', 'Escalated in a later shift', 'Avg carried over', 'Handovers signed', 'Avg minutes after change', 'Avg pending tasks'],
      rows:rows.map(x => [shiftLabel(x.k), shiftWindow(x.k), x.crew, x.shifts, x.opened, x.resolved, x.perAnalyst.toFixed(2), fmtMin(x.mtta), x.escalations, x.escAcross, isFinite(x.carriedAvg) ? x.carriedAvg.toFixed(1) : '—', pctTxt(x.handoverPct), isFinite(x.lateAvg) ? Math.round(x.lateAvg) : '—', isFinite(x.pendingAvg) ? x.pendingAvg.toFixed(1) : '—'])},
      {title:'Handovers', head:['Shift change', 'From', 'To', 'Signed by', 'Signed', 'Minutes after change', 'Carried over', 'Notes on carried', 'Pending tasks', 'Source'],
        rows:hs.slice().reverse().map(h => [new Date(h.t).toISOString(), shiftLabel(h.from), shiftLabel(h.to), h.by || '', h.signed ? 'yes' : 'no', h.lateMin ?? '', h.carried, h.signed ? h.notesPct + '%' : '', h.pendingTasks, h.source === 'log' ? 'handover log' : 'sample history'])}]};
  return `
    <div class="tbl-wrap card"><table class="tbl an-tbl"><thead><tr><th>Shift</th><th class="num">Crew</th><th class="num">Opened</th><th class="num">Resolved</th><th class="num">Per analyst</th><th class="num">MTTA</th><th class="num">Escalations</th><th class="num">Carried over</th><th>Handovers signed</th><th class="num">Pending tasks</th></tr></thead>
    <tbody>${rows.map(x => `<tr><td><b>${esc(shiftLabel(x.k))}</b> <span class="muted mono">${shiftWindow(x.k)}</span>${x.k === 'B' ? ' <span class="chip">now</span>' : ''}</td><td class="num">${x.crew}</td><td class="num">${x.opened}</td><td class="num">${x.resolved}</td><td class="num">${x.perAnalyst.toFixed(2)}</td><td class="num">${fmtMin(x.mtta)}</td>
      <td class="num">${x.escalations}${x.escAcross ? ` <span class="muted">(${x.escAcross} later shift)</span>` : ''}</td><td class="num">${isFinite(x.carriedAvg) ? x.carriedAvg.toFixed(1) : '—'} <span class="muted">avg</span></td>
      <td>${isFinite(x.handoverPct) ? progressRow({label:'', pct:x.handoverPct, goal:95, sub:`${x.handovers} changes${isFinite(x.lateAvg) ? ` · ${Math.round(x.lateAvg)} min after` : ''}`}) : '<span class="muted">none in period</span>'}</td><td class="num">${isFinite(x.pendingAvg) ? x.pendingAvg.toFixed(1) : '—'}</td></tr>`).join('')}</tbody></table>
    <p class="muted" style="margin:0;padding:10px 16px 14px;font-size:12px">Carried over: incidents still open when the shift ended. Pending tasks: response actions handed to the next shift. "Later shift" escalations were raised by a different shift from the one the incident was opened in.</p></div>
    <div class="grid" style="margin-top:16px">
      <div class="card span-6"><div class="card-h"><h2>Incidents opened by day and shift</h2></div><div class="card-b">
        <table class="an-matrix an-days"><thead><tr><th></th>${order.map(k => `<th>${esc(shiftLabel(k))}<br><span class="muted mono">${shiftWindow(k)}</span></th>`).join('')}</tr></thead><tbody>${dayStarts.map(d => `<tr><th>${new Date(d).toLocaleDateString([], {weekday:'short', day:'numeric'})}</th>${order.map(k => { const c = cell(d, k); return `<td><button class="hc h${c.length ? Math.min(5, 1 + Math.floor(c.length / max * 4.999)) : 0}" ${drill(`day-${d}-${k}`, `${shiftLabel(k)}, ${new Date(d).toLocaleDateString([], {weekday:'long', day:'numeric', month:'short'})}`, c)} data-tip="${c.length} opened">${c.length || ''}</button></td>`; }).join('')}</tr>`).join('')}</tbody></table>
      </div></div>
      <div class="card span-6"><div class="card-h"><h2>Carried over at each shift change</h2></div><div class="card-b">${hs.length ? `<div class="chart">${lineChart({labels:hs.map(h => bucketLabel(h.t, HR)), height:200, series:[{name:'Carried over', color:'var(--series-1)', values:hs.map(h => h.carried)}, {name:'Pending tasks', color:'var(--series-2)', values:hs.map(h => h.pendingTasks)}],
        tips:hs.map(h => `${new Date(h.t).toLocaleString([], {weekday:'short', hour:'2-digit', minute:'2-digit'})} · ${shiftLabel(h.from)} → ${shiftLabel(h.to)}\nCarried over: ${h.carried}\nPending tasks: ${h.pendingTasks}\n${h.signed ? `Signed by ${h.by}` : 'Not signed'}`), aria:'Incidents carried over at each shift change'})}</div><div class="legend"><span style="--c:var(--series-1)"><i></i>Carried over</span><span style="--c:var(--series-2)"><i></i>Pending tasks</span></div>` : '<div class="empty">No shift changes in this period.</div>'}</div></div>
      <div class="card span-12"><div class="card-h"><h2>Handover log</h2><span class="muted">${hs.filter(h => h.signed).length} of ${hs.length} signed${anCanPeople() ? '' : ' · names hidden for your role'}</span></div>
        <div class="tbl-wrap" style="max-height:340px"><table class="tbl"><thead><tr><th>Shift change</th><th>From → to</th><th>Signed by</th><th>Status</th><th class="num">Carried over</th><th class="num">Notes on carried</th><th class="num">Pending tasks</th></tr></thead><tbody>${hs.slice().reverse().map(h => `<tr>
          <td class="mono" style="white-space:nowrap">${new Date(h.t).toLocaleString([], {weekday:'short', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:!prefs.h24})}</td><td>${esc(shiftLabel(h.from))} → ${esc(shiftLabel(h.to))}</td><td>${anCanPeople() ? esc(h.by || '—') : '<span class="muted">hidden</span>'}</td>
          <td>${h.signed ? (h.lateMin > 30 ? `<span style="color:var(--high)">Signed ${h.lateMin} min late</span>` : 'Signed') : '<span style="color:var(--crit)">Not signed</span>'}${h.source === 'log' ? ' <span class="chip">log</span>' : ''}</td>
          <td class="num">${h.carried}</td><td class="num">${h.signed ? h.notesPct + '%' : '—'}</td><td class="num">${h.pendingTasks}</td></tr>`).join('') || '<tr><td colspan="7"><div class="empty">No shift changes in this period.</div></td></tr>'}</tbody></table></div></div>
    </div>`;
}

/* ---------- Page */
function renderAnalytics(){
  anDrillSets = {};
  const f = anFilter;
  if (!anCanPeople()){ f.analyst = 'all'; if (anTab === 'team' && !me().analyst) anTab = 'ops'; }
  if (f.analyst !== 'all' && !rosterById[f.analyst]) f.analyst = 'all';
  const w = anWindow(f.range), recs = anRecords().filter(r => anMatch(r, f));
  const body = anTab === 'team' ? anTeam(recs, w) : anTab === 'workload' ? anWorkload(recs, w) : anTab === 'shifts' ? anShifts(recs, w) : anOps(recs, w);
  const v = $('#view-analytics'), sc = $('#content').scrollTop;
  v.innerHTML = `
    <div class="perm-note">${ICON.lock}<span><b style="color:var(--fg)">Simulated metrics.</b> Calculated from 14 days of sample incident history plus the sample incidents on screen. Nothing here describes real people's performance.</span></div>
    <div class="seg an-tabs" role="tablist" aria-label="Analytics area">${Object.entries(AN_TABS).map(([k, l]) => `<button role="tab" data-ant="${k}" aria-selected="${anTab === k}" aria-pressed="${anTab === k}">${l}</button>`).join('')}</div>
    ${anFilterBar()}
    <div class="an-body">${body}</div>`;
  const on = (sel, ev, fn) => { const el = $(sel, v); if (el) el.addEventListener(ev, fn); };
  $$('[data-ant]', v).forEach(b => b.addEventListener('click', () => { anTab = b.dataset.ant; renderAnalytics(); }));
  $$('[data-anr]', v).forEach(b => b.addEventListener('click', () => { f.range = b.dataset.anr; renderAnalytics(); }));
  [['#anAnalyst', 'analyst'], ['#anTeam', 'team'], ['#anShift', 'shift'], ['#anSev', 'sev'], ['#anStatus', 'status']].forEach(([id, k]) => on(id, 'change', e => { f[k] = e.target.value; if (k === 'analyst' && f.analyst !== 'all') anTab = 'team'; renderAnalytics(); }));
  on('#anReset', 'click', () => { Object.assign(f, AN_DEFAULT); renderAnalytics(); });
  on('#anSort', 'change', e => { anSort = e.target.value; renderAnalytics(); });
  on('#anClearPerson', 'click', () => { f.analyst = 'all'; renderAnalytics(); });
  $$('[data-an-person]', v).forEach(b => b.addEventListener('click', () => { f.analyst = b.dataset.anPerson; renderAnalytics(); $('#content').scrollTop = 0; }));
  $$('[data-drill]', v).forEach(b => b.addEventListener('click', () => anOpenDrill(b.dataset.drill)));
  $$('[data-actk]', v).forEach(b => b.addEventListener('click', () => { anActKind = b.dataset.actk; renderAnalytics(); }));
  on('#anCsv', 'click', () => anExport(false));
  on('#anCopy', 'click', () => anExport(true));
  $('#content').scrollTop = sc;
}
function anOpenDrill(key){
  const d = anDrillSets[key]; if (!d) return;
  drawerInc = null; $('#drawer').dataset.forInc = '';
  $('#drawer').innerHTML = `<div class="drawer-h"><div style="flex:1"><span class="muted" style="font-size:12px">Analytics · ${d.recs.length} incident${d.recs.length === 1 ? '' : 's'}</span><h2>${esc(d.title)}</h2></div><button class="icon-btn" data-close aria-label="Close">${ICON.x}</button></div>
    <div class="drawer-b">${anRecTable(d.recs.slice().sort((a, b) => b.created - a.created).slice(0, 200))}<p class="muted" style="font-size:12px;margin:0">IDs starting with H- are closed sample history records; the others open the incident.</p></div>`;
  $('#drawer [data-close]').addEventListener('click', closeDrawer);
  $('#drawer').classList.add('open'); $('#scrim').classList.add('on');
}
function anExport(copy){
  if (!anReport) return;
  const f = anFilter, r = Object.assign({period:AN_RANGES[f.range]}, anReport, {title:'Analytics: ' + anReport.title});
  r.kpis = [['Filters', `analyst ${f.analyst === 'all' ? 'all' : anName(f.analyst)}; team ${f.team}; shift ${f.shift}; severity ${f.sev}; status ${f.status}`], ...r.kpis];
  const csv = reportCSV(r), filename = `watchfloor-analytics-${anTab}-${f.range}-${new Date().toISOString().slice(0, 10)}.csv`;
  logAudit(`Exported analytics (${AN_TABS[anTab]}, ${AN_RANGES[f.range]})`, null, 'access');
  if (copy) return copyText(csv, `${AN_TABS[anTab]} as CSV`);
  if (repDownloads){ repDownloads.save({filename, data:'﻿' + csv}).then(() => toast('CSV saved', filename, 'var(--st-available)')).catch(e => { if (e && e.code !== 'declined') toast('Download unavailable', 'Use Copy CSV instead.', 'var(--crit)'); }); return; }
  try {
    const url = URL.createObjectURL(new Blob(['﻿' + csv], {type:'text/csv;charset=utf-8'})), a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('CSV saved', filename, 'var(--st-available)');
  } catch(e){ toast('Download failed', 'Use Copy CSV instead.', 'var(--crit)'); }
}
