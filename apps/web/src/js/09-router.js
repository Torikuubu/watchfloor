/* =========================================================
   Router
   ========================================================= */
const VIEWS = {
  overview:{title:'Overview', sub:() => `${prefs.shiftName} status at a glance`, render:renderOverview},
  incidents:{title:'Incidents', sub:() => 'Triage, assign and close cases', render:renderIncidents, perm:'incidents.view'},
  alerts:{title:'Alerts', sub:() => 'Wazuh alert stream, newest first', render:renderAlerts, perm:'incidents.view'},
  floor:{title:'Analyst floor', sub:() => 'Who is where, and who needs attention', render:renderFloor, perm:'floor.view'},
  team:{title:'Team & shift', sub:() => `${prefs.shiftName} · ${shiftWindow('B')}`, render:renderTeam, perm:'team.view'},
  preferences:{title:'Preferences', sub:() => 'Display, SLA targets, floor plan and integrations', render:renderPrefs},
  access:{title:'Users & roles', sub:() => 'Who can sign in, and what each role is allowed to do', render:renderAccess, perm:'admin.users'},
  agents:{title:'Agent health', sub:() => 'Wazuh agents that are down, silent or out of date', render:renderAgents, perm:'agents.view'},
  handover:{title:'Shift handover', sub:() => `${prefs.shiftName} · what the next shift needs to know`, render:renderHandover, perm:'incidents.view'},
  coverage:{title:'Detection coverage', sub:() => 'MITRE ATT&CK techniques your rules cover, and the gaps', render:renderCoverage, perm:'coverage.view'},
  approvals:{title:'Approvals', sub:() => { const n = approvalsForMe().length, m = myRequests().length; return n ? `${n} waiting for your approval` : m ? `${m} of your request${m === 1 ? '' : 's'} waiting for someone else` : 'Nothing waiting for approval'; }, render:renderApprovals, perm:'incidents.view'},
  playbooks:{title:'Playbooks & automation', sub:() => 'Response checklists, and simulated automated actions with approvals', render:renderPlaybooks, perm:'incidents.view'},
  intel:{title:'Threat intelligence', sub:() => 'Indicators, sources, confidence and where they appear (sample feed)', render:renderIntel, perm:'incidents.view'},
  hunt:{title:'Threat hunting', sub:() => 'Search sample events, pivot, save queries and record findings', render:renderHunt, perm:'incidents.view'},
  relmap:{title:'Relationship map', sub:() => 'How incidents, alerts, hosts, users and indicators connect, and why (sample data)', render:renderRelMap, perm:'incidents.view'},
  terminal:{title:'Analyst terminal', sub:() => 'Investigate sample data from the command line (simulated)', render:renderTerminalView, perm:'terminal.use'},
  analytics:{title:'Analytics', sub:() => 'Team performance, workload, operations and shifts (simulated metrics)', render:renderAnalytics, perm:'analytics.view'},
  reports:{title:'Reports', sub:() => 'Operational reports you can preview and export', render:renderReports, perm:'reports.view'},
  case:{title:'Investigation', sub:() => { const i = incidents.find(x => x.id === caseId); return i ? `${i.id} · ${i.title}` : 'Incident workspace'; }, render:renderCase, perm:'incidents.view'},
};
const viewAllowed = v => !VIEWS[v].perm || can(VIEWS[v].perm);
function updateNavPerms(){ $$('#nav a[data-perm], .topbar [data-perm]').forEach(a => { a.hidden = !can(a.dataset.perm); }); }
function renderNoAccess(v){
  const p = PERMS.find(x => x.id === VIEWS[v].perm), u = me(), r = roleOf(u);
  $('#view-noaccess').innerHTML = `<div class="noaccess"><span style="color:var(--faint)">${ICON.lockLg}</span><h2>${esc(VIEWS[v].title)} is not available for your role</h2>
    <p style="margin:0;max-width:52ch">${u.id === REAL_USER ? 'You are' : esc(u.name) + ' is'} signed in as <b>${esc(r.name)}</b>${u.active ? '' : ' (account disabled)'}, which does not include "${esc(p.label)}". An administrator can change this under Users &amp; roles.</p>
    <button class="btn" data-go="overview">Go to overview</button></div>`;
}
let current = null;
// In-app history: each entry remembers the page, its filters and scroll position
const navStack = [];
function snapshot(){
  return {view:current, inc:clone(incFilter), al:clone(alertFilter), ag:clone(agentFilter), team:clone(teamFilter),
    users:{q:userQ, role:userRole, status:userStatus}, floor:floorFilter, cov:{f:covFilter, q:covQ, t:covTactic},
    prefTab, accessTab, pbSel, caseId, ov:clone(ovState), an:{tab:anTab, f:clone(anFilter)}, scroll:$('#content').scrollTop};
}
function pushNav(){
  if (!current) return;
  const s = snapshot(), top = navStack[navStack.length - 1];
  const key = o => JSON.stringify(Object.assign({}, o, {scroll:0}));
  if (top && key(top) === key(s)) return;
  navStack.push(s);
  if (navStack.length > 50) navStack.shift();
}
function goBack(){
  const s = navStack.pop(); if (!s) return;
  Object.assign(incFilter, s.inc); Object.assign(alertFilter, s.al); Object.assign(agentFilter, s.ag); Object.assign(teamFilter, s.team);
  userQ = s.users.q; userRole = s.users.role; userStatus = s.users.status;
  floorFilter = s.floor; covFilter = s.cov.f; covQ = s.cov.q; covTactic = s.cov.t;
  prefTab = s.prefTab; accessTab = s.accessTab; pbSel = s.pbSel; caseId = s.caseId; Object.assign(ovState, s.ov); if (s.an){ anTab = s.an.tab; Object.assign(anFilter, s.an.f); }
  closeDrawer();
  go(s.view, true);
  requestAnimationFrame(() => { $('#content').scrollTop = s.scroll; });
}
function go(v, noPush){
  if (!VIEWS[v]) v = 'overview';
  if (!noPush && v !== current) pushNav();
  try { if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v); } catch(e){}
  show(v);
}
function renderBackBtn(){
  const b = $('#backBtn'), top = navStack[navStack.length - 1];
  b.hidden = !top;
  if (!top) return;
  const t = VIEWS[top.view] ? VIEWS[top.view].title : 'previous page';
  b.innerHTML = `${ICON.left}<span>Back</span>`;
  b.title = `Back to ${t} (Backspace)`;
  b.setAttribute('aria-label', `Back to ${t}`);
}
$('#backBtn').addEventListener('click', goBack);
function show(v){
  if (!VIEWS[v]) v = 'overview';
  const changed = current !== v;
  current = v;
  const ok = viewAllowed(v);
  Object.keys(VIEWS).forEach(k => { $('#view-' + k).hidden = !ok || k !== v; });
  $('#view-noaccess').hidden = ok;
  $$('#nav a').forEach(a => { if (a.dataset.view === v) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current'); });
  $('#pageTitle').textContent = VIEWS[v].title;
  $('#pageSub').textContent = VIEWS[v].sub();
  $('#content').classList.toggle('flush', ok && (v === 'floor' || v === 'relmap'));
  if (changed) $('#content').scrollTop = 0;
  if (ok) VIEWS[v].render(true); else renderNoAccess(v);
  if (v !== 'floor' || !ok) stop3D();
  termAfterShow();
  $('#app').classList.remove('rail-open');
  renderBackBtn();
}
$('#nav').addEventListener('click', e => { if (e.target.closest('[data-action="wall"]')){ e.preventDefault(); $('#app').classList.remove('rail-open'); $('#scrim').classList.remove('on'); openWall(); return; } const a = e.target.closest('a[data-view]'); if (!a) return; e.preventDefault(); go(a.dataset.view); });
window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (VIEWS[v] && v !== current){ pushNav(); show(v); } });

