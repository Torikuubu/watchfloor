/* =========================================================
   Notifications & toasts
   ========================================================= */
/* =========================================================
   Users & roles (admin)
   ========================================================= */
/* (Users & roles code continues below the new feature views) */

/* =========================================================
   1. Agent health
   ========================================================= */
const agentFilter = {q:'', state:'all', group:'all', os:'all'};
const osFamily = a => a.os.startsWith('Windows') ? 'windows' : a.os.startsWith('macOS') ? 'macos' : 'linux';
const agentMatches = (a, s) => s === 'all' ? true : s === 'healthy' ? !agentIssues(a).length : agentIssues(a).includes(s);
function renderAgents(){
  const root = $('#view-agents');
  if (!root.dataset.built){
    root.dataset.built = '1';
    root.innerHTML = `<div class="kpis" id="agKpis"></div>
      <div class="toolbar">
        <label class="search" style="margin:0;max-width:340px;flex:1 1 220px;display:flex" for="agSearch"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="agSearch" placeholder="Filter by name, IP, OS or version" autocomplete="off"></label>
        <select class="select" id="agGroup" aria-label="Group filter"><option value="all">All groups</option>${[...new Set(AGENTS.map(a => a.group))].sort().map(g => `<option>${g}</option>`).join('')}</select>
        <select class="select" id="agOs" aria-label="Operating system filter"><option value="all">All systems</option><option value="windows">Windows</option><option value="linux">Linux</option><option value="macos">macOS</option></select>
        <span class="muted" style="margin-left:auto;font-size:12.5px">Manager v${MANAGER_VERSION} · sample agents</span>
      </div>
      <div class="fmeta" id="agMeta"></div>
      <div class="card"><div class="tbl-wrap" id="agTable"></div></div>`;
    $('#agSearch').addEventListener('input', e => { agentFilter.q = e.target.value.trim().toLowerCase(); agRows(); });
    $('#agGroup').addEventListener('change', e => { agentFilter.group = e.target.value; agRows(); });
    $('#agOs').addEventListener('change', e => { agentFilter.os = e.target.value; agRows(); });
    $('#agKpis').addEventListener('click', e => { const b = e.target.closest('[data-ast]'); if (!b) return; agentFilter.state = agentFilter.state === b.dataset.ast ? 'all' : b.dataset.ast; agRows(); });
  }
  $('#agSearch').value = agentFilter.q; $('#agGroup').value = agentFilter.group; $('#agOs').value = agentFilter.os;
  agRows();
}
function agRows(){
  const f = agentFilter, count = s => AGENTS.filter(a => agentMatches(a, s)).length;
  const k = [['all','All agents',`${count('healthy')} healthy`,''],['disconnected','Disconnected','not checking in','bad'],['silent','Silent over 1 h','connected, sending no events','warn'],['outdated','Outdated',`older than v${MANAGER_VERSION}`,''],['never','Never connected','registered, never reported','warn']];
  $('#agKpis').innerHTML = k.map(([s,l,sub,cls]) => `<button class="kpi ${count(s) && cls ? cls : ''} ${f.state === s ? 'on' : ''}" data-ast="${s}" aria-pressed="${f.state === s}"><span class="lbl">${l}</span><span class="val">${count(s)}</span><span class="sub">${sub}</span></button>`).join('');
  const rows = AGENTS.filter(a => agentMatches(a, f.state) && (f.group === 'all' || a.group === f.group) && (f.os === 'all' || osFamily(a) === f.os) && (!f.q || [a.name, a.ip, a.os, 'v' + a.version, a.id].join(' ').toLowerCase().includes(f.q)))
    .sort((p, q) => AG_ORDER.indexOf(agentState(p)) - AG_ORDER.indexOf(agentState(q)) || p.name.localeCompare(q.name));
  $('#agMeta').innerHTML = fmeta(rows.length, AGENTS.length, 'agents', f.q || f.state !== 'all' || f.group !== 'all' || f.os !== 'all', 'ag');
  $('#agTable').innerHTML = `<table class="tbl"><thead><tr><th>Agent</th><th>IP</th><th>Operating system</th><th>Group</th><th>Version</th><th>Health</th><th>Last keep-alive</th><th>Last event</th><th style="text-align:right">EPS</th><th>Incidents</th></tr></thead>
    <tbody>${rows.map(a => {
      const st = agentState(a), iss = agentIssues(a), oi = incidents.filter(i => isOpen(i) && i.host === a.name).length;
      return `<tr class="row" data-agent="${a.id}" tabindex="0" style="--stripe:${AGENT_STATE[st].c}">
        <td><div class="title mono">${esc(a.name)}</div><div class="sub mono">#${a.id}</div></td>
        <td class="mono">${a.ip}</td><td>${esc(a.os)}</td><td class="muted">${a.group}</td>
        <td class="mono" style="${iss.includes('outdated') ? 'color:var(--low);font-weight:600' : ''}">v${a.version}</td>
        <td>${iss.length ? iss.map(s => `<span class="status" style="--c:${AGENT_STATE[s].c};margin-right:8px"><i></i>${AGENT_STATE[s].label}</span>`).join('') : `<span class="status" style="--c:var(--st-available)"><i></i>Healthy</span>`}</td>
        <td class="mono" style="white-space:nowrap">${agoTxt(a.lastKA)}</td>
        <td class="mono" style="white-space:nowrap;${iss.includes('silent') ? 'color:var(--med);font-weight:600' : ''}">${agoTxt(a.lastEvent)}</td>
        <td class="mono" style="text-align:right">${a.eps}</td>
        <td>${oi ? `<span class="chip mono">${oi} open</span>` : '<span class="muted">—</span>'}</td></tr>`; }).join('') || `<tr><td colspan="10"><div class="empty">No agents match these filters.</div></td></tr>`}</tbody></table>`;
}
function openAgentDrawer(id){
  const a = AGENTS.find(x => x.id === id); if (!a) return;
  drawerInc = null; $('#drawer').dataset.forInc = '';
  const iss = agentIssues(a), st = agentState(a), win = a.os.startsWith('Windows');
  const inc = incidents.filter(i => i.host === a.name).sort((p, q) => q.created - p.created);
  const FIX = {
    disconnected: (win ? 'On the host, run Get-Service WazuhSvc and start it if it is stopped.' : 'On the host, run systemctl status wazuh-agent and restart it if it is stopped.') + ' Then check the host can reach the manager on ports 1514 and 1515.',
    never: 'The agent was registered but has never reported. Check it was installed with the right manager address and that enrollment succeeded.',
    silent: 'The agent is connected but sends no events. Check the localfile and eventchannel entries in ossec.conf, and that those log sources still exist.',
    outdated: `Upgrade it to v${MANAGER_VERSION}. You can upgrade remotely through the Wazuh server API (PUT /agents/upgrade) or with your software deployment tool.`,
  };
  const canOpen = can('incidents.create') && agentDown(a) && !inc.some(i => isOpen(i) && i.tpl === AGENT_TPL);
  $('#drawer').innerHTML = `<div class="drawer-h"><div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="mono muted">Agent #${a.id}</span><span class="status" style="--c:${AGENT_STATE[st].c}"><i></i>${AGENT_STATE[st].label}</span></div><h2 class="mono">${esc(a.name)}</h2></div><button class="icon-btn" data-close aria-label="Close details">${ICON.x}</button></div>
    <div class="drawer-b">
      <div class="dl">
        <div><span>IP address</span><b class="mono">${a.ip}</b></div><div><span>Group</span><b>${a.group}</b></div>
        <div><span>Operating system</span><b>${esc(a.os)}</b></div>
        <div><span>Agent version</span><b class="mono">v${a.version}${iss.includes('outdated') ? ` <span style="color:var(--low)">(manager v${MANAGER_VERSION})</span>` : ''}</b></div>
        <div><span>Last keep-alive</span><b>${agoTxt(a.lastKA)}</b></div><div><span>Last event</span><b>${agoTxt(a.lastEvent)}</b></div>
        <div><span>Events per second</span><b class="mono">${a.eps}</b></div><div><span>Registered</span><b>${new Date(a.registered).toLocaleDateString()}</b></div>
      </div>
      ${iss.length ? `<div><div class="sec-h">What to check</div><div style="display:flex;flex-direction:column;gap:10px">${iss.map(s => `<div class="note" style="border-left:3px solid ${AGENT_STATE[s].c}"><b style="color:var(--fg)">${AGENT_STATE[s].label}.</b> ${esc(FIX[s])}</div>`).join('')}</div></div>` : '<div class="note">This agent is connected, sending events and up to date.</div>'}
      ${canOpen ? `<div><button class="btn primary" id="agOpenInc">${ICON.plus}Open an incident for this agent</button></div>` : ''}
      <div><div class="sec-h">Incidents on this host</div><div class="list">${inc.map(i => `<button class="item" data-inc="${i.id}"><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · ${STATUS[i.status]} · ${fmtDur(now() - i.created)} ago</span></span>${sevPill(i.severity)}</button>`).join('') || '<div class="empty" style="padding:14px">No incidents for this host.</div>'}</div></div>
    </div>`;
  $('#drawer [data-close]').addEventListener('click', closeDrawer);
  const ob = $('#agOpenInc');
  if (ob) ob.addEventListener('click', () => {
    if (API_MODE) return notInApiMode('Opening incidents for agents');
    const sev = ['domain-controllers','servers','databases','file-servers','dmz'].includes(a.group) ? 'high' : 'medium';
    const n = makeIncident(AGENT_TPL, sev, 'new', null, now(), a.name, a.ip);
    n.title = `Wazuh agent ${st === 'silent' ? 'silent' : st === 'never' ? 'never connected' : 'disconnected'}: ${a.name}`;
    addIncident(n);
    toast(`${n.id} created`, n.title, sevColor(sev), n.id);
    chatNotify(sev === 'high' ? 'high' : null, `New high incident: ${n.title}`, `${n.id} · unassigned`, n.id);
    openDrawer(n.id);
  });
  $('#drawer').classList.add('open'); $('#scrim').classList.add('on');
}
function agentCardHTML(){
  const counts = AG_ORDER.map(s => [s, AGENTS.filter(a => agentState(a) === s).length]);
  const reporting = AGENTS.filter(a => a.status === 'active').length;
  const bad = AGENTS.filter(a => agentState(a) !== 'healthy').sort((p, q) => AG_ORDER.indexOf(agentState(p)) - AG_ORDER.indexOf(agentState(q))).slice(0, 4);
  return `<div class="card span-4"><div class="card-h"><h2>Agent health</h2><div class="right"><button class="link-btn" ${J('agents')}>Open agents</button></div></div>
    <div class="card-b" style="display:flex;flex-direction:column;gap:12px">
      <div><span style="font-family:var(--font-display);font-size:28px;font-weight:600">${reporting}</span><span class="muted"> of ${AGENTS.length} agents reporting</span></div>
      <div class="stack">${counts.filter(c => c[1]).map(([s, n]) => `<button style="flex:${n};background:${AGENT_STATE[s].c}" ${J('agents', {state:s})} title="${AGENT_STATE[s].label}: ${n}" aria-label="Show ${AGENT_STATE[s].label.toLowerCase()} agents"></button>`).join('')}</div>
      <div class="legend">${counts.map(([s, n]) => `<button style="--c:${AGENT_STATE[s].c}" ${J('agents', {state:s})}><i></i>${AGENT_STATE[s].label} <b class="mono">${n}</b></button>`).join('')}</div>
      <div class="list">${bad.map(a => `<button class="item" data-agent="${a.id}" style="padding:7px 0"><span class="status" style="--c:${AGENT_STATE[agentState(a)].c};min-width:118px"><i></i>${AGENT_STATE[agentState(a)].label}</span><span class="grow"><span class="title mono">${esc(a.name)}</span></span><span class="muted" style="font-size:12px;white-space:nowrap">${agoTxt(a.status === 'active' ? a.lastEvent : a.lastKA)}</span></button>`).join('')}</div>
    </div></div>`;
}

