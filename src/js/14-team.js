/* =========================================================
   Team & shift: workforce management
   - Workforce summary: staffing, overload, unassigned urgent work, escalations, overdue
   - Workload balance with concrete rebalancing suggestions
   - Escalation, unassigned and overdue queues
   - People grid; each card opens an analyst profile
   ========================================================= */
const teamFilter = {q:'', role:'all', state:'all', load:'all'};
const SKILLS = {
  'Shift lead':['Incident command', 'Escalations', 'Stakeholder updates'],
  'Incident responder':['Forensics', 'Containment', 'Malware triage'],
  'SOC analyst':['Investigation', 'Log analysis', 'Phishing'],
  'Triage analyst':['Alert triage', 'Enrichment', 'Escalation'],
  'Email security':['Phishing', 'Mail flow', 'Sender reputation'],
  'Threat hunter':['Hunting', 'Threat intel', 'Detection gaps'],
  'Detection engineer':['Rule tuning', 'Detection coverage', 'Automation'],
};
const workers = () => ANALYSTS.filter(a => a.tier !== 'Lead');
const loadOf = a => openFor(a.id).length;
const ackOverdue = i => isOpen(i) && !i.ackAt && now() > i.created + prefs.ack[i.severity] * MIN;

// Best person for an incident: at their desk, fewest open incidents, experienced enough for the severity.
function bestAvailable(i){
  const senior = i.severity === 'critical' || i.severity === 'high';
  return workers().filter(a => a.presence === 'online' && (!senior || a.tier !== 'L1'))
    .sort((p, q) => loadOf(p) - loadOf(q) || (p.tier === 'L1') - (q.tier === 'L1'))[0] || null;
}
function workforce(){
  const ws = workers(), online = ws.filter(a => a.presence === 'online');
  const loads = ws.map(a => ({a, n:loadOf(a)}));
  const over = loads.filter(x => x.n > prefs.capacity);
  const idle = loads.filter(x => x.n === 0 && x.a.presence === 'online');
  const onlineLoads = loads.filter(x => x.a.presence === 'online').map(x => x.n);
  const spread = onlineLoads.length ? Math.max(...onlineLoads) - Math.min(...onlineLoads) : 0;
  const open = incidents.filter(isOpen);
  const unassignedUrgent = open.filter(i => !i.assignee && (i.priority === 'P1' || i.priority === 'P2')).sort((p, q) => p.created - q.created);
  const escalations = open.filter(i => i.help || i.escalation).sort((p, q) => sevSortKey(p) - sevSortKey(q));
  const overdue = [
    ...open.filter(slaBreached).map(i => ({i, why:'Past resolve target', late:now() - slaDue(i)})),
    ...open.filter(i => ackOverdue(i) && !slaBreached(i)).map(i => ({i, why:'Not picked up in time', late:now() - (i.created + prefs.ack[i.severity] * MIN)})),
  ].sort((p, q) => q.late - p.late);
  // Rebalancing: move the lowest-priority open incident from the busiest person to the least busy person at their desk.
  const suggestions = [];
  const sorted = loads.filter(x => x.a.presence === 'online').sort((p, q) => q.n - p.n);
  const donors = sorted.filter(x => x.n >= Math.max(2, prefs.capacity - 1));
  const takers = [...sorted].reverse().filter(x => x.n === 0);
  donors.forEach((d, k) => {
    const t = takers[k]; if (!t) return;
    const pick = openFor(d.a.id).filter(i => !i.help && i.status !== 'contained').sort((p, q) => sevSortKey(q) - sevSortKey(p))[0];
    if (pick) suggestions.push({from:d.a, to:t.a, inc:pick});
  });
  return {ws, online, loads, over, idle, spread, unassignedUrgent, escalations, overdue, suggestions,
    imbalanced:(over.length > 0 && idle.length > 0) || spread >= 3};
}

function renderTeam(){
  const root = $('#view-team');
  if (!root.dataset.built){
    root.dataset.built = '1';
    root.innerHTML = `<div class="kpis" id="teamKpis"></div>
      <div class="grid" id="wfPanels"></div>
      <div class="toolbar" style="margin-top:4px">
        <h2 style="font-size:15px;margin-right:auto">People on ${esc(prefs.shiftName)}</h2>
        <label class="search" style="margin:0;max-width:280px;flex:1 1 200px;display:flex" for="teamSearch"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="teamSearch" placeholder="Find a person by name or desk" autocomplete="off"></label>
        <select class="select" id="teamRole" aria-label="Role filter"><option value="all">All roles</option>${[...new Set(ANALYSTS.map(a => a.role))].sort().map(r => `<option>${esc(r)}</option>`).join('')}</select>
        <select class="select" id="teamState" aria-label="State filter"><option value="all">Any state</option>${STATE_ORDER.filter(s => s !== 'empty').map(s => `<option value="${s}">${STATE[s].label}</option>`).join('')}</select>
        <select class="select" id="teamLoad" aria-label="Workload filter"><option value="all">Any workload</option><option value="over">Over capacity</option><option value="full">At capacity</option><option value="idle">Nothing open</option></select>
      </div>
      <div class="fmeta" id="teamMeta"></div>
      <div class="team-grid" id="teamGrid"></div>`;
    $('#teamSearch').addEventListener('input', e => { teamFilter.q = e.target.value.trim().toLowerCase(); teamRows(); });
    $('#teamRole').addEventListener('change', e => { teamFilter.role = e.target.value; teamRows(); });
    $('#teamState').addEventListener('change', e => { teamFilter.state = e.target.value; teamRows(); });
    $('#teamLoad').addEventListener('change', e => { teamFilter.load = e.target.value; teamRows(); });
    root.addEventListener('click', e => {
      const p = e.target.closest('[data-profile]'); if (p && !e.target.closest('button:not([data-profile])')){ openProfile(p.dataset.profile); return; }
      const mv = e.target.closest('[data-move]');
      if (mv){ const [incId, to] = mv.dataset.move.split('|'); const i = incidents.find(x => x.id === incId); if (i && can('incidents.assign')){ assign(i, to, meName()); toast('Reassigned', `${i.id} → ${analystById[to].name}`, 'var(--st-available)'); teamRows(); } return; }
      const ba = e.target.closest('[data-best]');
      if (ba){ const i = incidents.find(x => x.id === ba.dataset.best), b = i && bestAvailable(i); if (i && b && can('incidents.assign')){ assign(i, b.id, meName()); toast('Assigned', `${i.id} → ${b.name}`, 'var(--st-available)'); teamRows(); } return; }
      const lf = e.target.closest('[data-tload]'); // summary cards that filter the people grid if (lf){ teamFilter.load = teamFilter.load === lf.dataset.tload ? 'all' : lf.dataset.tload; $('#teamLoad').value = teamFilter.load; teamRows(); $('#teamGrid').scrollIntoView({block:'start', behavior:'smooth'}); }
    });
    root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('article[data-profile]')) openProfile(e.target.dataset.profile); });
  }
  $('#teamSearch').value = teamFilter.q; $('#teamRole').value = teamFilter.role; $('#teamState').value = teamFilter.state; $('#teamLoad').value = teamFilter.load;
  teamRows();
}

function teamRows(){
  const sod = startOfDay(), f = teamFilter, W = workforce(), cA = can('incidents.assign');
  const loadOk = a => { const n = loadOf(a); return f.load === 'all' || (f.load === 'over' ? n > prefs.capacity : f.load === 'full' ? n === prefs.capacity : n === 0); };
  const order = a => STATE_ORDER.indexOf(analystState(a));
  const list = ANALYSTS.filter(a => (f.role === 'all' || a.role === f.role) && (f.state === 'all' || analystState(a) === f.state) && loadOk(a) && (!f.q || [a.name, a.desk, a.tier, a.role].join(' ').toLowerCase().includes(f.q))).sort((p, q) => order(p) - order(q) || loadOf(q) - loadOf(p));

  $('#teamKpis').innerHTML = [
    kpiBtn('', 'data-tload="all"', 'On shift', `${W.online.length + (analystById.a0.presence === 'online' ? 1 : 0)}<span class="muted" style="font-size:16px"> / ${ANALYSTS.length}</span>`, `${ANALYSTS.filter(a => a.presence === 'away').length} away from desk`, 'Show everyone'),
    kpiBtn(W.over.length ? 'bad' : '', 'data-tload="over"', 'Over capacity', W.over.length, W.over.length ? W.over.map(x => x.a.name.split(' ')[0]).join(', ') : `no one above ${prefs.capacity} open`, 'Show people over capacity'),
    kpiBtn(W.unassignedUrgent.length ? 'bad' : '', J('incidents', {who:'none', status:'open'}), 'Unassigned P1 and P2', W.unassignedUrgent.length, W.unassignedUrgent.length ? `oldest waiting ${fmtDur(now() - W.unassignedUrgent[0].created)}` : 'all urgent work has an owner', 'Show unassigned incidents'),
    kpiBtn(W.escalations.length ? 'warn' : '', J('incidents', {help:true, status:'open'}), 'Escalations open', W.escalations.length, `${W.escalations.filter(i => i.help).length} help request${W.escalations.filter(i => i.help).length === 1 ? '' : 's'}`, 'Show incidents with help requests'),
    kpiBtn(W.overdue.length ? 'bad' : '', J('incidents', {status:'breached'}), 'Overdue', W.overdue.length, 'past target or not picked up', 'Show incidents past their target'),
  ].join('');

  const incLine = (i, extra) => `<button class="item" data-inc="${i.id}" style="padding:8px 0"><span class="chip prio-${i.priority}">${i.priority}</span><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · ${extra}</span></span></button>`;
  const maxLoad = Math.max(prefs.capacity + 1, ...W.loads.map(x => x.n));
  $('#wfPanels').innerHTML = `
    <div class="card span-6">
      <div class="card-h"><h2>Workload balance</h2><span class="muted">open incidents per analyst</span>
        <div class="right"><span class="stat-word ${W.imbalanced ? 's-warning' : 's-good'}">${W.imbalanced ? 'Uneven' : 'Balanced'}</span></div></div>
      <div class="card-b">
        <div class="legend" style="margin-bottom:8px"><span style="--c:var(--series-1)"><i></i>Open incidents</span><span style="--c:var(--fg)"><i class="tick"></i>Capacity (${prefs.capacity})</span><span class="muted">Away people are greyed out</span></div>
        ${hbars(W.loads.sort((p, q) => q.n - p.n).map(({a, n}) => ({label:a.name, value:n, cap:prefs.capacity,
          cls:(n > prefs.capacity ? 'over' : n === prefs.capacity ? 'full' : '') + (a.presence === 'away' ? ' away' : ''),
          valueText:`${n}${a.presence === 'away' ? ' · away' : ''}`, tip:`${a.name} · ${a.role}\n${n} open · capacity ${prefs.capacity}\nClick for their profile`, attrs:`data-profile="${a.id}"`})))}
        ${W.suggestions.length ? `<div class="sec-h" style="margin-top:14px">Suggested moves</div><div class="list">${W.suggestions.map(s => `<div class="item" style="cursor:default"><span class="grow"><span class="title">Move ${s.inc.id} (${s.inc.priority}) from ${esc(s.from.name.split(' ')[0])} to ${esc(s.to.name.split(' ')[0])}</span><span class="sub">${esc(s.inc.title)} · ${esc(s.to.name)} has nothing open</span></span><button class="btn sm" data-move="${s.inc.id}|${s.to.id}" ${cA ? '' : 'disabled title="Your role cannot reassign incidents"'}>Move</button></div>`).join('')}</div>` : `<p class="muted" style="margin:12px 0 0;font-size:12.5px">No moves suggested: spread between busiest and least busy is ${W.spread}.</p>`}
      </div></div>
    <div class="card span-6">
      <div class="card-h"><h2>Escalations needing attention</h2><span class="muted">help requests and escalated incidents</span></div>
      <div class="card-b"><div class="list">${W.escalations.slice(0, 6).map(i => { const o = i.assignee && analystById[i.assignee], e = i.escalation && analystById[i.escalation]; return incLine(i, `${o ? esc(o.name) : 'unassigned'}${e ? ' → escalated to ' + esc(e.name) : ''}${i.help ? ' · <b style="color:var(--st-help)">help requested</b>' : ''}`); }).join('') || '<div class="empty" style="padding:14px">No open escalations.</div>'}</div></div></div>
    <div class="card span-6">
      <div class="card-h"><h2>Unassigned P1 and P2</h2><span class="muted">oldest first</span></div>
      <div class="card-b"><div class="list">${W.unassignedUrgent.map(i => { const b = bestAvailable(i); return `<div class="item" style="cursor:default"><span class="chip prio-${i.priority}">${i.priority}</span><button class="grow link-like" data-inc="${i.id}"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · waiting ${fmtDur(now() - i.created)}${ackOverdue(i) ? ' · <b style="color:var(--crit)">past pick-up target</b>' : ''}</span></button>${b ? `<button class="btn sm" data-best="${i.id}" ${cA ? '' : 'disabled title="Your role cannot assign incidents"'} data-tip="${esc(b.name)} is at their desk with ${loadOf(b)} open">Assign to ${esc(b.name.split(' ')[0])}</button>` : ''}</div>`; }).join('') || '<div class="empty" style="padding:14px">Every P1 and P2 incident has an owner.</div>'}</div></div></div>
    <div class="card span-6">
      <div class="card-h"><h2>Overdue</h2><span class="muted">past resolve target, or not picked up in time</span></div>
      <div class="card-b"><div class="list">${W.overdue.slice(0, 6).map(({i, why, late}) => incLine(i, `<b style="color:var(--crit)">${why}</b> by ${fmtDur(late)} · ${i.assignee ? esc(analystById[i.assignee].name) : 'unassigned'}`)).join('') || '<div class="empty" style="padding:14px">Nothing is overdue.</div>'}</div></div></div>`;

  $('#teamMeta').innerHTML = fmeta(list.length, ANALYSTS.length, 'people', f.q || f.role !== 'all' || f.state !== 'all' || f.load !== 'all', 'team') + (f.state !== 'all' && can('floor.view') ? ` · <button class="link-btn" ${J('floor', {state:f.state})}>Show them on the floor</button>` : '');
  $('#teamGrid').innerHTML = list.map(a => {
    const st = analystState(a), open = openFor(a.id), n = open.length;
    const oldest = open.reduce((m, i) => Math.min(m, i.created), Infinity);
    const done = incidents.filter(i => i.assignee === a.id && i.resolvedAt && i.resolvedAt >= sod).length;
    const byStatus = ['new','triage','in_progress','contained'].map(s => [s, open.filter(i => i.status === s).length]).filter(x => x[1]);
    return `<article class="acard" style="--c:${STATE[st].color}" data-profile="${a.id}" data-tip="Open ${esc(a.name)}'s profile" tabindex="0">
      <div class="top"><span class="avatar lg ring" style="--ring:${STATE[st].color}">${initials(a.name)}</span>
        <div style="min-width:0"><div class="name">${esc(a.name)}</div><div class="role">${esc(a.role)} · ${a.tier} · Desk ${a.desk}</div><div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">${statePill(st)}${n > prefs.capacity ? '<span class="st st-critical">Over capacity</span>' : n === prefs.capacity ? '<span class="st st-working">At capacity</span>' : ''}</div></div></div>
      <div class="row"><span>Workload</span><b>${n} of ${prefs.capacity}</b></div>
      <div class="meter"><i style="width:${Math.min(100, n / prefs.capacity * 100)}%;${n > prefs.capacity ? 'background:var(--crit)' : ''}"></i></div>
      <div class="row"><span>Pending</span><b>${byStatus.map(([s, k]) => `${k} ${STATUS[s].toLowerCase()}`).join(' · ') || 'nothing open'}</b></div>
      <div class="row"><span>Oldest open</span><b>${n ? fmtDur(now() - oldest) : '—'}</b></div>
      <div class="row"><span>Closed today</span><b>${done}</b></div>
      <div class="actions"><button class="btn sm" data-locate="${a.desk}">${ICON.pin}Locate</button><button class="btn sm" data-presence="${a.id}" ${presenceAttr(a)}>${a.presence === 'away' ? 'Mark at desk' : 'Mark away'}</button></div>
    </article>`; }).join('') || '<div class="empty">No one matches these filters.</div>';
}

/* ---------- analyst profile (drawer) */
function openProfile(id){
  const a = analystById[id]; if (!a) return;
  drawerInc = null; $('#drawer').dataset.forInc = '';
  const st = analystState(a), open = openFor(a.id).sort((p, q) => sevSortKey(p) - sevSortKey(q));
  const mine = incidents.filter(i => i.assignee === a.id);
  const acked = mine.filter(i => i.ackAt), closed = mine.filter(i => i.resolvedAt);
  const avg = (l, f) => l.length ? l.reduce((s, i) => s + f(i), 0) / l.length : null;
  const mtta = avg(acked, i => i.ackAt - i.created), mttr = avg(closed, i => i.resolvedAt - i.created);
  const owns = incidents.filter(i => isOpen(i) && i.escalation === a.id);
  const user = USERS.find(u => u.analyst === a.id);
  $('#drawer').innerHTML = `
    <div class="drawer-h"><div style="flex:1;min-width:0;display:flex;gap:14px;align-items:center">
      <span class="avatar lg ring" style="--ring:${STATE[st].color}">${initials(a.name)}</span>
      <div style="min-width:0"><h2>${esc(a.name)}</h2><div class="muted" style="font-size:12.5px">${esc(a.role)} · ${a.tier}${user ? ' · ' + esc(roleOf(user).name) : ''}</div><div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">${statePill(st)}${open.length > prefs.capacity ? '<span class="st st-critical">Over capacity</span>' : ''}</div></div></div>
      <button class="icon-btn" data-close aria-label="Close profile">${ICON.x}</button></div>
    <div class="drawer-b">
      <div class="dl">
        <div><span>Shift</span><b>${esc(prefs.shiftName)} · ${shiftWindow('B')}</b></div>
        <div><span>Availability</span><b>${a.presence === 'away' ? 'Away from desk' : 'At desk ' + a.desk}</b></div>
        <div><span>Workload</span><b>${open.length} of ${prefs.capacity} open</b></div>
        <div><span>Closed today</span><b>${closed.filter(i => i.resolvedAt >= startOfDay()).length}</b></div>
        <div><span>Average pick-up time</span><b>${mtta != null ? fmtDur(mtta) : '—'}</b></div>
        <div><span>Average time to resolve</span><b>${mttr != null ? fmtDur(mttr) : '—'}</b></div>
      </div>
      <div><div class="sec-h">Skills</div><div style="display:flex;flex-wrap:wrap;gap:6px">${(SKILLS[a.role] || []).map(s => `<span class="chip">${esc(s)}</span>`).join('')}</div></div>
      <div><div class="sec-h">Active assignments (${open.length})</div><div class="list">${open.map(i => `<button class="item" data-inc="${i.id}"><span class="chip prio-${i.priority}">${i.priority}</span><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · ${STATUS[i.status]} · open ${fmtDur(now() - i.created)}${slaBreached(i) ? ' · <b style="color:var(--crit)">past target</b>' : ''}${i.help ? ' · <b style="color:var(--st-help)">help requested</b>' : ''}</span></span></button>`).join('') || '<div class="empty" style="padding:14px">Nothing open.</div>'}</div></div>
      ${owns.length ? `<div><div class="sec-h">Escalations they own (${owns.length})</div><div class="list">${owns.map(i => `<button class="item" data-inc="${i.id}"><span class="chip prio-${i.priority}">${i.priority}</span><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · owner ${i.assignee ? esc(analystById[i.assignee].name) : 'unassigned'}</span></span></button>`).join('')}</div></div>` : ''}
      ${(can('analytics.people') || me().analyst === a.id) ? (act => `<div><div class="sec-h">Recent activity</div>${act.length ? `<ul class="timeline wide act-list" style="max-height:none">${act.slice(0, 6).map(e => `<li style="--c:${ACT_KIND[e.kind].c}"><span class="t mono">${fmtClock(e.t)}</span><span class="m"></span><span><span class="act-k">${ACT_KIND[e.kind].label}</span> ${esc(e.text)}</span></li>`).join('')}</ul>` : '<div class="muted" style="font-size:12.5px">Nothing recorded in the last 24 hours.</div>'}
        ${can('analytics.view') ? `<button class="link-btn" id="pfActivity">Full activity in Analytics</button>` : ''}</div>`)(anActivity(rosterById[a.id], now() - 24 * HR, now() + 1)) : ''}
      <div class="actions-row">
        ${can('floor.view') ? `<button class="btn" data-locate="${a.desk}">${ICON.pin}Show on floor</button>` : ''}
        <button class="btn" data-presence="${a.id}" ${presenceAttr(a)}>${a.presence === 'away' ? 'Mark at desk' : 'Mark away'}</button>
        <button class="btn" data-filter-who="${a.id}">All their incidents</button>
      </div>
      <p class="muted" style="margin:0;font-size:12px">Sample profile. Shift and availability come from Watchfloor's own sample data, not an HR or rota system.</p>
    </div>`;
  $('#drawer [data-close]').addEventListener('click', closeDrawer);
  const fa = $('#pfActivity'); if (fa) fa.addEventListener('click', () => { closeDrawer(); anFilter.analyst = anCanPeople() ? a.id : 'all'; anTab = 'team'; go('analytics'); });
  $('#drawer').classList.add('open'); $('#scrim').classList.add('on');
}
