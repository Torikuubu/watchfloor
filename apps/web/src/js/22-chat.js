/* =========================================================
   5. Teams and Slack alerts (simulated delivery)
   ========================================================= */
const CHAT_EVENTS = {critical:'New critical incident', high:'New high incident', help:'Help requested', breach:'SLA breached', agent:'Agent disconnected', handover:'Handover signed'};
const EV_COLOR = {critical:'#FF4D5E', high:'#FF8A3D', help:'#C084FC', breach:'#FF8A3D', agent:'#F2C14E', handover:'#7AA2FF', test:'#7AA2FF'};
const deliveries = [
  {t:T0 - 22*MIN, ch:'SOC – Critical alerts', provider:'teams', ev:'critical', title:'New critical incident: Malware detected by VirusTotal integration', body:'INC-4121 on wks-fin-12 · assigned to Chen Wei', incId:'INC-4121'},
  {t:T0 - 35*MIN, ch:'SOC – Critical alerts', provider:'teams', ev:'help', title:'Jonas Becker needs help', body:'INC-4123 · Kerberoasting: unusual service ticket requests', incId:'INC-4123'},
  {t:T0 - 38*MIN, ch:'SOC – Critical alerts', provider:'teams', ev:'critical', title:'New critical incident: Possible ransomware: mass file changes on share', body:'INC-4120 on fs-01 · assigned to Ama Owusu', incId:'INC-4120'},
  {t:T0 - 70*MIN, ch:'#soc-shift', provider:'slack', ev:'breach', title:'SLA breached: SSH brute force followed by successful login', body:'INC-4122 · owner Tomás Rivera · high', incId:'INC-4122'},
];
const breachSeen = new Set(incidents.filter(slaBreached).map(i => i.id));
function chatNotify(ev, title, body, incId){
  // In API mode the server sends Teams/Slack messages itself (ADR-0007); nothing is simulated here
  if (!ev || (API_MODE && !BOOT.error)) return;
  (prefs.channels || []).filter(c => c.on && c.events.includes(ev)).forEach(c => deliveries.unshift({t:now(), ch:c.name, provider:c.provider, ev, title, body, incId}));
  if (deliveries.length > 60) deliveries.length = 60;
  renderChatLog();
}
function chatLogHTML(){
  return deliveries.slice(0, 25).map(d => `<div class="log-item" style="--c:${EV_COLOR[d.ev] || '#7AA2FF'}"><i></i><span style="flex:1;min-width:0"><b style="font-weight:600">${esc(d.title)}</b><br><span class="muted">${d.provider === 'teams' ? 'Teams' : 'Slack'} · ${esc(d.ch)} · ${esc(CHAT_EVENTS[d.ev] || 'Test message')}</span></span><span class="mono muted" style="font-size:11px">${fmtClock(d.t)}</span></div>`).join('') || '<div class="empty">Nothing sent yet.</div>';
}
function chatPreviewHTML(d){
  if (!d) return '<div class="empty">Send a test to see a preview.</div>';
  const c = EV_COLOR[d.ev] || '#7AA2FF';
  if (d.provider === 'teams') return `<div class="msg-teams" style="--c:${c}"><div class="bar"></div><div class="in"><span class="muted" style="font-size:11.5px">Watchfloor · ${fmtClock(d.t)} · ${esc(d.ch)}</span><b>${esc(d.title)}</b><span>${esc(d.body)}</span>${d.incId ? `<div><span class="btn sm" style="pointer-events:none">Open ${d.incId} in Watchfloor</span></div>` : ''}</div></div>`;
  return `<div class="msg-slack" style="--c:${c}"><span class="prov" style="background:var(--accent);color:var(--accent-ink)">W</span><div style="display:flex;flex-direction:column;gap:4px;min-width:0"><span><b>Watchfloor</b> <span class="chip" style="font-size:10px;padding:0 5px">APP</span> <span class="muted" style="font-size:11.5px">${fmtClock(d.t)} · ${esc(d.ch)}</span></span><div class="att"><b>${esc(d.title)}</b><span>${esc(d.body)}</span>${d.incId ? `<span style="color:var(--accent)">Open ${d.incId} in Watchfloor</span>` : ''}</div></div></div>`;
}
function renderChatLog(){
  const el = $('#chatLog'); if (el) el.innerHTML = chatLogHTML();
  const pv = $('#chatPreview'); if (pv) pv.innerHTML = chatPreviewHTML(deliveries[0]);
}
function chatPane(){
  return `<div class="card"><div class="card-h"><h2>Channels</h2><span class="muted">where Watchfloor posts</span><div class="right"><button class="btn sm" id="chAdd">${ICON.plus}Add channel</button></div></div>
    ${prefs.channels.map(c => `<div class="channel">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="prov ${c.provider}" title="${c.provider === 'teams' ? 'Microsoft Teams' : 'Slack'}">${c.provider === 'teams' ? 'T' : 'S'}</span>
        <input class="input" maxlength="60" data-ch-name="${c.id}" value="${esc(c.name)}" aria-label="Channel name" style="flex:1 1 180px">
        <span class="toggle" title="Send to this channel"><input type="checkbox" data-ch-on="${c.id}" ${c.on ? 'checked' : ''} aria-label="Send to ${esc(c.name)}"><span></span></span>
        <button class="btn sm" data-ch-test="${c.id}">Send test</button><button class="btn sm danger" data-ch-del="${c.id}">Remove</button></div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${Object.entries(CHAT_EVENTS).map(([k, l]) => `<label class="chk"><input type="checkbox" data-ch-ev="${c.id}" value="${k}" ${c.events.includes(k) ? 'checked' : ''}>${l}</label>`).join('')}</div>
      <input class="input" type="password" autocomplete="off" data-ch-url="${c.id}" placeholder="${c.provider === 'teams' ? 'Teams Workflows webhook URL' : 'Slack incoming webhook URL'} (not saved in this demo)" aria-label="Webhook URL for ${esc(c.name)}">
    </div>`).join('') || '<div class="empty">No channels yet.</div>'}</div>
    <div class="grid"><div class="card span-6"><div class="card-h"><h2>Latest message preview</h2></div><div class="card-b" id="chatPreview">${chatPreviewHTML(deliveries[0])}</div></div>
      <div class="card span-6"><div class="card-h"><h2>Delivery log</h2><span class="muted">simulated</span></div><div class="card-b" id="chatLog" style="max-height:320px;overflow:auto">${chatLogHTML()}</div></div></div>
    <div class="note">In a real build the backend posts each message: Teams through a Workflows (Power Automate) webhook, Slack through an incoming webhook. A webhook URL works like a password, so it belongs in the backend's settings, never in the browser. This preview can't reach Teams or Slack, so messages only appear in the log.</div>`;
}
function bindChatPane(v){
  const ch = id => prefs.channels.find(c => c.id === id);
  $$('[data-ch-name]', v).forEach(el => el.addEventListener('change', () => { const c = ch(el.dataset.chName); c.name = cleanText(el.value, 60) || c.name; savePrefs(); toast('Saved', 'Channel renamed', 'var(--st-available)'); }));
  $$('[data-ch-on]', v).forEach(el => el.addEventListener('change', () => { const c = ch(el.dataset.chOn); c.on = el.checked; savePrefs(); toast('Saved', `${c.name} turned ${c.on ? 'on' : 'off'}`, 'var(--st-available)'); }));
  $$('[data-ch-ev]', v).forEach(el => el.addEventListener('change', () => { const c = ch(el.dataset.chEv); c.events = el.checked ? [...new Set([...c.events, el.value])] : c.events.filter(x => x !== el.value); savePrefs(); }));
  $$('[data-ch-test]', v).forEach(b => b.addEventListener('click', () => { const c = ch(b.dataset.chTest); deliveries.unshift({t:now(), ch:c.name, provider:c.provider, ev:'test', title:'Test message from Watchfloor', body:'If you can read this, the channel is set up correctly.'}); renderChatLog(); toast('Test added to the delivery log', "This preview can't reach Teams or Slack.", 'var(--accent)'); }));
  $$('[data-ch-del]', v).forEach(b => b.addEventListener('click', () => { prefs.channels = prefs.channels.filter(x => x.id !== b.dataset.chDel); savePrefs(); renderPrefs(); toast('Channel removed', '', 'var(--accent)'); }));
  const add = $('#chAdd', v); if (add) add.addEventListener('click', openChannelForm);
  if (!can('settings.notifications')) $$('#chAdd,[data-ch-name],[data-ch-on],[data-ch-ev],[data-ch-test],[data-ch-del],[data-ch-url]', v).forEach(el => { el.disabled = true; });
}
function openChannelForm(){
  const form = drawerForm('Teams &amp; Slack', 'Add channel', 'chForm', `
    <div class="field"><label for="cfProv">App</label><select class="select" id="cfProv"><option value="teams">Microsoft Teams</option><option value="slack">Slack</option></select></div>
    <div class="field"><label for="cfName">Channel name</label><input class="input" id="cfName" required maxlength="60" placeholder="For example: #soc-alerts" autocomplete="off"></div>
    <div class="field"><span class="lbl">Send these events</span><div style="display:flex;flex-wrap:wrap;gap:6px">${Object.entries(CHAT_EVENTS).map(([k, l]) => `<label class="chk"><input type="checkbox" name="cfEv" value="${k}" ${k === 'critical' || k === 'help' ? 'checked' : ''}>${l}</label>`).join('')}</div></div>`, 'Add channel');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = cleanText($('#cfName').value, 60); if (!name) return;
    prefs.channels.push({id:'c' + Date.now(), provider:$('#cfProv').value, name, on:true, events:$$('input[name="cfEv"]:checked', form).map(x => x.value)});
    savePrefs(); closeDrawer(); prefTab = 'chat'; renderPrefs(); toast('Channel added', name, 'var(--st-available)');
  });
}

