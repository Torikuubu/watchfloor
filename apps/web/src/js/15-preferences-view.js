/* =========================================================
   Preferences
   ========================================================= */
let prefTab = 'general';
function renderPrefs(){
  const tabs = [['general','General'],['sla','SLA targets'],['floor','Floor plan'],['notify','Notifications'],['chat','Teams & Slack'],['integrations','Wazuh (planned)'],['data','Data & storage']];
  const tog = (id, on) => `<span class="toggle"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span></span></span>`;
  const set = (title, sub, ctrl, forId) => `<div class="setting"><div class="txt"><b>${forId ? `<label for="${forId}">${title}</label>` : title}</b><span>${sub}</span></div>${ctrl}</div>`;
  const panes = {
    general: `<div class="card">
      ${set('Theme','Follow your system or pick one.', `<select class="select" id="pTheme"><option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option></select>`, 'pTheme')}
      ${set('Table density','Compact fits more incidents on screen.', `<select class="select" id="pDensity"><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select>`, 'pDensity')}
      ${set('24-hour clock','Show times as 14:05 instead of 2:05 PM.', tog('pH24', prefs.h24), 'pH24')}
      ${set('Live simulation','Generate sample alerts and incident updates so you can see the dashboard move.', tog('pLive', prefs.live), 'pLive')}
      ${set('Simulation speed','Seconds between simulated events.', `<input class="input" type="number" min="3" max="60" id="pInterval" value="${prefs.liveInterval}">`, 'pInterval')}
    </div>
    <div class="card">
      ${set('Shift name','Shown in the header and on the video wall.', `<input class="input" id="pShift" maxlength="40" value="${esc(prefs.shiftName)}">`, 'pShift')}
      ${set('Shift change time', `Shifts last 8 hours and change at this time, and every 8 hours after it. Right now: ${esc(prefs.shiftName)} ${shiftWindow('B')}.`, SERVER_SETTINGS ? teamShiftsField() : `<input class="input" id="pStart" type="time" value="${prefs.shiftStart}" style="width:140px" aria-label="Shift change time">`)}
      ${set('Analyst capacity','Open incidents per analyst before their workload shows as full.', `<input class="input" type="number" min="1" max="12" id="pCap" value="${prefs.capacity}">`, 'pCap')}
    </div>`,
    sla: `<div class="card"><div class="card-h"><h2>Time to resolve</h2><span class="muted">minutes · drives SLA bars and red desk lights</span></div>
      <div class="sla-grid">${Object.keys(SEV_LABEL).map(s => `<div class="field"><label for="sla-${s}">${SEV_LABEL[s]}</label><input class="input" type="number" min="5" id="sla-${s}" data-sla-key="${s}" value="${prefs.sla[s]}"></div>`).join('')}</div></div>
      <div class="card"><div class="card-h"><h2>Time to acknowledge</h2><span class="muted">minutes · target for first assignment</span></div>
      <div class="sla-grid">${Object.keys(SEV_LABEL).map(s => `<div class="field"><label for="ack-${s}">${SEV_LABEL[s]}</label><input class="input" type="number" min="1" id="ack-${s}" data-ack-key="${s}" value="${prefs.ack[s]}"></div>`).join('')}</div></div>
      <div class="note">A desk turns red when its analyst has an open critical or high incident that is not contained, or any incident past its resolve target.</div>${teamTargetsNote()}`,
    floor: `<div class="card">
      ${set('Default floor view','Which view opens first on the Analyst floor page.', `<select class="select" id="pFloorMode"><option value="3d">3D room</option><option value="2d">2D plan</option></select>`, 'pFloorMode')}
      ${set('Name labels','Show analyst names above desks.', tog('pLabels', prefs.labels), 'pLabels')}
      ${set('Pulse urgent desks','Red and violet desk lights pulse.', tog('pPulse', prefs.pulse), 'pPulse')}
      ${set('Auto-rotate 3D view','Slowly orbit the room, good for a wall display.', tog('pAuto', prefs.autoRotate), 'pAuto')}
      ${set('Shadows','Turn off on slower machines.', tog('pShadows', prefs.shadows), 'pShadows')}
    </div>
    <div class="card"><div class="card-h"><h2>Seating</h2><span class="muted">move analysts between desks</span></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Analyst</th><th>Role</th><th>Desk</th></tr></thead><tbody>
      ${ANALYSTS.map(a => `<tr><td>${esc(a.name)}</td><td class="muted">${esc(a.role)}</td><td><select class="select" data-seat="${a.id}" aria-label="Desk for ${esc(a.name)}">${DESKS.map(d => `<option value="${d.id}" ${d.id === a.desk ? 'selected' : ''}>${d.id}${analystAtDesk(d.id) && d.id !== a.desk ? ' (taken)' : ''}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table></div></div>`,
    notify: `<div class="card">
      ${set('New critical or high incident','Pop up a notification when one arrives.', tog('pNCrit', prefs.notifyCritical), 'pNCrit')}
      ${set('Help requests','When an analyst asks for help.', tog('pNHelp', prefs.notifyHelp), 'pNHelp')}
      ${set('Assignments','When an incident is assigned.', tog('pNAssign', prefs.notifyAssign), 'pNAssign')}
      ${set('Closed incidents','When an incident is resolved.', tog('pNResolve', prefs.notifyResolve), 'pNResolve')}
    </div>`,
    integrations: `<div class="perm-note">${ICON.lock}<span><b style="color:var(--fg)">Not connected.</b> Wazuh integration is a planned future phase. These fields are placeholders: nothing is sent anywhere and no data comes from Wazuh.</span></div>
    <div class="card">
      ${set('Wazuh server API','Used for agents, rules and decoders. Usually port 55000.', `<input class="input" id="pApi" maxlength="300" value="${esc(prefs.wazuhApi)}">`, 'pApi')}
      ${set('Wazuh indexer','Used to query alerts. Usually port 9200.', `<input class="input" id="pIdx" maxlength="300" value="${esc(prefs.indexer)}">`, 'pIdx')}
      ${set('Read-only API user','Create a dedicated user with read-only roles.', `<input class="input" id="pUser" maxlength="64" value="${esc(prefs.apiUser)}">`, 'pUser')}
      ${set('Verify TLS certificates','Keep on outside a throwaway lab.', tog('pTls', prefs.verifyTls), 'pTls')}
      <div class="setting"><div class="txt"><b>Connection</b><span id="connResult">This preview runs on sample data and does not contact any server.</span></div><button class="btn" id="pTest">Test connection</button></div>
    </div>
    <div class="note">Passwords and tokens are never stored in the browser. In a real build, a small backend holds the Wazuh credentials and the dashboard talks only to that backend.</div>`,
    chat: prefTab === 'chat' ? (SERVER_SETTINGS ? serverChatPane() : chatPane()) : '',
    data: retentionCard() + dataPane(set) + `<div class="card">
      ${set('Copy incidents as JSON','Copies every incident to your clipboard.', `<button class="btn" id="pCopy">Copy JSON</button>`)}
      ${set('Reset preferences','Restore every setting on this page to its default.', `<button class="btn danger" id="pResetPrefs">Reset preferences</button>`)}
    </div><textarea class="input" id="pCopyFallback" hidden style="min-height:160px;font-family:var(--font-mono);font-size:12px"></textarea>`,
  };
  $('#view-preferences').innerHTML = `<div class="prefs">
    <div class="prefs-nav" role="tablist">${tabs.map(([k,l]) => `<button role="tab" data-tab="${k}" aria-selected="${k === prefTab}">${l}</button>`).join('')}</div>
    <div class="prefs-pane">${panes[prefTab]}</div></div>`;
  const v = $('#view-preferences');
  v.querySelector('.prefs-nav').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b){ prefTab = b.dataset.tab; renderPrefs(); } });
  const bind = (id, key, fn) => { const el = $('#' + id, v); if (!el) return; el.addEventListener('change', () => {
    const raw = el.type === 'checkbox' ? el.checked : el.value, val = PREF_RULES[key] ? PREF_RULES[key](raw) : raw;
    if (val === undefined){ el.value = prefs[key]; el.setAttribute('aria-invalid', 'true'); toast('Not saved', PREF_HINT[key] || 'That value is not valid.', 'var(--crit)'); return; }
    el.removeAttribute('aria-invalid'); prefs[key] = val; if (el.type !== 'checkbox' && String(val) !== el.value) el.value = val; if (fn) fn(); savePrefs(); toast('Saved', '', 'var(--st-available)'); scheduleRefresh(); }); };
  if ($('#pTheme', v)){ $('#pTheme').value = prefs.theme; $('#pDensity').value = prefs.density; }
  if ($('#pFloorMode', v)) $('#pFloorMode').value = prefs.floorMode;
  bind('pTheme','theme', applyTheme); bind('pDensity','density', applyDensity); bind('pH24','h24');
  bind('pLive','live', restartLive); bind('pInterval','liveInterval', restartLive);
  bind('pShift','shiftName', renderShift); if (SERVER_SETTINGS) bindTeamShifts(v); else bind('pStart','shiftStart', renderShift); bind('pEnd','shiftEnd', renderShift); bind('pCap','capacity');
  bind('pFloorMode','floorMode'); bind('pLabels','labels'); bind('pPulse','pulse'); bind('pAuto','autoRotate'); bind('pShadows','shadows', applyShadows);
  bind('pNCrit','notifyCritical'); bind('pNHelp','notifyHelp'); bind('pNAssign','notifyAssign'); bind('pNResolve','notifyResolve');
  bind('pApi','wazuhApi'); bind('pIdx','indexer'); bind('pUser','apiUser'); bind('pTls','verifyTls');
  // API mode: the targets are the team's and are saved on the server (22c-server-settings.js)
  if (SERVER_SETTINGS) $$('[data-sla-key],[data-ack-key]', v).forEach(el => el.addEventListener('change', async () => {
    const kind = el.dataset.slaKey ? 'sla' : 'ack', sev = el.dataset.slaKey || el.dataset.ackKey;
    const minutes = clampInt(el.value, kind === 'sla' ? 5 : 1, 100000, prefs[kind][sev]);
    if (!(await saveTeamTargets(kind, sev, minutes))) el.value = prefs[kind][sev];
  }));
  else $$('[data-sla-key]', v).forEach(el => el.addEventListener('change', () => { prefs.sla[el.dataset.slaKey] = el.value = clampInt(el.value, 5, 100000, prefs.sla[el.dataset.slaKey]); savePrefs(); toast('Saved', 'SLA targets updated', 'var(--st-available)'); scheduleRefresh(); }));
  if (!SERVER_SETTINGS) $$('[data-ack-key]', v).forEach(el => el.addEventListener('change', () => { prefs.ack[el.dataset.ackKey] = el.value = clampInt(el.value, 1, 100000, prefs.ack[el.dataset.ackKey]); savePrefs(); toast('Saved', '', 'var(--st-available)'); }));
  $$('[data-seat]', v).forEach(el => el.addEventListener('change', () => {
    const a = analystById[el.dataset.seat], to = el.value, other = analystAtDesk(to);
    if (SERVER_SETTINGS){ changePerson(a.id, {desk:to}); return; } // API mode: the server seats people (ADR-0010)
    if (other && other !== a) other.desk = a.desk;
    a.desk = to; toast('Seating updated', `${a.name} → ${to}${other && other !== a ? `, ${other.name} → ${other.desk}` : ''}`, 'var(--accent)');
    rebuildFloor3D(); renderPrefs(); scheduleRefresh();
  }));
  const lockIf = (sel, perm) => { if (!can(perm)) $$(sel, v).forEach(el => { el.disabled = true; }); };
  lockIf('[data-sla-key],[data-ack-key]', 'settings.sla');
  lockIf('#pApi,#pIdx,#pUser,#pTls,#pTest', 'settings.integrations');
  lockIf('[data-seat]', 'floor.manage');
  const needs = {sla:['settings.sla','change SLA targets'], integrations:['settings.integrations','change the Wazuh connection'], floor:['floor.manage','change seating'], chat:SERVER_SETTINGS ? null : ['settings.notifications','change Teams and Slack alerts']}[prefTab];
  if (prefTab === 'chat') (SERVER_SETTINGS ? bindServerChatPane : bindChatPane)(v);
  if (needs && !can(needs[0])) $('.prefs-pane', v).insertAdjacentHTML('afterbegin', `<div class="perm-note">${ICON.lock}<span>Your role (${esc(roleOf(me()).name)}) can see these settings but can't ${needs[1]}.</span></div>`);
  const t = $('#pTest', v); if (t) t.addEventListener('click', () => { $('#connResult').textContent = `Not tested: this preview cannot reach ${prefs.wazuhApi}. Run Watchfloor with a backend inside your lab network to connect.`; });
  bindDataPane(v);
  const cp = $('#pCopy', v); if (cp) cp.addEventListener('click', () => {
    const json = JSON.stringify(incidents.map(({alerts, ...r}) => r), null, 2);
    const fb = () => { const ta = $('#pCopyFallback'); ta.hidden = false; ta.value = json; ta.select(); toast('Select and copy', 'Your browser blocked the clipboard, so the JSON is shown below.', 'var(--med)'); };
    try { navigator.clipboard.writeText(json).then(() => toast('Copied', `${incidents.length} incidents copied as JSON`, 'var(--st-available)'), fb); } catch(e){ fb(); }
  });
  const rp = $('#pResetPrefs', v); if (rp) rp.addEventListener('click', () => {
    Object.assign(prefs, JSON.parse(JSON.stringify(DEFAULT_PREFS))); savePrefs(); applyTheme(); applyDensity(); applyShadows(); restartLive(); renderShift(); renderPrefs(); toast('Preferences reset', '', 'var(--accent)');
  });
}


/* ---------- Data & storage */
let dataResetArm = {};
function dataPane(set){
  const u = storageUsage(), kb = b => b < 1024 ? b + ' B' : (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB';
  const LABEL = {world:'Incidents, alerts, automation runs, seating', 'world.damaged':'Damaged save set aside (kept for inspection)', access:'Users, roles and audit log', prefs:'Preferences', playbooks:'Playbooks', handovers:'Signed handovers', handoverDraft2:'Handover draft',
    huntSaved:'Saved hunting queries', huntFindings:'Hunting findings', intelState:'Threat-intel status changes', termHistory:'Terminal history', termSnippets:'Terminal snippets', notifRead:'Notification read state', notifEvents:'Notification history', ovFilter:'Overview filters', ovOpen:'Overview sections shown', simBannerHidden:'Sample-data banner hidden', collapsed:'Sidebar collapsed', schema:'Data format version'};
  const st = storageState;
  return `<div class="card"><div class="card-h"><h2>What is saved</h2><span class="muted">in this browser only · ${kb(u.total)}</span></div><div class="card-b">
    <div class="perm-note" style="margin:0 0 12px">${ICON.lock}<span>${st.ok ? `Your work is saved automatically${st.savedAt ? ', last at ' + fmtClockS(st.savedAt) : ''}. It stays in this browser: another browser or device starts from the sample.` : `<b style="color:var(--crit)">Not saving.</b> ${esc(st.lastError || 'Browser storage is unavailable.')} Changes stay on screen until you reload.`}${st.restored ? ` Session restored from ${fmtDur(now() - st.restored).trim()} ago.` : ''}${st.damaged ? ' A damaged save was set aside and the sample was loaded instead.' : ''}</span></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Stored</th><th class="num">Size</th></tr></thead><tbody>${u.items.map(([k, b]) => `<tr><td>${esc(LABEL[k] || k)} <span class="muted mono" style="font-size:11px">${esc(k)}</span></td><td class="num">${kb(b)}</td></tr>`).join('') || '<tr><td colspan="2"><div class="empty">Nothing saved yet.</div></td></tr>'}</tbody></table></div></div></div>
    <div class="card">
      ${set('Start over with fresh sample data','Removes incidents, alerts, runs, handovers, hunting work, intel changes, terminal history and notifications. Keeps your preferences, users, roles and playbooks.', `<button class="btn" id="pResetSample">Reset sample data</button>`)}
      ${can('admin.users') ? set('Reset everything','Also resets preferences, users, roles, audit log and playbooks.', `<button class="btn danger" id="pResetAll">Reset everything</button>`) : ''}
    </div>`;
}
function bindDataPane(v){
  const arm = (id, all) => { const b = $('#' + id, v); if (!b) return; b.addEventListener('click', () => {
    if (Date.now() - (dataResetArm[id] || 0) > 4000){ dataResetArm[id] = Date.now(); b.textContent = 'Click again to confirm'; b.classList.add('danger'); return; }
    logAudit(all ? 'Reset all saved data' : 'Reset sample data', null, 'access'); resetSampleData(all);
  }); };
  arm('pResetSample', false); arm('pResetAll', true);
}
