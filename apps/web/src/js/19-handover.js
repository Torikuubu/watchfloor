/* =========================================================
   2. Shift handover
   The outgoing shift records, per the handover template:
     1 unresolved incidents (with a note per incident)
     2 ongoing investigations (auto: progress, open actions, last activity)
     3 pending actions (auto from incidents + free text)
     4 important observations
     5 recommended next steps
   The draft stays in this browser until the handover is signed off.
   In API mode signed handovers are kept by the server (ADR-0006): it works out the
   incident facts itself and every open page sees a new handover.
   ========================================================= */
const HO_ON_SERVER = API_MODE && !BOOT.error;
const handoversFromServer = list => cleanHandovers((list || []).map(h => handoverFromServer(h, s => STATUS[s] || s))) || [];
let handovers = HO_ON_SERVER ? handoversFromServer(BOOT.workspace && BOOT.workspace.handovers) : cleanHandovers(store.get('handovers', null));
// After someone signs a handover: fetch the list again and show it
async function reloadServerHandovers(){
  if (!HO_ON_SERVER) return;
  try {
    const r = await fetch('/api/v1/handovers', {credentials:'same-origin', headers:{accept:'application/json'}});
    if (!r.ok) return;
    handovers = handoversFromServer((await r.json()).items);
    if (current === 'handover' && !$('#view-handover').contains(document.activeElement)) renderHandover();
  } catch(e){}
}
const HO_EMPTY = {incNotes:{}, observations:'', pending:'', nextSteps:''};
let hoDraft = (() => {
  const d = cleanHandoverDraft(store.get('handoverDraft2', null));
  if (d) return d;
  const old = store.get('handoverDraft', ''); // earlier versions kept one free-text note
  return Object.assign(clone(HO_EMPTY), {observations:cleanText(old, 4000, true)});
})();
const saveHoDraft = () => store.set('handoverDraft2', hoDraft);
let handoverTo = 'Shift C';
let hoSignArm = 0;
// The shift running now, on the 8-hour grid from Preferences (see 05b-roster.js)
function shiftStartTime(){ return shiftStartOf(now()); }
if (!handovers) handovers = [
  {t:shiftStartTime() + 4*MIN, by:crewLead('A').name, shift:'Shift A', window:shiftWindow('A'), to:'Shift B', counts:{opened:9, closed:11, open:12, breached:0, help:1, down:3},
    observations:'The VPN gateway is seeing steady password spraying from 203.0.113.0/24. The block list was updated at 12:40.',
    pending:'Infra ticket open for srv-backup-01 (agent down since the weekend).', nextSteps:'Keep an eye on vpn-gw-01 authentication alerts and finish the ransomware tabletop follow-ups with Ama.',
    incidents:[{id:'INC-4098', title:'Password spraying against VPN gateway', priority:'P2', owner:'Tomás Rivera', status:'In progress', note:'Source range blocked; watch for any success.'}]},
  {t:shiftStartTime() - 8*HR + 6*MIN, by:crewLead('C').name, shift:'Shift C', window:shiftWindow('C'), to:'Shift A', counts:{opened:5, closed:4, open:14, breached:1, help:0, down:3},
    observations:'Quiet night. One phishing wave at 02:10: three users clicked and their passwords were reset.', pending:'', nextSteps:'The Kerberoasting rule now ignores the backup service account. Confirm there are no false negatives.', incidents:[]},
];
function handoverData(){
  const start = shiftStartTime();
  const open = incidents.filter(isOpen);
  const events = [];
  incidents.forEach(i => i.timeline.forEach(e => { if (e.t >= start && !/^First correlated alert|^Incident opened|^Opened by correlation/.test(e.text)) events.push({t:e.t, inc:i, text:e.text, c:e.c, by:e.by}); }));
  events.sort((a, b) => b.t - a.t);
  const investigating = open.filter(i => i.status === 'in_progress' || i.status === 'contained').sort((p, q) => sevSortKey(p) - sevSortKey(q));
  const pendingActions = open.flatMap(i => (i.actions || []).filter(x => x.state === 'planned' || x.state === 'in_progress').map(x => ({i, x})));
  return {start, open, events, investigating, pendingActions,
    opened:incidents.filter(i => i.created >= start), closed:incidents.filter(i => i.resolvedAt && i.resolvedAt >= start),
    breached:open.filter(slaBreached), help:open.filter(i => i.help), unassigned:open.filter(i => !i.assignee), down:AGENTS.filter(agentDown)};
}
const lastUpdate = i => { const e = [...i.timeline, ...i.notes.map(n => ({t:n.t, text:'Note: ' + n.text}))].sort((a, b) => b.t - a.t)[0]; return e ? e.text : ''; };
const urgentNoNote = d => d.open.filter(i => (i.priority === 'P1' || i.priority === 'P2') && !(hoDraft.incNotes[i.id] || '').trim());

function renderHandover(){
  const d = handoverData(), cW = can('handover.write'), dis = cW ? '' : 'disabled';
  const byOwner = {};
  d.open.forEach(i => { const k = i.assignee || '_none'; (byOwner[k] = byOwner[k] || []).push(i); });
  const owners = Object.keys(byOwner).sort((p, q) => p === '_none' ? -1 : q === '_none' ? 1 : STATE_ORDER.indexOf(analystState(analystById[p])) - STATE_ORDER.indexOf(analystState(analystById[q])));
  const missing = urgentNoNote(d);
  const pb = i => pbProgress(i);
  const sec = (n, title, sub, body, cls = 'span-12') => `<div class="card ${cls} ho-sec"><div class="card-h"><span class="ho-n">${n}</span><h2>${title}</h2><span class="muted">${sub}</span></div><div class="card-b">${body}</div></div>`;

  $('#view-handover').innerHTML = `
    <div class="card"><div class="card-h" style="flex-wrap:wrap;gap:12px"><div><h2>${esc(prefs.shiftName)} handover</h2><span class="muted" style="font-size:12.5px">${shiftWindow('B')} · started ${fmtClock(d.start)} · prepared by ${esc(meName())}</span></div>
      <div class="right" style="flex-wrap:wrap"><label class="muted" for="hoTo" style="font-size:12.5px">Handing over to</label><input class="input" id="hoTo" maxlength="40" value="${esc(handoverTo)}" style="width:120px" ${dis}>
      <button class="btn" id="hoCopy">${ICON.copy}Copy as text</button><button class="btn primary" id="hoSign" ${cW ? '' : 'disabled title="Your role cannot sign off handovers"'}>${ICON.check}Sign off handover</button></div></div>
      ${missing.length && cW ? `<div class="card-b" style="padding-top:0"><div class="perm-note" style="border-color:color-mix(in srgb,var(--high) 50%,var(--line))">${ICON.hand}<span>${missing.length} P1/P2 incident${missing.length === 1 ? ' has' : 's have'} no handover note yet: ${missing.map(i => i.id).join(', ')}.</span></div></div>` : ''}</div>
    ${cW ? '' : `<div class="perm-note">${ICON.lock}<span>Your role (${esc(roleOf(me()).name)}) can read the handover but can't write it or sign it off.</span></div>`}
    <div class="kpis">
      ${kpiBtn('', J('incidents', {status:'all'}), 'Opened this shift', d.opened.length, `since ${fmtClock(d.start)}`, 'Show all incidents')}
      ${kpiBtn('', J('incidents', {status:'closed'}), 'Closed this shift', d.closed.length, 'resolved or false positive', 'Show closed incidents')}
      ${kpiBtn('', J('incidents', {status:'open'}), 'Still open', d.open.length, `${d.unassigned.length} unassigned`, 'Show open incidents')}
      ${kpiBtn(d.breached.length ? 'bad' : '', J('incidents', {status:'breached'}), 'Past SLA', d.breached.length, 'hand these over first', 'Show breached incidents')}
      ${kpiBtn(d.pendingActions.length ? 'warn' : '', '', 'Pending actions', d.pendingActions.length, 'response actions not done', 'See section 3')}
    </div>
    <div class="grid">
      ${sec(1, 'Unresolved incidents', 'unassigned first, then most urgent · add what the next shift must do', owners.map(k => {
        const a = k === '_none' ? null : analystById[k], list = byOwner[k].sort((p, q) => sevSortKey(p) - sevSortKey(q));
        return `<div class="owner"><div class="owner-h">${a ? `<span class="avatar sm ring" style="--ring:${STATE[analystState(a)].color}">${initials(a.name)}</span><b style="font-weight:600">${esc(a.name)}</b><span class="muted" style="font-size:12px">${a.tier} · desk ${a.desk}${a.presence === 'away' ? ' · away' : ''}</span>` : `<span class="avatar sm" style="background:color-mix(in srgb,var(--high) 20%,transparent);color:var(--high)">!</span><b style="font-weight:600">Unassigned queue</b>`}<span class="muted mono" style="margin-left:auto;font-size:12px">${list.length}</span></div>
          ${list.map(i => `<div class="ho-inc"><button class="item link-like" data-inc="${i.id}" style="padding:4px 0"><span class="chip prio-${i.priority}">${i.priority}</span><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · ${STATUS[i.status]} · open ${fmtDur(now() - i.created)}${slaBreached(i) ? ' · <b style="color:var(--crit)">past SLA</b>' : ''}${i.help ? ' · <b style="color:var(--st-help)">help requested</b>' : ''}</span></span></button>
            <input class="input ho-note" data-honote="${i.id}" value="${esc(hoDraft.incNotes[i.id] || '')}" maxlength="300" placeholder="Handover note. Last activity: ${esc(lastUpdate(i)).slice(0, 90)}" aria-label="Handover note for ${i.id}" ${dis}></div>`).join('')}</div>`; }).join('') || '<div class="empty">No open incidents.</div>')}
      ${sec(2, 'Ongoing investigations', 'in progress or contained', `<div class="list">${d.investigating.map(i => { const p = pb(i), acts = (i.actions || []).filter(x => x.state !== 'done' && x.state !== 'skipped').length; return `<button class="item" data-inc="${i.id}"><span class="chip prio-${i.priority}">${i.priority}</span><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · ${i.assignee ? esc(analystById[i.assignee].name) : 'unassigned'} · ${STATUS[i.status]} · playbook ${p.done}/${p.total} · ${acts} open action${acts === 1 ? '' : 's'} · last: ${esc(lastUpdate(i)).slice(0, 80)}</span></span><span class="progress" style="width:80px"><i style="width:${p.pct}%"></i></span></button>`; }).join('') || '<div class="empty" style="padding:14px">No investigations in progress.</div>'}</div>`, 'span-7')}
      ${sec(3, 'Pending actions', 'from open incidents, plus anything else', `<div class="list" style="max-height:240px;overflow:auto">${d.pendingActions.map(({i, x}) => `<button class="item" data-inc="${i.id}" style="padding:7px 0"><span class="st" style="--c:${x.state === 'in_progress' ? 'var(--st-working)' : 'var(--muted)'};min-width:86px">${ACTION_STATE[x.state]}</span><span class="grow"><span class="title">${esc(x.text)}</span><span class="sub"><span class="mono">${i.id}</span> · ${x.kind}</span></span></button>`).join('') || '<div class="empty" style="padding:14px">No pending response actions.</div>'}</div>
        <label class="sec-h" for="hoPending" style="display:block;margin-top:12px">Other pending actions</label><textarea class="input ho-text" id="hoPending" data-hofield="pending" maxlength="1500" placeholder="Tickets waiting on other teams, calls to return, reports due" ${dis}>${esc(hoDraft.pending)}</textarea>`, 'span-5')}
      ${sec(4, 'Important observations', 'patterns, noise, anything unusual', `<textarea class="input ho-text" id="hoObs" data-hofield="observations" maxlength="2000" placeholder="For example: password spraying against the VPN gateway continued all shift from 203.0.113.0/24" ${dis}>${esc(hoDraft.observations)}</textarea>`, 'span-6')}
      ${sec(5, 'Recommended next steps', 'what the next shift should do first', `<textarea class="input ho-text" id="hoNext" data-hofield="nextSteps" maxlength="2000" placeholder="For example: confirm srv-backup-01 is back before the 02:00 backup run" ${dis}>${esc(hoDraft.nextSteps)}</textarea>`, 'span-6')}
      <div class="card span-7"><div class="card-h"><h2>What changed this shift</h2><span class="muted">${d.events.length} updates</span></div><div class="card-b" style="max-height:360px;overflow:auto"><ul class="timeline">${d.events.slice(0, 30).map(e => `<li style="--c:${e.c || 'var(--accent)'}"><span class="t">${fmtClock(e.t)}</span><span class="m"></span><span><button class="link-btn mono" data-inc="${e.inc.id}">${e.inc.id}</button> ${esc(e.text)}${e.by ? ` <span class="muted">· ${esc(e.by)}</span>` : ''}</span></li>`).join('') || '<div class="empty">No updates yet.</div>'}</ul></div></div>
      ${can('agents.view') ? `<div class="card span-5"><div class="card-h"><h2>Agents needing attention</h2><span class="muted">${d.down.length}</span></div><div class="card-b"><div class="list">${d.down.map(a => `<button class="item" data-agent="${a.id}"><span class="status" style="--c:${AGENT_STATE[agentState(a)].c};min-width:120px"><i></i>${AGENT_STATE[agentState(a)].label}</span><span class="grow"><span class="title mono">${esc(a.name)}</span><span class="sub">last event ${agoTxt(a.lastEvent)}</span></span></button>`).join('') || '<div class="empty" style="padding:14px">All agents reporting.</div>'}</div></div></div>` : ''}
      <div class="card span-12"><div class="card-h"><h2>Previous handovers</h2><span class="muted">${handovers.length}</span></div><div class="card-b">${handovers.map(h => `<details class="ho-prev"><summary><b style="font-weight:600">${esc(h.shift)} → ${esc(h.to)}</b><span class="muted" style="font-size:12.5px">${esc(h.window)} · signed by ${esc(h.by)} at ${new Date(h.t).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:!prefs.h24})}</span><span class="chip" style="margin-left:auto">${h.counts.opened} opened · ${h.counts.closed} closed · ${h.counts.open} open · ${h.counts.breached} past SLA</span></summary>
        <div class="ho-prev-b">${(h.incidents || []).length ? `<div><div class="sec-h">Unresolved incidents</div>${h.incidents.map(x => `<div style="font-size:13px;padding:3px 0"><span class="mono">${esc(x.id)}</span> <span class="chip prio-${esc(x.priority)}">${esc(x.priority)}</span> ${esc(x.title)} · ${esc(x.owner)} · ${esc(x.status)}${x.note ? `<div class="muted">→ ${esc(x.note)}</div>` : ''}</div>`).join('')}</div>` : ''}
          ${[['Important observations', h.observations || h.notes], ['Pending actions', h.pending], ['Recommended next steps', h.nextSteps]].filter(x => x[1]).map(([t, v]) => `<div><div class="sec-h">${t}</div><p style="margin:0;white-space:pre-line">${esc(v)}</p></div>`).join('')}</div></details>`).join('')}</div></div>
    </div>`;

  const v = $('#view-handover');
  $$('[data-honote]', v).forEach(el => el.addEventListener('input', () => { hoDraft.incNotes[el.dataset.honote] = el.value; saveHoDraft(); }));
  $$('[data-hofield]', v).forEach(el => el.addEventListener('input', () => { hoDraft[el.dataset.hofield] = el.value; saveHoDraft(); }));
  $('#hoTo').addEventListener('input', e => { handoverTo = e.target.value; });
  $('#hoCopy').addEventListener('click', () => copyText(handoverText(d), 'Handover copied', 'Paste it into email, Teams or your ticketing tool.'));
  $('#hoSign').addEventListener('click', () => {
    if (!can('handover.write')) return;
    const gaps = urgentNoNote(d);
    if (gaps.length && Date.now() - hoSignArm > 5000){
      hoSignArm = Date.now(); $('#hoSign').innerHTML = `${ICON.check}Sign off anyway`;
      toast('Some urgent incidents have no note', `${gaps.map(i => i.id).join(', ')}. Click again to sign off anyway.`, 'var(--high)');
      return;
    }
    hoSignArm = 0;
    if (HO_ON_SERVER) return signOnServer(d);
    const h = {t:now(), by:meName(), shift:prefs.shiftName, window:shiftWindow('B'), to:cleanText(handoverTo, 40) || 'Next shift',
      counts:{opened:d.opened.length, closed:d.closed.length, open:d.open.length, breached:d.breached.length, help:d.help.length, down:d.down.length},
      incidents:d.open.sort((p, q) => sevSortKey(p) - sevSortKey(q)).map(i => ({id:i.id, title:i.title, priority:i.priority, owner:i.assignee ? analystById[i.assignee].name : 'Unassigned', status:STATUS[i.status], note:(hoDraft.incNotes[i.id] || '').trim()})),
      observations:hoDraft.observations.trim(), pending:[...d.pendingActions.map(({i, x}) => `${i.id}: ${x.text}`), hoDraft.pending.trim()].filter(Boolean).join('\n'), nextSteps:hoDraft.nextSteps.trim()};
    handovers.unshift(h); store.set('handovers', handovers.slice(0, 20));
    handoverSigned(h);
  });
}
function handoverSigned(h){
  hoDraft = clone(HO_EMPTY); saveHoDraft();
  chatNotify('handover', `${h.shift} handover signed by ${h.by}`, `${h.counts.open} open (${h.counts.breached} past SLA), ${h.counts.closed} closed this shift.${h.nextSteps ? ' Next: ' + h.nextSteps.slice(0, 140) : ''}`);
  toast('Handover signed', `${h.shift} → ${h.to}`, 'var(--st-available)');
  renderHandover();
}
// API mode: the server records the incident facts itself; this page sends the notes and what only it knows
let hoSending = false;
async function signOnServer(d){
  if (hoSending) return;
  hoSending = true;
  const notes = {};
  d.open.forEach(i => { const n = (hoDraft.incNotes[i.id] || '').trim(); if (n) notes[i.id] = n; });
  const body = {shift:cleanText(prefs.shiftName, 40) || 'Shift', window:cleanText(shiftWindow('B'), 20), to:cleanText(handoverTo, 40) || 'Next shift',
    shiftStart:new Date(d.start).toISOString(), notes, observations:hoDraft.observations.trim(), pending:hoDraft.pending.trim(), nextSteps:hoDraft.nextSteps.trim(),
    breached:d.breached.length, agentsDown:d.down.length};
  let r;
  try { r = await fetch('/api/v1/handovers', {method:'POST', credentials:'same-origin', headers:{accept:'application/json', 'content-type':'application/json'}, body:JSON.stringify(body)}); }
  catch(e){ hoSending = false; toast('Handover not signed', 'The Watchfloor API could not be reached. Your draft is kept.', 'var(--crit)'); return; }
  hoSending = false;
  if (!r.ok){ await apiTrouble(r); return; }
  const [h] = handoversFromServer([await r.json()]);
  if (!h) return;
  handovers = [h, ...handovers.filter(x => x.id !== h.id)].slice(0, 20);
  handoverSigned(h);
}
function handoverText(d){
  const L = [];
  L.push(`WATCHFLOOR SHIFT HANDOVER (SIMULATED DATA) · ${prefs.shiftName} (${shiftWindow('B')}) → ${handoverTo || 'next shift'}`);
  L.push(`Prepared by ${meName()} on ${new Date().toLocaleString()}`, '');
  L.push(`Summary: ${d.opened.length} opened, ${d.closed.length} closed, ${d.open.length} still open (${d.breached.length} past SLA, ${d.unassigned.length} unassigned, ${d.help.length} help request${d.help.length === 1 ? '' : 's'}). ${d.down.length} agents not reporting.`);
  L.push('', '1. UNRESOLVED INCIDENTS');
  d.open.slice().sort((p, q) => sevSortKey(p) - sevSortKey(q)).forEach(i => { L.push(`- ${i.id} [${i.priority}] ${i.title} (${i.host}) · ${i.assignee ? analystById[i.assignee].name : 'unassigned'} · ${STATUS[i.status]}${slaBreached(i) ? ' · PAST SLA' : ''}`); if ((hoDraft.incNotes[i.id] || '').trim()) L.push(`    → ${hoDraft.incNotes[i.id].trim()}`); });
  L.push('', '2. ONGOING INVESTIGATIONS');
  d.investigating.forEach(i => { const p = pbProgress(i); L.push(`- ${i.id} ${i.title} · playbook ${p.done}/${p.total} · last: ${lastUpdate(i)}`); });
  L.push('', '3. PENDING ACTIONS');
  d.pendingActions.forEach(({i, x}) => L.push(`- ${i.id}: ${x.text} (${ACTION_STATE[x.state]})`));
  if (hoDraft.pending.trim()) L.push(hoDraft.pending.trim());
  L.push('', '4. IMPORTANT OBSERVATIONS', hoDraft.observations.trim() || '(none)');
  L.push('', '5. RECOMMENDED NEXT STEPS', hoDraft.nextSteps.trim() || '(none)');
  if (d.down.length){ L.push('', 'AGENTS NOT REPORTING'); d.down.forEach(a => L.push(`- ${a.name} (${AGENT_STATE[agentState(a)].label}) · last event ${agoTxt(a.lastEvent)}`)); }
  return L.join('\n');
}
function copyText(text, okTitle, okBody){
  const fallback = () => {
    drawerInc = null; $('#drawer').dataset.forInc = '';
    $('#drawer').innerHTML = `<div class="drawer-h"><div style="flex:1"><h2>Copy this text</h2><span class="muted" style="font-size:12.5px">Your browser blocked automatic copying. Select it and press Ctrl+C.</span></div><button class="icon-btn" data-close aria-label="Close">${ICON.x}</button></div><div class="drawer-b"><textarea class="input" id="copyBox" readonly style="width:100%;min-height:60vh;font-family:var(--font-mono);font-size:12px"></textarea></div>`;
    $('#copyBox').value = text;
    $('#drawer [data-close]').addEventListener('click', closeDrawer);
    $('#drawer').classList.add('open'); $('#scrim').classList.add('on');
    setTimeout(() => { $('#copyBox').focus(); $('#copyBox').select(); }, 60);
  };
  try { navigator.clipboard.writeText(text).then(() => toast(okTitle, okBody, 'var(--st-available)'), fallback); } catch(e){ fallback(); }
}
