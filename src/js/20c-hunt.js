
/* =========================================================
   Threat hunting (sample event store)
   ~700 simulated host events over 24 hours: background activity plus
   the events behind each incident's alert chain and IOCs.
   Query: field:value, -term (exclude), "quoted phrase", or plain text.
   ========================================================= */
const HUNT_FIELDS = ['host', 'user', 'type', 'action', 'process', 'src', 'dst', 'domain', 'port'];
const EVENTS = (() => {
  let s = 4242; const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = l => l[Math.floor(r() * l.length)];
  const users = Object.keys(PEOPLE).filter(u => !PEOPLE[u].service);
  const out = [];
  const procs = ['chrome.exe', 'outlook.exe', 'teams.exe', 'explorer.exe', 'code.exe', 'svchost.exe', 'python3', 'nginx', 'sshd', 'java'];
  const domains = ['login.microsoftonline.com', 'github.com', 'updates.example', 'cdn.office.example', 'intranet.corp.example', 'api.partner.example'];
  for (let k = 0; k < 600; k++){
    const t = T0 - r() * 24 * HR, host = pick(HOSTS), user = /^wks/.test(host) ? (HOST_USER[host] || pick(users)) : pick(['svc-deploy', 'svc-backup', 'svc-sql', 'www-data']);
    const ty = pick(['auth', 'auth', 'process', 'process', 'network', 'network', 'dns', 'dns', 'file']);
    const e = {t, host, user, type:ty, src:'10.20.' + (1 + Math.floor(r() * 9)) + '.' + (10 + Math.floor(r() * 200))};
    if (ty === 'auth'){ e.action = r() < .9 ? 'login_success' : 'login_failure'; e.process = /^wks/.test(host) ? 'winlogon.exe' : 'sshd'; e.detail = `${e.action === 'login_success' ? 'Logon' : 'Failed logon'} for ${user}`; }
    if (ty === 'process'){ e.process = pick(procs); e.action = 'process_start'; e.detail = `${e.process} started by ${user}`; }
    if (ty === 'network'){ e.process = pick(procs); e.dst = pick(['10.20.1.10', '10.20.3.5', '52.96.0.10', '140.82.112.3']); e.port = pick([443, 443, 443, 22, 445, 3389, 53]); e.action = 'connect'; e.detail = `${e.process} → ${e.dst}:${e.port}`; }
    if (ty === 'dns'){ e.domain = pick(domains); e.action = 'query'; e.process = 'dns-client'; e.detail = `Query ${e.domain}`; }
    if (ty === 'file'){ e.action = pick(['create', 'modify']); e.process = pick(procs); e.detail = `${e.action === 'create' ? 'Created' : 'Modified'} ${pick(['C:\\Users\\Public\\report.xlsx', '/var/log/app.log', 'C:\\Temp\\setup.msi', '/etc/hosts'])}`; }
    out.push(e);
  }
  // Events behind the incidents: one per correlated alert, carrying the incident's indicators
  incidents.forEach(i => (i.chain || []).forEach(c => {
    const ioc = (i.iocs || []).find(o => o.type === 'Domain') || {}, ipIoc = (i.iocs || []).find(o => o.type === 'IP address') || {};
    const ty = /auth|logon|login|ssh|sign-in|Kerberos/i.test(c.desc) ? 'auth' : /DNS|domain|lookup/i.test(c.desc) ? 'dns' : /connect|C2|POST|Proxy|download/i.test(c.desc) ? 'network' : /file|Integrity|rename|\.php/i.test(c.desc) ? 'file' : 'process';
    out.push({t:c.t, host:i.host, user:(i.users || [])[0] || '', type:ty, src:c.ip, dst:ipIoc.value || (ty === 'network' ? c.ip : undefined), domain:ty === 'dns' || ty === 'network' ? ioc.value : undefined, port:ty === 'network' ? 443 : undefined,
      action:/fail/i.test(c.desc) ? 'login_failure' : /success/i.test(c.desc) ? 'login_success' : ty === 'process' ? 'process_start' : ty === 'dns' ? 'query' : ty === 'network' ? 'connect' : 'modify',
      process:/powershell/i.test(c.desc) ? 'powershell.exe' : /sudo/i.test(c.desc) ? 'sudo' : /ssh/i.test(c.desc) ? 'sshd' : /vssadmin/i.test(c.desc) ? 'vssadmin.exe' : undefined, detail:c.desc + (c.n > 1 ? ` (×${c.n})` : ''), inc:i.id});
  }));
  return out.sort((a, b) => b.t - a.t);
})();
const HUNT_SAVED_DEFAULT = [
  {name:'Encoded PowerShell', q:'process:powershell'},
  {name:'Failed logons followed by success', q:'type:auth action:login_failure'},
  {name:'Privilege use with sudo', q:'process:sudo'},
  {name:'Connections to listed C2 addresses', q:'type:network dst:198.51.100'},
  {name:'Lookups of .example look-alike domains', q:'type:dns -microsoftonline -github verify'},
  {name:'Shadow copy deletion', q:'vssadmin'},
];
let huntQuery = 'type:auth action:login_failure', huntRange = 24, huntSaved = cleanSavedQueries(store.get('huntSaved', [])) || [], huntFindings = cleanFindings(store.get('huntFindings', [])) || [];
function parseHunt(q){
  const toks = (q.match(/-?"[^"]*"|\S+/g) || []);
  return toks.map(t => {
    const neg = t.startsWith('-'); if (neg) t = t.slice(1);
    const m = t.match(/^(\w+):(.+)$/);
    const val = (m ? m[2] : t).replace(/^"|"$/g, '').toLowerCase();
    return {neg, field:m && HUNT_FIELDS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : null, val};
  }).filter(t => t.val);
}
function runHunt(q, hours){
  const terms = parseHunt(q), since = now() - hours * HR;
  return EVENTS.filter(e => e.t >= since && terms.every(t => {
    const hay = t.field ? String(e[t.field] ?? '') : HUNT_FIELDS.map(f => e[f] ?? '').join(' ') + ' ' + e.detail;
    const hit = hay.toLowerCase().includes(t.val);
    return t.neg ? !hit : hit;
  }));
}
function renderHunt(){
  const res = runHunt(huntQuery, huntRange), hadFocus = document.activeElement && document.activeElement.id === 'huntQ';
  const buckets = Array.from({length:huntRange}, () => 0);
  res.forEach(e => { const k = huntRange - 1 - Math.floor((now() - e.t) / HR); if (k >= 0 && k < huntRange) buckets[k]++; });
  const bmax = Math.max(1, ...buckets);
  const hosts = {}, users = {}; res.forEach(e => { hosts[e.host] = (hosts[e.host] || 0) + 1; if (e.user) users[e.user] = (users[e.user] || 0) + 1; });
  const topList = (o, field) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `<button class="item" data-pivot="${field}:${esc(k)}" style="padding:6px 0"><span class="grow mono">${esc(k)}</span><span class="mono muted">${n}</span></button>`).join('') || '<div class="muted" style="font-size:12.5px">None</div>';
  const pv = (f, v) => v ? `<button class="link-btn mono" data-pivot="${f}:${esc(v)}" data-tip="Add ${f}:${esc(v)} to the query">${esc(v)}</button>` : '<span class="muted">—</span>';
  const saved = [...HUNT_SAVED_DEFAULT.map(s => Object.assign({builtin:true}, s)), ...huntSaved];
  $('#view-hunt').innerHTML = `
    <div class="perm-note">${ICON.lock}<span><b style="color:var(--fg)">Sample event store.</b> ${EVENTS.length} simulated host events from the last 24 hours. Saved queries and findings are kept in this browser only.</span></div>
    <form class="card hunt-q" id="huntForm"><div class="card-b" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;padding-top:14px">
      <label class="search" style="margin:0;max-width:none;flex:1 1 360px;display:flex" for="huntQ"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="huntQ" class="mono" maxlength="300" maxlength="300" value="${esc(huntQuery)}" placeholder='host:wks-fin-12 type:dns -github "verify"' autocomplete="off" spellcheck="false"></label>
      <select class="select" id="huntRange" aria-label="Time range">${[[1,'Last hour'],[4,'Last 4 hours'],[24,'Last 24 hours']].map(([k, l]) => `<option value="${k}" ${huntRange === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn primary" type="submit">Search</button>
      <span class="muted" style="font-size:12px;flex-basis:100%">Fields: ${HUNT_FIELDS.map(f => `<span class="mono">${f}:</span>`).join(' ')} · prefix with <span class="mono">-</span> to exclude · click any value in the results to pivot on it</span>
    </div></form>
    <div class="hunt-grid">
      <div class="hunt-main">
        <div class="card"><div class="card-h"><h2>${res.length.toLocaleString()} event${res.length === 1 ? '' : 's'}</h2><span class="muted">${huntRange === 1 ? 'last hour' : `last ${huntRange} hours`}${res.filter(e => e.inc).length ? ` · ${res.filter(e => e.inc).length} linked to incidents` : ''}</span><div class="right"><button class="btn sm" id="huntFindingBtn" ${res.length ? '' : 'disabled'}>Record finding</button></div></div>
          <div class="card-b"><div class="hist" role="img" aria-label="Matching events per hour">${buckets.map((n, k) => `<span data-tip="${esc(`${String(new Date(now() - (huntRange - 1 - k) * HR).getHours()).padStart(2, '0')}:00\n${n} event${n === 1 ? '' : 's'}`)}"><i style="height:${n / bmax * 100}%"></i></span>`).join('')}</div></div>
          <div class="tbl-wrap" style="max-height:520px"><table class="tbl">
            <thead><tr><th>Time</th><th>Host</th><th>User</th><th>Type</th><th>Details</th><th>Destination</th><th></th></tr></thead>
            <tbody>${res.slice(0, 250).map(e => `<tr><td class="mono" style="white-space:nowrap">${fmtClockS(e.t)}</td><td>${pv('host', e.host)}</td><td>${pv('user', e.user)}</td><td>${pv('type', e.type)}</td><td style="min-width:220px">${esc(e.detail)}</td><td>${e.domain ? pv('domain', e.domain) : e.dst ? pv('dst', e.dst) : '<span class="muted">—</span>'}</td><td>${e.inc ? `<button class="link-btn mono" data-inc="${e.inc}">${e.inc}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7"><div class="empty">No events match. Try fewer terms or a longer time range.</div></td></tr>'}</tbody></table></div>
          ${res.length > 250 ? '<div class="fmeta" style="padding:8px 16px">Showing the newest 250. Add terms to narrow it down.</div>' : ''}
        </div>
      </div>
      <aside class="hunt-side">
        <div class="card"><div class="card-h"><h2>Saved queries</h2></div><div class="card-b"><div class="list">${saved.map((s, k) => `<div class="item" style="padding:6px 0"><button class="grow link-like" data-saved="${esc(s.q)}"><span class="title">${esc(s.name)}</span><span class="sub mono">${esc(s.q)}</span></button>${s.builtin ? '' : `<button class="icon-btn ghost" data-unsave="${k - HUNT_SAVED_DEFAULT.length}" aria-label="Delete saved query ${esc(s.name)}" style="width:26px;height:26px">${ICON.trash}</button>`}</div>`).join('')}</div>
          <form class="mini-form" id="huntSaveForm"><input class="input" id="huntSaveName" maxlength="60" placeholder="Name this query" aria-label="Saved query name" autocomplete="off"><button class="btn sm" type="submit">Save</button></form></div></div>
        <div class="card"><div class="card-h"><h2>Top hosts</h2></div><div class="card-b"><div class="list">${topList(hosts, 'host')}</div></div></div>
        <div class="card"><div class="card-h"><h2>Top users</h2></div><div class="card-b"><div class="list">${topList(users, 'user')}</div></div></div>
        <div class="card"><div class="card-h"><h2>Findings</h2><span class="muted">${huntFindings.length}</span></div><div class="card-b"><div class="list">${huntFindings.map((f, k) => `<div class="item" style="cursor:default;align-items:flex-start"><span class="grow"><span class="title" style="white-space:normal">${esc(f.title)}</span><span class="sub">${SEV_LABEL[f.sev]} · ${Number(f.count) || 0} events · ${esc(f.by)} · ${fmtClock(f.t)}<br><span class="mono">${esc(f.q)}</span>${f.inc ? `<br>Incident <button class="link-btn mono" data-inc="${esc(f.inc)}">${esc(f.inc)}</button>` : ''}</span></span>${!f.inc && can('incidents.create') ? `<button class="btn sm" data-finding-inc="${k}">Open incident</button>` : ''}</div>`).join('') || '<div class="muted" style="font-size:12.5px">Record a finding when a hunt turns up something worth keeping.</div>'}</div></div></div>
      </aside>
    </div>`;
  const v = $('#view-hunt');
  $('#huntForm').addEventListener('submit', e => { e.preventDefault(); huntQuery = cleanText($('#huntQ').value, 300); renderHunt(); });
  $('#huntRange').addEventListener('change', e => { huntRange = +e.target.value; renderHunt(); });
  $$('[data-pivot]', v).forEach(b => b.addEventListener('click', () => { const t = b.dataset.pivot.includes(' ') ? b.dataset.pivot.replace(/:(.*)$/, ':"$1"') : b.dataset.pivot; if (!huntQuery.includes(t)) huntQuery = (huntQuery + ' ' + t).trim(); renderHunt(); }));
  $$('[data-saved]', v).forEach(b => b.addEventListener('click', () => { huntQuery = b.dataset.saved; renderHunt(); }));
  $$('[data-unsave]', v).forEach(b => b.addEventListener('click', () => { huntSaved.splice(+b.dataset.unsave, 1); store.set('huntSaved', huntSaved); renderHunt(); }));
  $('#huntSaveForm').addEventListener('submit', e => { e.preventDefault(); const n = cleanText($('#huntSaveName').value, 60); if (!n || !huntQuery) return; if (huntSaved.length >= 50){ toast('Too many saved queries', 'Delete one first (limit 50).', 'var(--crit)'); return; } huntSaved.push({name:n, q:huntQuery}); store.set('huntSaved', huntSaved); toast('Query saved', n, 'var(--st-available)'); renderHunt(); });
  $('#huntFindingBtn').addEventListener('click', () => openFindingForm(res));
  $$('[data-finding-inc]', v).forEach(b => b.addEventListener('click', () => {
    const f = huntFindings[+b.dataset.findingInc];
    openNewIncident({host:f.host, onCreate:inc => { f.inc = inc.id; store.set('huntFindings', huntFindings); inc.timeline.push({t:now(), text:`Opened from hunting finding: ${f.title} (query: ${f.q})`, c:'var(--accent)', by:meName()}); if (current === 'hunt') setTimeout(renderHunt, 0); }});
  }));
  if (hadFocus){ const s = $('#huntQ'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
}
function openFindingForm(res){
  const topHost = Object.entries(res.reduce((o, e) => (o[e.host] = (o[e.host] || 0) + 1, o), {})).sort((a, b) => b[1] - a[1])[0];
  const form = drawerForm('Threat hunting', 'Record a finding', 'findForm', `
    <div class="field"><label for="fTitle">What did you find?</label><input class="input" id="fTitle" required maxlength="140" placeholder="For example: svc-deploy logging in from an external address" autocomplete="off"></div>
    <div class="field"><label for="fSev">Severity</label><select class="select" id="fSev">${Object.entries(SEV_LABEL).map(([k, l]) => `<option value="${k}" ${k === 'medium' ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label for="fNotes">Notes</label><textarea class="input" id="fNotes" maxlength="1000" placeholder="Why it matters and what to check next"></textarea></div>
    <p class="muted" style="margin:0;font-size:12.5px">Saves the current query (<span class="mono">${esc(huntQuery)}</span>) and its ${res.length} matching events with the finding.</p>`, 'Save finding');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const title = cleanText($('#fTitle').value, 140); if (!title) return;
    huntFindings.unshift({title, sev:oneOf($('#fSev').value, Object.keys(SEV_LABEL), 'medium'), notes:cleanText($('#fNotes').value, 1000, true), q:huntQuery, count:res.length, host:topHost ? topHost[0] : HOSTS[0], by:meName(), t:now()});
    huntFindings.length = Math.min(huntFindings.length, 100); huntFindings.length = Math.min(huntFindings.length, 100); store.set('huntFindings', huntFindings); closeDrawer(); renderHunt(); toast('Finding recorded', title, 'var(--st-available)');
  });
}
