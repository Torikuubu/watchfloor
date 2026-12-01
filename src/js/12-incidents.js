/* =========================================================
   Incidents
   ========================================================= */
const incFilter = {q:'', sev:'all', status:'open', who:'any', tactic:'all', age:'any', help:false, sort:'severity', dir:1};
function renderIncidents(full){
  const root = $('#view-incidents');
  if (!root.dataset.built){
    root.dataset.built = '1';
    root.innerHTML = `
      <div class="toolbar">
        <label class="search" style="margin:0;max-width:320px;flex:1 1 220px;display:flex" for="incSearch"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="incSearch" placeholder="Filter by ID, title, host, IP or rule"></label>
        <div class="seg" id="incSev">${['all','critical','high','medium','low'].map(s => `<button data-v="${s}">${s === 'all' ? 'All' : SEV_LABEL[s]}</button>`).join('')}</div>
        <select class="select" id="incStatus" aria-label="Status filter">
          <option value="open">Open</option><option value="all">All statuses</option><option value="breached">SLA breached</option><option value="closed">Closed</option>
          ${Object.entries(STATUS).map(([k,v]) => `<option value="${k}">${v}</option>`).join('')}
        </select>
        <select class="select" id="incWho" aria-label="Assignee filter"></select>
        <select class="select" id="incTactic" aria-label="MITRE tactic filter"><option value="all">All tactics</option>${[...new Set(TPL.map(t => t.tactic))].sort().map(t => `<option>${esc(t)}</option>`).join('')}</select>
        <select class="select" id="incAge" aria-label="Opened within"><option value="any">Opened any time</option><option value="60">Opened in the last hour</option><option value="240">Opened in the last 4 hours</option><option value="1440">Opened in the last 24 hours</option></select>
        <label class="chk"><input type="checkbox" id="incHelp">Help requested</label>
        <button class="btn primary" id="newIncBtn" style="margin-left:auto">${ICON.plus}New incident</button>
      </div>
      <div class="fmeta" id="incMeta"></div>
      <div class="card"><div class="tbl-wrap" id="incTableWrap"></div></div>`;
    $('#incSearch').addEventListener('input', e => { incFilter.q = e.target.value.trim().toLowerCase(); incRows(); });
    $('#incSev').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; incFilter.sev = b.dataset.v; incRows(); });
    $('#incStatus').addEventListener('change', e => { incFilter.status = e.target.value; incRows(); });
    $('#incWho').addEventListener('change', e => { incFilter.who = e.target.value; incRows(); });
    $('#incTactic').addEventListener('change', e => { incFilter.tactic = e.target.value; incRows(); });
    $('#incAge').addEventListener('change', e => { incFilter.age = e.target.value; incRows(); });
    $('#incHelp').addEventListener('change', e => { incFilter.help = e.target.checked; incRows(); });
    $('#newIncBtn').addEventListener('click', openNewIncident);
  }
  $('#incSearch').value = incFilter.q;
  $('#newIncBtn').disabled = !can('incidents.create');
  $('#newIncBtn').title = can('incidents.create') ? '' : 'Your role cannot create incidents';
  $('#incStatus').value = incFilter.status;
  $('#incWho').innerHTML = `<option value="any">Anyone</option><option value="none">Unassigned</option>` + ANALYSTS.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('');
  $('#incWho').value = incFilter.who;
  $('#incTactic').value = incFilter.tactic;
  $('#incAge').value = incFilter.age;
  $('#incHelp').checked = incFilter.help;
  incRows();
}
function incRows(){
  $$('#incSev button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === incFilter.sev));
  const f = incFilter;
  let rows = incidents.filter(i =>
    (f.sev === 'all' || i.severity === f.sev) &&
    (f.status === 'all' || (f.status === 'open' ? isOpen(i) : f.status === 'closed' ? !isOpen(i) : f.status === 'breached' ? slaBreached(i) : i.status === f.status)) &&
    (f.who === 'any' || (f.who === 'none' ? !i.assignee : i.assignee === f.who)) &&
    (f.tactic === 'all' || i.tactic === f.tactic) &&
    (f.age === 'any' || now() - i.created <= +f.age * MIN) &&
    (!f.help || i.help) &&
    (!f.q || [i.id, i.title, i.host, i.ip, String(i.rule), i.tech, i.tactic].join(' ').toLowerCase().includes(f.q)));
  const keys = {
    severity: i => sevSortKey(i),
    age: i => i.created,
    sla: i => isOpen(i) ? slaDue(i) : Infinity,
    id: i => i.id,
  };
  const k = keys[f.sort];
  const active = f.q || f.sev !== 'all' || f.status !== 'open' || f.who !== 'any' || f.tactic !== 'all' || f.age !== 'any' || f.help;
  $('#incMeta').innerHTML = fmeta(rows.length, incidents.length, 'incidents', active, 'inc');
  rows.sort((a,b) => (k(a) > k(b) ? 1 : k(a) < k(b) ? -1 : 0) * f.dir);
  const th = (key, label) => `<th><button data-sort="${key}">${label}${f.sort === key ? (f.dir > 0 ? ICON.up : ICON.down) : ''}</button></th>`;
  $('#incTableWrap').innerHTML = `<table class="tbl">
    <thead><tr>${th('id','ID')}<th>Incident</th>${th('severity','Severity')}<th data-tip="Severity combined with how critical the asset is">Priority</th><th>Status</th><th>Assignee</th><th>Rule</th><th>MITRE</th>${th('age','Opened')}${th('sla','SLA')}</tr></thead>
    <tbody>${rows.length ? rows.map(i => `
      <tr class="row" data-inc="${i.id}" style="--stripe:${sevColor(i.severity)}" tabindex="0">
        <td class="mono">${i.id}</td>
        <td><div class="title">${esc(i.title)}${i.help ? ` <span class="st st-help" style="margin-left:6px">Help</span>` : ''}</div><div class="sub mono">${esc(i.host)} · ${esc(i.ip)}</div></td>
        <td>${sevPill(i.severity)}</td>
        <td><span class="chip prio-${i.priority}">${i.priority}</span></td>
        <td>${statusTag(i.status)}</td>
        <td>${whoCell(i.assignee)}</td>
        <td class="mono">${i.rule} <span class="muted">· L${i.level}</span></td>
        <td><span class="chip mono" title="${esc(i.techName)}">${i.tech}</span></td>
        <td class="mono" style="white-space:nowrap">${fmtClock(i.created)}<div class="sub">${fmtDur(now() - i.created)} ago</div></td>
        <td>${slaCell(i)}</td>
      </tr>`).join('') : `<tr><td colspan="9"><div class="empty">No incidents match these filters.</div></td></tr>`}
    </tbody></table>`.replace('<td colspan="9">', '<td colspan="10">');
  $$('#incTableWrap th button').forEach(b => b.addEventListener('click', () => {
    if (f.sort === b.dataset.sort) f.dir *= -1; else { f.sort = b.dataset.sort; f.dir = 1; }
    incRows();
  }));
}

/* ---------- incident drawer */
let drawerInc = null;
function openDrawer(id){
  if (!incidents.some(x => x.id === id)){ toast(`${id} is not in the current data`, 'It came from an earlier sample session that has since been reset.', 'var(--med)'); return; }
  drawerInc = id;
  renderDrawer();
  $('#drawer').classList.add('open');
  $('#scrim').classList.add('on');
  setTimeout(() => { const c = $('#drawer .icon-btn'); if (c) c.focus(); }, 60);
}
function closeDrawer(){
  drawerInc = null;
  $('#drawer').classList.remove('open');
  $('#scrim').classList.remove('on');
}
function renderDrawer(){
  const i = incidents.find(x => x.id === drawerInc);
  if (!i) return;
  const a = i.assignee ? analystById[i.assignee] : null;
  const cA = can('incidents.assign'), cU = can('incidents.update'), cC = can('incidents.close');
  const missing = [!cA && 'reassign it', !cU && 'update it', !cC && 'close it'].filter(Boolean);
  const pb = playbookFor(i), pr = pbProgress(i);
  const prevBody = $('#drawer .drawer-b'), keepScroll = prevBody && $('#drawer').dataset.forInc === i.id ? prevBody.scrollTop : 0;
  $('#drawer').innerHTML = `
    <div class="drawer-h">
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="mono muted">${i.id}</span>${sevPill(i.severity)}<span class="chip prio-${i.priority}">${i.priority}</span>${statusTag(i.status)}</div>
        <h2>${esc(i.title)}</h2>
        <div><button class="btn primary sm" id="dOpenCase">Open investigation ${ICON.arrow}</button></div>
      </div>
      <button class="icon-btn" data-close aria-label="Close details">${ICON.x}</button>
    </div>
    <div class="drawer-b">
      ${i.help ? `<div class="help-banner">${ICON.hand}<span>${a ? esc(a.name.split(' ')[0]) : 'The analyst'} asked for help on this incident.</span></div>` : ''}
      <div>${slaCell(i)}<div class="muted" style="font-size:12px;margin-top:4px">Resolve-by target ${fmtClock(slaDue(i))} (${SEV_LABEL[i.severity]}: ${fmtDur(prefs.sla[i.severity]*MIN)})</div></div>
      ${missing.length ? `<div class="perm-note">${ICON.lock}<span>Your role (${esc(roleOf(me()).name)}) can view this incident but can't ${missing.join(', ')}.</span></div>` : ''}
      <div class="actions-row">
        <select class="select" id="dAssign" aria-label="Assignee" ${cA ? '' : 'disabled'}><option value="">Unassigned</option>${ANALYSTS.map(x => `<option value="${x.id}" ${x.id === i.assignee ? 'selected' : ''}>${esc(x.name)} · ${x.tier}${x.presence === 'away' ? ' (away)' : ''}</option>`).join('')}</select>
        <select class="select" id="dStatus" aria-label="Status" ${cU ? '' : 'disabled'}>${Object.entries(STATUS).map(([k,v]) => `<option value="${k}" ${k === i.status ? 'selected' : ''} ${!cC && (k === 'resolved' || k === 'false_positive') && k !== i.status ? 'disabled' : ''}>${v}</option>`).join('')}</select>
        <button class="btn" id="dHelp" ${cU ? '' : 'disabled'}>${ICON.hand}${i.help ? 'Clear help request' : 'Request help'}</button>
        ${a && can('floor.view') ? `<button class="btn" id="dLocate">${ICON.pin}Show on floor</button>` : ''}
      </div>
      <p style="margin:0;max-width:62ch">${esc(i.story || i.desc)}</p>
      ${pb ? `<div><div class="sec-h" style="display:flex;gap:8px;align-items:center">Playbook · ${esc(pb.name)}<span style="margin-left:auto;text-transform:none;letter-spacing:0;font-weight:500">${pr.done} of ${pr.total} done</span></div>
        <div class="progress" style="margin-bottom:10px"><i style="width:${pr.pct}%"></i></div>
        <ul class="steps">${pb.steps.map(s => { const d = (i.done || []).includes(s.id); return `<li class="${d ? 'done' : ''}"><input type="checkbox" data-step="${s.id}" id="step-${s.id}" ${d ? 'checked' : ''} ${cU && isOpen(i) ? '' : 'disabled'}><span class="ph">${esc(s.phase)}</span><label class="txt" for="step-${s.id}">${esc(s.text)}</label></li>`; }).join('')}</ul></div>` : ''}
      <div class="dl">
        <div><span>Host (agent)</span><b class="mono">${esc(i.host)}</b></div>
        <div><span>Source IP</span><b class="mono">${esc(i.ip)}</b></div>
        <div><span>Wazuh rule</span><b class="mono">${i.rule} · level ${i.level}</b></div>
        <div><span>Rule groups</span><b>${esc(i.groups)}</b></div>
        <div><span>MITRE ATT&amp;CK</span><b>${i.tech} · ${esc(i.techName)}</b></div>
        <div><span>Tactic</span><b>${esc(i.tactic)}</b></div>
        <div><span>Opened</span><b>${fmtClock(i.created)} · ${fmtDur(now() - i.created)} ago</b></div>
        <div><span>Related alerts</span><b>${i.alertCount}</b></div>
      </div>
      <div><div class="sec-h">Related alerts</div><div class="alerts-mini">${i.alerts.map(x => `<div><span class="muted">${fmtClockS(x.t)}</span><span>rule ${x.rule}</span><span>${esc(x.agent)}</span><span>${esc(x.ip)}</span></div>`).join('')}</div></div>
      <div><div class="sec-h">Timeline</div><ul class="timeline">${[...i.timeline, ...i.notes.map(n => ({t:n.t, text:`Note: ${n.text}`, c:'var(--muted)'}))].sort((p,q) => p.t - q.t).map(e => `<li style="--c:${e.c}"><span class="t">${fmtClock(e.t)}</span><span class="m"></span><span>${esc(e.text)}</span></li>`).join('')}</ul></div>
      <div class="field"><label for="dNote">Add a note</label><textarea class="input" id="dNote" placeholder="What did you check? What is the next step?" ${cU ? '' : 'disabled'}></textarea><div><button class="btn primary sm" id="dAddNote" ${cU ? '' : 'disabled'}>Add note</button></div></div>
    </div>`;
  $('#drawer').dataset.forInc = i.id;
  $('#drawer .drawer-b').scrollTop = keepScroll;
  $$('#drawer [data-step]').forEach(cb => cb.addEventListener('change', () => {
    const s = pb.steps.find(x => x.id === cb.dataset.step); if (!s || !can('incidents.update')) return;
    i.done = i.done || [];
    if (cb.checked){ if (!i.done.includes(s.id)) i.done.push(s.id); i.timeline.push({t:now(), text:`Playbook step done: ${s.text}`, c:'var(--st-available)'}); }
    else { i.done = i.done.filter(x => x !== s.id); i.timeline.push({t:now(), text:`Playbook step reopened: ${s.text}`, c:'var(--faint)'}); }
    i.updated = now(); renderDrawer();
  }));
  $('#drawer [data-close]').addEventListener('click', closeDrawer);
  $('#dAssign').addEventListener('change', e => { assign(i, e.target.value || null, meName()); renderDrawer(); });
  $('#dStatus').addEventListener('change', e => {
    const v = e.target.value;
    if (v === 'resolved' || v === 'false_positive'){ openCase(i.id, true); return; } // closing needs a reason and lessons learned
    setStatus(i, v, meName()); renderDrawer();
  });
  $('#dOpenCase').addEventListener('click', () => openCase(i.id));
  $('#dHelp').addEventListener('click', () => { setHelp(i, !i.help); renderDrawer(); });
  const loc = $('#dLocate'); if (loc) loc.addEventListener('click', () => { closeDrawer(); selectDesk(a.desk, true); go('floor'); });
  $('#dAddNote').addEventListener('click', () => {
    const v = cleanText($('#dNote').value, 2000, true); if (!v) return;
    i.notes.push({t:now(), text:v, by:meName()}); i.updated = now(); i.userTouched = true; saveWorld(); renderDrawer(); toast('Note added', i.id, 'var(--accent)');
  });
}
function openNewIncident(pre){
  pre = pre && typeof pre === 'object' && !(pre instanceof Event) ? pre : {};
  if (!can('incidents.create')) return;
  drawerInc = null; $('#drawer').dataset.forInc = '';
  $('#drawer').innerHTML = `
    <div class="drawer-h"><div style="flex:1"><span class="muted" style="font-size:12px">Manual case</span><h2>New incident</h2></div><button class="icon-btn" data-close aria-label="Close">${ICON.x}</button></div>
    <form class="drawer-b" id="newIncForm">
      <div class="field"><label for="niType">What happened</label><select class="select" id="niType">${TPL.map((t,k) => `<option value="${k}">${esc(t.title)}</option>`).join('')}</select></div>
      <div class="field"><label for="niSev">Severity</label><select class="select" id="niSev">${Object.keys(SEV_LABEL).map(s => `<option value="${s}">${SEV_LABEL[s]}</option>`).join('')}</select></div>
      <div class="field"><label for="niHost">Affected host</label><select class="select" id="niHost">${HOSTS.map(h => `<option>${h}</option>`).join('')}</select></div>
      <div class="field"><label for="niWho">Assign to</label><select class="select" id="niWho" ${can('incidents.assign') ? '' : 'disabled'}><option value="">Leave unassigned</option>${ANALYSTS.map(x => `<option value="${x.id}">${esc(x.name)} · ${x.tier}</option>`).join('')}</select></div>
      <div><button class="btn primary" type="submit">Create incident</button></div>
    </form>`;
  $('#niSev').value = TPL[0].sev;
  if (pre.host && HOSTS.includes(pre.host)) $('#niHost').value = pre.host;
  $('#niType').addEventListener('change', e => { $('#niSev').value = TPL[+e.target.value].sev; });
  $('#drawer [data-close]').addEventListener('click', closeDrawer);
  $('#newIncForm').addEventListener('submit', e => {
    e.preventDefault();
    const inc = makeIncident(+$('#niType').value, $('#niSev').value, 'new', null, now(), $('#niHost').value, '10.20.' + (1+Math.floor(Math.random()*9)) + '.' + (5+Math.floor(Math.random()*200)));
    incidents.unshift(inc);
    const who = $('#niWho').value; if (who) assign(inc, who, meName());
    if (pre.onCreate) pre.onCreate(inc);
    notify(`${inc.id} created`, inc.title, sevColor(inc.severity), inc.id);
    chatNotify(inc.severity === 'critical' || inc.severity === 'high' ? inc.severity : null, `New ${SEV_LABEL[inc.severity].toLowerCase()} incident: ${inc.title}`, `${inc.id} on ${inc.host} · created by ${meName()}`, inc.id);
    refresh(); openDrawer(inc.id);
  });
  $('#drawer').classList.add('open'); $('#scrim').classList.add('on');
}
$('#scrim').addEventListener('click', () => { closeDrawer(); $('#app').classList.remove('rail-open'); });

/* ---------- incident mutations */
function assign(i, who, by){
  if (i.assignee === who) return;
  i.assignee = who; i.updated = now();
  if (!by || by === meName()) i.userTouched = true;
  if (who){
    if (!i.ackAt) i.ackAt = now();
    if (i.status === 'new') i.status = 'triage';
    i.timeline.push({t:now(), text:`Assigned to ${analystById[who].name}`, c:'var(--accent)', by:by || meName()});
    if (prefs.notifyAssign) notify(`${i.id} assigned`, `${analystById[who].name} picked up "${i.title}"`, 'var(--accent)', i.id);
  } else i.timeline.push({t:now(), text:'Unassigned', c:'var(--faint)', by:by || meName()});
  refresh();
}
function setStatus(i, s, by){
  if (i.status === s) return;
  i.status = s; i.updated = now();
  if (!by || by === meName()) i.userTouched = true;
  if ((s === 'contained' || !isOpen(i)) && !i.respondAt) i.respondAt = now();
  if (!isOpen(i)){
    i.resolvedAt = now(); i.help = false;
    // Every closed incident keeps a reason. Closing through the workspace supplies one; automated closes get a default.
    if (!i.closure) i.closure = {reason:s === 'false_positive' ? 'fp_tuning' : 'tp_contained', lessons:'', by:by || meName(), t:now()};
  } else { i.resolvedAt = null; i.closure = null; }
  i.timeline.push({t:now(), text:`Status changed to ${STATUS[s]}`, c:STATUS_COLOR[s], by:by || meName()});
  if (!isOpen(i) && prefs.notifyResolve) notify(`${i.id} closed`, i.title, 'var(--st-available)', i.id);
  refresh();
}
function setHelp(i, on){
  i.help = on; i.updated = now();
  i.timeline.push({t:now(), text: on ? 'Help requested' : 'Help request cleared', c:'var(--st-help)', by:i.assignee ? analystById[i.assignee].name : meName()});
  if (on){
    const a = i.assignee && analystById[i.assignee];
    if (prefs.notifyHelp) notify(`${a ? a.name : 'An analyst'} needs help`, `${i.id} · ${i.title}`, 'var(--st-help)', i.id);
    chatNotify('help', `${a ? a.name : 'An analyst'} needs help`, `${i.id} · ${i.title}${a ? ' · desk ' + a.desk : ''}`, i.id);
  }
  refresh();
}

