
/* =========================================================
   Threat intelligence (sample)
   Indicators come from the IOCs recorded on incidents plus a small
   labelled sample feed. Sightings come from the alert stream and the
   hunting event store. Nothing is fetched from a real feed.
   ========================================================= */
const INTEL_SOURCES = {internal:'Internal investigation', abuse:'Abuse feed (sample)', partner:'Partner sharing (sample)', commercial:'Commercial feed (sample)'};
const INTEL_FEED = [
  {type:'IP address', value:'203.0.113.45', verdict:'Malicious', severity:'high', confidence:92, source:'abuse', days:12, tags:['SSH brute force', 'Botnet']},
  {type:'IP address', value:'198.51.100.77', verdict:'Malicious', severity:'high', confidence:88, source:'commercial', days:30, tags:['C2', 'Commodity botnet']},
  {type:'IP address', value:'192.0.2.77', verdict:'Suspicious', severity:'medium', confidence:61, source:'abuse', days:6, tags:['RDP scanning']},
  {type:'Domain', value:'docs-cdn-sync.example', verdict:'Malicious', severity:'high', confidence:84, source:'partner', days:4, tags:['Loader', 'Phishing']},
  {type:'Domain', value:'m365-verify-login.example', verdict:'Malicious', severity:'high', confidence:90, source:'commercial', days:2, tags:['Credential phishing']},
  {type:'Domain', value:'telemetry-update.example', verdict:'Malicious', severity:'high', confidence:79, source:'commercial', days:21, tags:['C2']},
  {type:'Domain', value:'data-sync.example', verdict:'Malicious', severity:'high', confidence:74, source:'partner', days:3, tags:['DNS tunnelling', 'Newly registered']},
  {type:'Domain', value:'invoice-portal-secure.example', verdict:'Suspicious', severity:'medium', confidence:55, source:'abuse', days:1, tags:['Phishing kit']},
  {type:'IP address', value:'198.51.100.211', verdict:'Malicious', severity:'critical', confidence:95, source:'partner', days:9, tags:['Ransomware staging']},
  {type:'URL path', value:'/wp-content/uploads/shell.php', verdict:'Suspicious', severity:'medium', confidence:58, source:'commercial', days:40, tags:['Web shell']},
  // Made-up file hashes for the sample feed (they match no real file)
  {type:'SHA-256', value:'5e0a1c7f9d24b8e63a17c0f4d92b6e85a3c1f07d64e9b2a8c5f13e70d9a46b21', verdict:'Malicious', severity:'critical', confidence:96, source:'commercial', days:14, tags:['Ransomware']},
  {type:'SHA-256', value:'c41f8e2a07b3d95e6f12a8c4b0d7e39a51f6c28b04e7d3a9f1b65c20e8d4a7f3', verdict:'Malicious', severity:'high', confidence:83, source:'partner', days:5, tags:['Credential stealer']},
  {type:'MD5', value:'9b4e2f71c0a83d56e1f7b2c9a04d68e3', verdict:'Suspicious', severity:'medium', confidence:57, source:'abuse', days:20, tags:['Packed binary']},
];
const intelState = cleanIntelState(store.get('intelState', {})) || {}; // per-viewer overrides: {value: {status, by, t, note}}
const intelLog = [];
let intelSel = null;
const INTEL_DEFAULT = {q:'', type:'all', sev:'all', source:'all', conf:0, seen:false, status:'active'};
const intelFilter = Object.assign({}, INTEL_DEFAULT);
function buildIndicators(){
  const map = new Map();
  const add = (o, extra) => {
    const key = o.type + '|' + o.value;
    let x = map.get(key);
    if (!x){ x = Object.assign({key, type:o.type, value:o.value, verdict:o.verdict || 'Suspicious', severity:o.severity || 'medium', confidence:o.confidence || 60, source:o.source || 'internal', firstSeen:o.firstSeen || now(), lastSeen:o.lastSeen || o.firstSeen || now(), tags:o.tags ? [...o.tags] : [], incidents:[], note:o.note || ''}, extra || {}); map.set(key, x); }
    return x;
  };
  INTEL_FEED.forEach(f => add(f, {firstSeen:T0 - f.days * 24 * HR, lastSeen:T0 - Math.max(1, f.days / 3) * 24 * HR}));
  incidents.forEach(i => (i.iocs || []).forEach(o => {
    const x = add({type:o.type, value:o.value, verdict:o.verdict, severity:o.verdict === 'Malicious' ? (i.severity === 'critical' ? 'critical' : 'high') : 'medium', confidence:o.verdict === 'Malicious' ? 85 : 60, source:'internal', firstSeen:o.firstSeen || i.created, lastSeen:i.updated, note:o.note, tags:[i.tactic]});
    if (!x.incidents.includes(i.id)) x.incidents.push(i.id);
    x.lastSeen = Math.max(x.lastSeen, i.updated); x.firstSeen = Math.min(x.firstSeen, o.firstSeen || i.created);
    if (!x.tags.includes(i.tactic)) x.tags.push(i.tactic);
  }));
  return [...map.values()].map(x => {
    const st = intelState[x.value];
    x.status = st ? st.status : 'active';
    x.sightings = intelSightings(x.value);
    if (x.sightings.length) x.lastSeen = Math.max(x.lastSeen, x.sightings[0].t);
    return x;
  });
}
// Where the indicator shows up in our (simulated) data: alerts and hunting events
function intelSightings(value){
  const v = String(value).toLowerCase();
  const fromAlerts = alerts.filter(a => (a.ip && a.ip === value) || (a.desc && a.desc.toLowerCase().includes(v))).map(a => ({t:a.t, host:a.agent, what:a.desc, kind:'Alert'}));
  const fromEvents = (typeof EVENTS !== 'undefined' ? EVENTS : []).filter(e => [e.dst, e.domain, e.src, e.detail].some(f => f && String(f).toLowerCase().includes(v))).map(e => ({t:e.t, host:e.host, what:`${e.type}: ${e.detail}`, kind:'Event'}));
  return [...fromAlerts, ...fromEvents].sort((a, b) => b.t - a.t);
}
const VERDICT_C = {Malicious:'var(--crit)', Compromised:'var(--crit)', 'Compromised host':'var(--crit)', Suspicious:'var(--high)', 'At risk':'var(--high)', Benign:'var(--st-available)'};
function renderIntel(){
  const all = buildIndicators(), f = intelFilter;
  const day = now() - 24 * HR;
  const rows = all.filter(x => (f.status === 'all' || x.status === f.status) && (f.type === 'all' || x.type === f.type) && (f.sev === 'all' || x.severity === f.sev) && (f.source === 'all' || x.source === f.source) && x.confidence >= f.conf && (!f.seen || x.sightings.length || x.incidents.length) && (!f.q || [x.value, x.type, x.tags.join(' '), x.incidents.join(' ')].join(' ').toLowerCase().includes(f.q)))
    .sort((a, b) => (b.incidents.some(id => isOpen(incidents.find(i => i.id === id) || {status:'resolved'})) - a.incidents.some(id => isOpen(incidents.find(i => i.id === id) || {status:'resolved'}))) || b.confidence - a.confidence);
  const active = all.filter(x => x.status === 'active');
  const hadFocus = document.activeElement && document.activeElement.id === 'intelQ';
  const linkedOpen = active.filter(x => x.incidents.some(id => { const i = incidents.find(y => y.id === id); return i && isOpen(i); }));
  $('#view-intel').innerHTML = `
    <div class="perm-note">${ICON.lock}<span><b style="color:var(--fg)">Sample threat intelligence.</b> Feed indicators are made up and use reserved documentation IP ranges and <span class="mono">.example</span> domains. No external feed is connected.</span></div>
    <div class="kpis">
      ${kpiBtn('', 'data-if="reset"', 'Active indicators', active.length, `${all.length - active.length} expired or false positive`, 'Show all active indicators')}
      ${kpiBtn('bad', 'data-if="highconf"', 'High-confidence malicious', active.filter(x => x.verdict === 'Malicious' && x.confidence >= 80).length, 'confidence 80 or more', 'Show high-confidence indicators')}
      ${kpiBtn('warn', 'data-if="seen"', 'Seen in our environment', active.filter(x => x.sightings.some(s => s.t >= day)).length, 'sighted in the last 24 hours', 'Show indicators seen here')}
      ${kpiBtn(linkedOpen.length ? 'bad' : '', 'data-if="seen"', 'Linked to open incidents', linkedOpen.length, 'need attention now', 'Show indicators linked to incidents')}
    </div>
    <div class="toolbar">
      <label class="search" style="margin:0;max-width:280px;flex:1 1 200px;display:flex" for="intelQ"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="intelQ" value="${esc(f.q)}" placeholder="Value, tag or incident ID" autocomplete="off"></label>
      <select class="select" id="intelType" aria-label="Type"><option value="all">All types</option>${[...new Set(all.map(x => x.type))].sort().map(t => `<option ${f.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <select class="select" id="intelSev" aria-label="Severity"><option value="all">Any severity</option>${Object.entries(SEV_LABEL).map(([k, l]) => `<option value="${k}" ${f.sev === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select class="select" id="intelSrc" aria-label="Source"><option value="all">All sources</option>${Object.entries(INTEL_SOURCES).map(([k, l]) => `<option value="${k}" ${f.source === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select class="select" id="intelConf" aria-label="Minimum confidence">${[[0,'Any confidence'],[50,'Confidence 50+'],[70,'Confidence 70+'],[90,'Confidence 90+']].map(([k, l]) => `<option value="${k}" ${f.conf === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select class="select" id="intelStatus" aria-label="Status">${[['active','Active'],['all','Any status'],['false_positive','False positive'],['expired','Expired']].map(([k, l]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="chk"><input type="checkbox" id="intelSeen" ${f.seen ? 'checked' : ''}>Seen here</label>
    </div>
    <div class="fmeta">${fmeta(rows.length, all.length, 'indicators', f.q || f.type !== 'all' || f.sev !== 'all' || f.source !== 'all' || f.conf || f.seen || f.status !== 'active', 'intel')}</div>
    <div class="card"><div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Indicator</th><th>Verdict</th><th>Confidence</th><th>Source</th><th>First seen</th><th>Last seen</th><th style="text-align:right">Sightings</th><th>Incidents</th></tr></thead>
      <tbody>${rows.map(x => `<tr class="row" data-ioc="${esc(x.key)}" tabindex="0" style="--stripe:${sevColor(x.severity)}">
        <td><div class="title mono" style="word-break:break-all">${esc(x.value)}</div><div class="sub">${esc(x.type)} · ${x.tags.slice(0, 2).map(esc).join(', ')}${x.status !== 'active' ? ` · <b>${x.status === 'expired' ? 'Expired' : 'False positive'}</b>` : ''}</div></td>
        <td><span class="st" style="--c:${VERDICT_C[x.verdict] || 'var(--muted)'}">${esc(x.verdict)}</span></td>
        <td style="min-width:110px"><div class="conf"><i style="width:${x.confidence}%"></i></div><span class="mono muted" style="font-size:12px">${x.confidence}</span></td>
        <td class="muted" style="font-size:12.5px">${esc(INTEL_SOURCES[x.source])}</td>
        <td class="muted" style="white-space:nowrap">${agoDays(x.firstSeen)}</td><td class="muted" style="white-space:nowrap">${agoDays(x.lastSeen)}</td>
        <td class="mono" style="text-align:right">${x.sightings.length || '—'}</td>
        <td>${x.incidents.map(id => `<button class="link-btn mono" data-inc="${id}">${id}</button>`).join(' ') || '<span class="muted">—</span>'}</td></tr>`).join('') || '<tr><td colspan="8"><div class="empty">No indicators match these filters.</div></td></tr>'}</tbody></table></div></div>`;
  const v = $('#view-intel'), set = (k, val) => { intelFilter[k] = val; renderIntel(); };
  $('#intelQ').addEventListener('input', e => set('q', e.target.value.trim().toLowerCase()));
  $('#intelType').addEventListener('change', e => set('type', e.target.value));
  $('#intelSev').addEventListener('change', e => set('sev', e.target.value));
  $('#intelSrc').addEventListener('change', e => set('source', e.target.value));
  $('#intelConf').addEventListener('change', e => set('conf', +e.target.value));
  $('#intelStatus').addEventListener('change', e => set('status', e.target.value));
  $('#intelSeen').addEventListener('change', e => set('seen', e.target.checked));
  $$('[data-if]', v).forEach(b => b.addEventListener('click', () => { Object.assign(intelFilter, {q:'', type:'all', sev:'all', source:'all', conf:0, seen:false, status:'active'}); if (b.dataset.if === 'highconf') intelFilter.conf = 80; if (b.dataset.if === 'seen') intelFilter.seen = true; renderIntel(); }));
  $$('tr[data-ioc]', v).forEach(r => { r.addEventListener('click', e => { if (!e.target.closest('[data-inc]')) openIntel(r.dataset.ioc); }); r.addEventListener('keydown', e => { if (e.key === 'Enter') openIntel(r.dataset.ioc); }); });
  if (hadFocus){ const s = $('#intelQ'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
}
function openIntel(key){
  const x = buildIndicators().find(y => y.key === key); if (!x) return;
  drawerInc = null; $('#drawer').dataset.forInc = '';
  const cU = can('incidents.update');
  const incs = x.incidents.map(id => incidents.find(i => i.id === id)).filter(Boolean);
  const hosts = [...new Set([...incs.map(i => i.host), ...x.sightings.map(s => s.host)])];
  const log = intelLog.filter(l => l.value === x.value);
  $('#drawer').innerHTML = `<div class="drawer-h"><div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><span class="muted">${esc(x.type)}</span><span class="st" style="--c:${VERDICT_C[x.verdict] || 'var(--muted)'}">${esc(x.verdict)}</span>${sevPill(x.severity)}</div><h2 class="mono" style="word-break:break-all">${esc(x.value)}</h2></div><button class="icon-btn" data-close aria-label="Close">${ICON.x}</button></div>
    <div class="drawer-b">
      <div class="dl">
        <div><span>Confidence</span><b>${x.confidence} / 100</b></div><div><span>Source</span><b>${esc(INTEL_SOURCES[x.source])}</b></div>
        <div><span>First seen</span><b>${new Date(x.firstSeen).toLocaleString()}</b></div><div><span>Last seen</span><b>${new Date(x.lastSeen).toLocaleString()}</b></div>
        <div><span>Status</span><b>${x.status === 'active' ? 'Active' : x.status === 'expired' ? 'Expired' : 'False positive'}</b></div><div><span>Tags</span><b>${x.tags.map(esc).join(', ') || '—'}</b></div>
      </div>
      ${x.note ? `<p class="muted" style="margin:0">${esc(x.note)}</p>` : ''}
      <div><div class="sec-h">Related incidents (${incs.length})</div><div class="list">${incs.map(i => `<button class="item" data-inc="${i.id}"><span class="chip prio-${i.priority}">${i.priority}</span><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub mono">${i.id} · ${STATUS[i.status]}</span></span></button>`).join('') || '<div class="muted" style="font-size:12.5px">Not linked to any incident yet.</div>'}</div></div>
      <div><div class="sec-h">Hosts involved (${hosts.length})</div><div style="display:flex;flex-wrap:wrap;gap:6px">${hosts.map(h => `<span class="chip mono">${esc(h)}</span>`).join('') || '<span class="muted" style="font-size:12.5px">None seen.</span>'}</div></div>
      <div><div class="sec-h">Recent sightings (${x.sightings.length})</div><div class="alerts-mini">${x.sightings.slice(0, 8).map(s => `<div><span class="muted">${fmtClock(s.t)}</span><span>${s.kind}</span><span>${esc(s.host)}</span><span>${esc(s.what)}</span></div>`).join('') || '<span class="muted" style="font-size:12.5px">No sightings in the simulated alert stream or event store.</span>'}</div></div>
      <div class="actions-row">
        <button class="btn primary" id="intelHunt">${ICON.arrow}Hunt for this</button>
        <button class="btn" id="intelMap" data-tip="Show this indicator and what it connects to on the relationship map">${ICON.relmap}Show on map</button>
        <button class="btn" id="intelCopy">${ICON.copy}Copy</button>
        ${x.status === 'active' ? `<button class="btn" data-ist="false_positive" ${cU ? '' : 'disabled'}>Mark false positive</button><button class="btn" data-ist="expired" ${cU ? '' : 'disabled'}>Mark expired</button>` : `<button class="btn" data-ist="active" ${cU ? '' : 'disabled'}>Reactivate</button>`}
      </div>
      ${log.length ? `<div><div class="sec-h">Changes</div><ul class="timeline">${log.map(l => `<li><span class="t">${fmtClock(l.t)}</span><span class="m"></span><span>${esc(l.text)} <span class="muted">· ${esc(l.by)}</span></span></li>`).join('')}</ul></div>` : ''}
    </div>`;
  $('#drawer [data-close]').addEventListener('click', closeDrawer);
  $('#intelMap').addEventListener('click', () => { closeDrawer(); const nid = relKey(IOC_NODE(x.type), x.value); openRelMap(x.incidents.length ? {inc:x.incidents[0], node:nid} : {mode:'global', node:nid}); });
  $('#intelHunt').addEventListener('click', () => { closeDrawer(); pushNav(); huntQuery = `"${x.value}"`; huntRange = 24; go('hunt', true); });
  $('#intelCopy').addEventListener('click', () => copyText(x.value, 'Copied', x.value));
  $$('[data-ist]', $('#drawer')).forEach(b => b.addEventListener('click', () => {
    if (!can('incidents.update')) return;
    const s = b.dataset.ist, label = {active:'Reactivated', expired:'Marked expired', false_positive:'Marked false positive'}[s];
    if (s === 'active') delete intelState[x.value]; else intelState[x.value] = {status:s, by:meName(), t:now()};
    store.set('intelState', intelState);
    intelLog.unshift({value:x.value, t:now(), by:meName(), text:label});
    toast(label, x.value, 'var(--accent)'); openIntel(key); if (current === 'intel') renderIntel();
  }));
  $('#drawer').classList.add('open'); $('#scrim').classList.add('on');
}
