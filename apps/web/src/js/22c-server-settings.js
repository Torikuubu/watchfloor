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
/* Shift times are the team's too: a change time in the team's time zone. This page works in the
   viewer's own time, so the team's time is turned into the viewer's clock time for today. */
let teamShifts = null;
const isTeamTz = tz => { try { new Intl.DateTimeFormat('en', {timeZone:tz}); return true; } catch(e){ return false; } };
function tzOffsetAt(t, tz){
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone:tz, hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'})
    .formatToParts(new Date(t)).filter(x => x.type !== 'literal').map(x => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}
// "HH:MM" in zone tz today, as "HH:MM" on this computer's clock
function localClockOf(start, tz, ref = Date.now()){
  const day = new Intl.DateTimeFormat('en-CA', {timeZone:tz, year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date(ref)).split('-').map(Number);
  const [h, mi] = start.split(':').map(Number), guess = Date.UTC(day[0], day[1] - 1, day[2], h, mi);
  const t = guess - tzOffsetAt(guess - tzOffsetAt(guess, tz), tz), d = new Date(t);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function applyTeamSettings(s){
  if (!s || !validTargets(s.targets)) return false;
  Object.keys(SEV_LABEL).forEach(sev => { prefs.sla[sev] = s.targets.sla[sev]; prefs.ack[sev] = s.targets.ack[sev]; });
  if (s.shifts && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.shifts.start) && typeof s.shifts.timeZone === 'string' && isTeamTz(s.shifts.timeZone)){
    teamShifts = {start:s.shifts.start, timeZone:s.shifts.timeZone};
    prefs.shiftStart = localClockOf(teamShifts.start, teamShifts.timeZone);
  }
  teamTargetsMeta = {updatedAt:s.updatedAt ? Date.parse(s.updatedAt) : null, updatedBy:typeof s.updatedBy === 'string' ? s.updatedBy : null};
  return true;
}
if (SERVER_SETTINGS) applyTeamSettings(BOOT.workspace && BOOT.workspace.settings);

const jsonFetch = (url, init) => fetch(url, Object.assign({credentials:'same-origin', headers:{accept:'application/json', 'content-type':'application/json'}}, init));
// Someone changed the targets: fetch them and redraw
async function reloadTeamSettings(){
  if (!SERVER_SETTINGS) return;
  try { const r = await jsonFetch('/api/v1/settings'); if (r.ok && applyTeamSettings(await r.json())){ renderShift(); scheduleRefresh(); if (current === 'preferences' && (prefTab === 'sla' || prefTab === 'general')) renderPrefs(); } } catch(e){}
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
      <span class="muted" style="font-size:12.5px">${c.provider === 'teams' ? 'Microsoft Teams' : 'Slack'} · ${c.events.map(e => esc(CHAT_EVENTS[e] || ({test:'Test messages', reminder:'Handover reminders'}[e] || e))).join(', ')}</span></div></div>`).join('')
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

/* ---------- Shift times (Preferences → General) */
function teamShiftsField(){
  const s = teamShifts || {start:'14:00', timeZone:'UTC'}, dis = can('settings.sla') ? '' : 'disabled';
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input class="input" id="pTeamStart" type="time" value="${esc(s.start)}" style="width:120px" aria-label="Team shift change time" ${dis}>
    <input class="input" id="pTeamTz" value="${esc(s.timeZone)}" list="pTeamTzList" maxlength="64" style="width:200px" aria-label="Team time zone" ${dis}>
    <datalist id="pTeamTzList">${zones.map(z => `<option value="${esc(z)}">`).join('')}</datalist></div>
    <div class="muted" style="font-size:12px;margin-top:4px">Team-wide. On this computer that is ${esc(prefs.shiftStart)}. The server reminds the shift 30 minutes before it ends if no handover is signed.</div>`;
}
function bindTeamShifts(v){
  const st = $('#pTeamStart', v), tz = $('#pTeamTz', v); if (!st || !tz) return;
  const save = async () => {
    const start = st.value, timeZone = tz.value.trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !isTeamTz(timeZone)){ toast('Not saved', 'Use a time like 14:00 and a time zone such as Africa/Accra or UTC.', 'var(--crit)'); return; }
    if (teamShifts && start === teamShifts.start && timeZone === teamShifts.timeZone) return;
    let r;
    try { r = await jsonFetch('/api/v1/settings/shifts', {method:'POST', body:JSON.stringify({start, timeZone})}); }
    catch(e){ toast('Shift times not saved', 'The Watchfloor API could not be reached.', 'var(--crit)'); return; }
    if (!r.ok){ await apiTrouble(r); if (teamShifts){ st.value = teamShifts.start; tz.value = teamShifts.timeZone; } return; }
    applyTeamSettings(await r.json());
    toast('Saved for the whole team', `Shifts change at ${start} (${timeZone})`, 'var(--st-available)');
    renderShift(); renderPrefs(); scheduleRefresh();
  };
  st.addEventListener('change', save); tz.addEventListener('change', save);
}

/* ---------- Nightly statistics (Analytics → Operations) */
let serverStats = null, serverStatsError = '';
async function loadServerStats(){
  try { const r = await jsonFetch('/api/v1/stats/daily'); if (r.ok) serverStats = await r.json(); else serverStatsError = `The server answered ${r.status}.`; }
  catch(e){ serverStatsError = 'The Watchfloor API could not be reached.'; }
  if (current === 'analytics') renderAnalytics();
}
function serverStatsCard(){
  if (!SERVER_SETTINGS) return '';
  if (!serverStats){ if (!serverStatsError) loadServerStats(); return `<div class="card span-12"><div class="card-h"><h2>Daily figures from the server</h2></div><div class="card-b muted">${serverStatsError ? esc(serverStatsError) : 'Loading…'}</div></div>`; }
  const m = x => x === null ? '—' : fmtDur(x * MIN).trim();
  const rows = serverStats.items.slice(0, 14);
  return `<div class="card span-12"><div class="card-h"><h2>Daily figures from the server</h2><span class="muted">finished days · ${esc(serverStats.timeZone)} · worked out every night from the stored incidents</span></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Day</th><th class="num">Opened</th><th class="num">Closed</th><th class="num">Time to pick up</th><th class="num">Time to resolve</th><th class="num">Missed pick-up</th><th class="num">Missed resolve</th><th class="num">Handovers</th></tr></thead>
    <tbody>${rows.map(d => `<tr><td class="mono">${esc(d.day)}</td><td class="num">${d.opened}</td><td class="num">${d.closed}</td><td class="num">${m(d.ackMedianMinutes)}</td><td class="num">${m(d.resolveMedianMinutes)}</td><td class="num">${d.ackMissed}</td><td class="num">${d.resolveMissed}</td><td class="num">${d.handovers}</td></tr>`).join('')
      || '<tr><td colspan="8"><div class="empty">No finished days yet. The server stores each day once it is over.</div></td></tr>'}</tbody></table></div>
    <div class="card-b muted" style="font-size:12px">Times are medians. The charts below still use this page's sample history.</div></div>`;
}

/* ---------- Clean-up report (Preferences → Data & storage, administrators) */
let retentionReport = null, retentionError = '';
async function loadRetention(){
  try { const r = await jsonFetch('/api/v1/retention'); if (r.ok) retentionReport = await r.json(); else retentionError = `The server answered ${r.status}.`; }
  catch(e){ retentionError = 'The Watchfloor API could not be reached.'; }
  if (current === 'preferences' && prefTab === 'data') renderPrefs();
}
function retentionCard(){
  if (!SERVER_SETTINGS || !can('admin.users')) return '';
  if (!retentionReport){ if (!retentionError) loadRetention(); return `<div class="card"><div class="card-h"><h2>Keeping and deleting data on the server</h2></div><div class="card-b muted">${retentionError ? esc(retentionError) : 'Loading…'}</div></div>`; }
  const n = x => x.toLocaleString();
  return `<div class="card"><div class="card-h"><h2>Keeping and deleting data on the server</h2><span class="muted">checked once a day</span></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Data</th><th>Kept for</th><th class="num">Older than 30 days</th><th class="num">90 days</th><th class="num">1 year</th><th>Last run</th></tr></thead>
    <tbody>${retentionReport.categories.map(c => `<tr><td>${esc(c.label)}</td><td>${c.periodDays ? `${c.periodDays} days` : '<b style="font-weight:600">Kept</b> (no period set)'}</td>
      <td class="num">${n(c.olderThan.d30)}</td><td class="num">${n(c.olderThan.d90)}</td><td class="num">${n(c.olderThan.d365)}</td>
      <td class="muted">${c.lastRun ? `${new Date(Date.parse(c.lastRun.at)).toLocaleDateString()} · ${c.lastRun.deleted} deleted` : 'not yet'}</td></tr>`).join('')}
      <tr><td>Audit log</td><td><b style="font-weight:600">Always kept</b></td><td class="num muted">—</td><td class="num muted">—</td><td class="num muted">—</td><td class="muted">never deleted</td></tr></tbody></table></div>
    <div class="card-b muted" style="font-size:12px">Nothing is deleted until a period is set in the server's environment (RETENTION_*_DAYS). The counts show how much each period would remove, to help agree the periods with your data protection officer.</div></div>`;
}

/* ---------- The roster (ADR-0010): desks and presence are the server's in API mode */
// Applies the server's seating as a whole: desks are cleared first, so a swap never looks "taken"
function applyServerPeople(list){
  if (!Array.isArray(list)) return false;
  const floor = list.filter(p => p && p.onFloor && analystById[p.id]);
  floor.forEach(p => { analystById[p.id].desk = null; });
  floor.forEach(p => {
    const a = analystById[p.id];
    if (typeof p.desk === 'string' && DESKS.some(d => d.id === p.desk) && !ANALYSTS.some(x => x.desk === p.desk)) a.desk = p.desk;
    if (p.presence === 'online' || p.presence === 'away') a.presence = p.presence;
  });
  return true;
}
const peopleRedraw = () => { try { rebuildFloor3D(); } catch(e){} scheduleRefresh(); if (current === 'preferences' && prefTab === 'floor') renderPrefs(); };
// Someone else moved a person or marked them away: fetch the roster and redraw
async function reloadServerPeople(){
  if (!SERVER_SETTINGS) return;
  try { const r = await jsonFetch('/api/v1/people'); if (r.ok && applyServerPeople((await r.json()).items)) peopleRedraw(); } catch(e){}
}
// Moves someone to a desk or marks them away; the server answers with the whole roster
async function changePerson(id, change){
  let r;
  try { r = await jsonFetch(`/api/v1/people/${encodeURIComponent(id)}`, {method:'POST', body:JSON.stringify(change)}); }
  catch(e){ toast('Not saved', 'The Watchfloor API could not be reached.', 'var(--crit)'); peopleRedraw(); return false; }
  if (!r.ok){ await apiTrouble(r); peopleRedraw(); return false; }
  applyServerPeople((await r.json()).items);
  const a = analystById[id];
  if (change.desk) toast('Seating updated', `${a.name} → ${a.desk}`, 'var(--accent)');
  if (change.presence) toast(`${a.name} marked ${a.presence === 'away' ? 'away' : 'at desk'}`, '', 'var(--accent)');
  peopleRedraw();
  return true;
}

/* ---------- Evidence files (ADR-0011): attached in API mode when the server has storage for them */
const EVIDENCE_FILES = SERVER_SETTINGS && !!(BOOT.workspace && BOOT.workspace.features && BOOT.workspace.features.evidenceFiles);
const EVIDENCE_MAX_BYTES = 25 * 1024 * 1024;
const fmtBytes = n => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const evidenceFileUrl = (i, evId) => `/api/v1/incidents/${encodeURIComponent(i.id)}/evidence/${encodeURIComponent(evId)}/file`;
// Sends the file as it is; the server records its size and SHA-256. Resolves true when attached.
async function attachEvidenceFile(i, evId, file){
  if (!file || !file.size){ toast('Nothing attached', 'The file is empty.', 'var(--crit)'); return false; }
  if (file.size > EVIDENCE_MAX_BYTES){ toast('File too large', `Files can be up to 25 MB; this one is ${fmtBytes(file.size)}. Keep it in your evidence store and record where it is.`, 'var(--crit)'); return false; }
  toast('Attaching the file', `${file.name} (${fmtBytes(file.size)})`, 'var(--accent)');
  let r;
  try { r = await fetch(evidenceFileUrl(i, evId), {method:'POST', credentials:'same-origin', body:file,
    headers:{accept:'application/json', 'content-type':'application/octet-stream', 'x-file-name':encodeURIComponent(file.name)}}); }
  catch(e){ toast('File not attached', 'The Watchfloor API could not be reached.', 'var(--crit)'); return false; }
  if (!r.ok){ await apiTrouble(r); return false; }
  applyServerIncident(await r.json());
  toast('File attached', `${file.name}: its size and SHA-256 are recorded`, 'var(--st-available)');
  return true;
}
// Always saved as a download: evidence can be malware, so it is never opened in the page
async function downloadEvidenceFile(i, e){
  if (!e || !e.file) return false;
  let r;
  try { r = await fetch(evidenceFileUrl(i, e.id), {credentials:'same-origin'}); }
  catch(err){ toast('Download failed', 'The Watchfloor API could not be reached.', 'var(--crit)'); return false; }
  if (!r.ok){ await apiTrouble(r); return false; }
  const url = URL.createObjectURL(await r.blob()), a = document.createElement('a');
  a.href = url; a.download = e.file.name; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}
// The file part of one evidence record: its record and a download, or a way to attach one
function evidenceFileHtml(i, e, cU){
  if (e.file) return `<div class="ev-m ev-file">File <b>${esc(e.file.name)}</b> · ${fmtBytes(e.file.size)} · attached by ${esc(e.file.by || 'unknown')}${e.file.t ? ` ${whenTxt(e.file.t)}` : ''}
    <div class="mono ev-hash" title="SHA-256 of the file as attached">SHA-256 ${esc(e.file.sha256)}</div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px"><button class="btn sm" data-ev-download="${esc(e.id)}">Download</button>
    <span class="muted" style="font-size:12px">Saved as a download, never opened here. Treat it as possibly malicious: open it only in an isolated analysis environment.</span></div></div>`;
  if (!EVIDENCE_FILES || !cU || !isOpen(i)) return '';
  return `<div class="ev-m" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn sm" data-ev-attach="${esc(e.id)}">Attach file</button>
    <input type="file" hidden data-ev-file="${esc(e.id)}" aria-label="File for ${esc(e.name)}"><span class="muted" style="font-size:12px">up to 25 MB; it cannot be replaced once attached</span></div>`;
}
