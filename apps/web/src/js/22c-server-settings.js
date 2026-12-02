/* =========================================================
   Team settings and Teams/Slack on the server (API mode, ADR-0007)
   - Response targets are the team's: read from the server, changed there by people
     with settings.sla, and applied here when anyone changes them.
   - Teams/Slack messages are sent by the server to the channels set up in its
     environment. This page shows those channels (never their addresses) and the
     delivery log, and can ask the server for a test message.
   In the browser build none of this runs: targets and channels stay personal.
   ========================================================= */
const SERVER_SETTINGS = API_MODE && !BOOT.error;
let teamTargetsMeta = {updatedAt:null, updatedBy:null};

const validTargets = t => t && ['sla', 'ack'].every(k => t[k] && Object.keys(SEV_LABEL).every(s => Number.isInteger(t[k][s]) && t[k][s] >= 1 && t[k][s] <= 100000));
function applyTeamSettings(s){
  if (!s || !validTargets(s.targets)) return false;
  Object.keys(SEV_LABEL).forEach(sev => { prefs.sla[sev] = s.targets.sla[sev]; prefs.ack[sev] = s.targets.ack[sev]; });
  teamTargetsMeta = {updatedAt:s.updatedAt ? Date.parse(s.updatedAt) : null, updatedBy:typeof s.updatedBy === 'string' ? s.updatedBy : null};
  return true;
}
if (SERVER_SETTINGS) applyTeamSettings(BOOT.workspace && BOOT.workspace.settings);

const jsonFetch = (url, init) => fetch(url, Object.assign({credentials:'same-origin', headers:{accept:'application/json', 'content-type':'application/json'}}, init));
// Someone changed the targets: fetch them and redraw
async function reloadTeamSettings(){
  if (!SERVER_SETTINGS) return;
  try { const r = await jsonFetch('/api/v1/settings'); if (r.ok && applyTeamSettings(await r.json())){ scheduleRefresh(); if (current === 'preferences' && prefTab === 'sla') renderPrefs(); } } catch(e){}
}
// Sends the whole set of targets with one value changed. Resolves true when the server stored it.
async function saveTeamTargets(kind, sev, minutes){
  const targets = {sla:{...prefs.sla}, ack:{...prefs.ack}};
  targets[kind][sev] = minutes;
  let r;
  try { r = await jsonFetch('/api/v1/settings/targets', {method:'POST', body:JSON.stringify(targets)}); }
  catch(e){ toast('Target not saved', 'The Watchfloor API could not be reached.', 'var(--crit)'); return false; }
  if (!r.ok){ await apiTrouble(r); return false; }
  applyTeamSettings(await r.json());
  toast('Saved for the whole team', `${SEV_LABEL[sev]}: ${fmtDur(minutes * MIN).trim()} to ${kind === 'sla' ? 'resolve' : 'acknowledge'}`, 'var(--st-available)');
  scheduleRefresh();
  return true;
}
function teamTargetsNote(){
  if (!SERVER_SETTINGS) return '';
  const when = teamTargetsMeta.updatedAt ? ` Last changed by ${esc(teamTargetsMeta.updatedBy || 'someone')} on ${new Date(teamTargetsMeta.updatedAt).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:!prefs.h24})}.` : ' These are the starting values; nobody has changed them yet.';
  return `<div class="note">Team-wide: the server uses these targets for everyone, for late-incident warnings and Teams/Slack messages.${when}</div>`;
}

/* ---------- Teams/Slack, as the server sees it */
let chatOverview = null, chatOverviewError = '';
async function loadChatOverview(){
  if (!SERVER_SETTINGS || !can('settings.integrations')) return;
  try {
    const r = await jsonFetch('/api/v1/chat');
    if (!r.ok){ chatOverviewError = `The server answered ${r.status}.`; return; }
    chatOverview = await r.json(); chatOverviewError = '';
  } catch(e){ chatOverviewError = 'The Watchfloor API could not be reached.'; }
  if (current === 'preferences' && prefTab === 'chat') renderPrefs();
}
const DELIVERY_STATE = {queued:['Waiting', 'var(--med)'], sent:['Sent', 'var(--st-available)'], failed:['Failed', 'var(--crit)']};
function serverChatPane(){
  if (!can('settings.integrations')) return `<div class="note">Teams and Slack messages are sent by the server. People with the "${esc(PERMS.find(p => p.id === 'settings.integrations').label)}" permission can see the channels and the delivery log here.</div>`;
  if (!chatOverview){ if (!chatOverviewError) loadChatOverview(); return `<div class="card"><div class="card-b">${chatOverviewError ? esc(chatOverviewError) : 'Loading…'}</div></div>`; }
  const ch = chatOverview.channels, log = chatOverview.deliveries;
  return `<div class="card"><div class="card-h"><h2>Channels</h2><span class="muted">set up on the server</span><div class="right"><button class="btn sm" id="chServerTest" ${ch.length ? '' : 'disabled'}>Send test message</button></div></div>
    ${ch.map(c => `<div class="channel"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="prov ${c.provider === 'teams' ? 'teams' : 'slack'}">${c.provider === 'teams' ? 'T' : 'S'}</span><b style="font-weight:600">${esc(c.name)}</b>
      <span class="muted" style="font-size:12.5px">${c.provider === 'teams' ? 'Microsoft Teams' : 'Slack'} · ${c.events.map(e => esc(CHAT_EVENTS[e] || (e === 'test' ? 'Test messages' : e))).join(', ')}</span></div></div>`).join('')
      || `<div class="card-b"><div class="empty">No channels are set up, so the server sends nothing.</div></div>`}</div>
    <div class="card"><div class="card-h"><h2>Delivery log</h2><span class="muted">newest first</span></div><div class="card-b" style="max-height:360px;overflow:auto">
      ${log.map(d => { const [label, c] = DELIVERY_STATE[d.state] || ['', 'var(--muted)']; return `<div class="log-item" style="--c:${c}"><i></i><span style="flex:1;min-width:0"><b style="font-weight:600">${esc(d.title)}</b><br><span class="muted">${d.provider === 'teams' ? 'Teams' : 'Slack'} · ${esc(d.channel)} · ${label}${d.status ? ` (HTTP ${d.status})` : ''}</span></span><span class="mono muted" style="font-size:11px">${fmtClock(Date.parse(d.t))}</span></div>`; }).join('') || '<div class="empty">Nothing sent yet.</div>'}</div></div>
    <div class="note">Channels and their webhook addresses are set in the server's environment (CHAT_WEBHOOKS). The addresses work like passwords, so they never reach this page. A failed message is tried again a few times.</div>`;
}
function bindServerChatPane(v){
  const b = $('#chServerTest', v); if (!b) return;
  b.addEventListener('click', async () => {
    b.disabled = true;
    let r;
    try { r = await jsonFetch('/api/v1/chat/test', {method:'POST', body:'{}'}); } catch(e){ b.disabled = false; toast('Test not sent', 'The Watchfloor API could not be reached.', 'var(--crit)'); return; }
    if (!r.ok){ b.disabled = false; await apiTrouble(r); return; }
    chatOverview = await r.json();
    toast('Test message queued', 'The server is sending it to every channel that takes test messages.', 'var(--st-available)');
    renderPrefs();
    setTimeout(loadChatOverview, 4000);
  });
}
