
/* =========================================================
   Incident investigation workspace (#case)
   One page per incident: story, correlated alerts, scope, IOCs,
   evidence, response actions, playbook, activity and closure.
   Every change is written to the incident's activity log with who did it.
   ========================================================= */
let caseId = null;
let caseCloseOpen = false;
const LIFECYCLE = [['new','New'], ['triage','Triage'], ['in_progress','Investigating'], ['contained','Contained'], ['closed','Closed']];
const NEXT_STEP = {new:['triage','Start triage'], triage:['in_progress','Start investigating'], in_progress:['contained','Mark contained'], contained:[null,'Close incident']};
const ACTION_STATE = {planned:'Planned', in_progress:'In progress', done:'Done', skipped:'Not needed'};
const VERDICT_TONE = {'Malicious':'var(--crit)', 'Compromised':'var(--crit)', 'Compromised host':'var(--crit)', 'Suspicious':'var(--high)', 'At risk':'var(--high)', 'Benign':'var(--st-available)'};

function logActivity(i, text, c, by){ i.timeline.push({t:now(), text, c:c || 'var(--accent)', by:by || meName()}); i.updated = now(); if (!by || by === meName()) i.userTouched = true; saveWorld(); }

function openCase(id, close){
  if (!incidents.some(x => x.id === id)){ toast(`${id} is not in the current data`, 'It came from an earlier sample session that has since been reset.', 'var(--med)'); return; }
  if (!incidents.some(i => i.id === id)) return;
  closeDrawer();
  pushNav();
  caseId = id; caseCloseOpen = !!close;
  go('case', true);
}
function escalate(i, ownerId){
  if (i.escalation === ownerId) return;
  i.escalation = ownerId || null;
  if (ownerId){ i.escalatedAt = now(); i.escalatedBy = me().analyst || i.assignee || null; }
  if (ownerId){
    const o = analystById[ownerId];
    logActivity(i, `Escalated to ${o.name} (${o.role})`, 'var(--st-help)');
    notify(`${i.id} escalated to ${o.name}`, i.title, 'var(--st-help)', i.id);
    chatNotify('help', `${i.id} escalated to ${o.name}`, `${i.title} · ${PRIORITY_LABEL[i.priority]}`, i.id);
  } else logActivity(i, 'Escalation removed', 'var(--faint)');
  refresh();
}
function closeIncident(i, reason, lessons){
  i.closure = {reason, lessons, by:meName(), t:now()};
  setStatus(i, reason === 'fp_tuning' || reason === 'benign' ? 'false_positive' : 'resolved', meName());
  logActivity(i, `Closed: ${CLOSE_REASONS[reason]}`, 'var(--st-available)');
}

// Collapse consecutive identical alerts into one row with a count and a time range.
const groupChain = ch => ch.reduce((g, c) => {
  const last = g[g.length - 1];
  if (last && last.rule === c.rule && last.desc === c.desc && last.agent === c.agent){ last.n += c.n; last.t2 = c.t; }
  else g.push(Object.assign({}, c, {t2:c.t}));
  return g;
}, []);
function caseActivity(i){
  return [...i.timeline, ...i.notes.map(n => ({t:n.t, text:n.text, by:n.by || 'Analyst', note:true, c:'var(--fg)'}))].sort((p, q) => q.t - p.t);
}
const whenTxt = t => (now() - t > 20 * HR ? new Date(t).toLocaleDateString([], {day:'numeric', month:'short'}) + ' ' : '') + fmtClock(t);

function renderCase(){
  const root = $('#view-case');
  const i = incidents.find(x => x.id === caseId);
  if (!i){
    root.innerHTML = `<div class="noaccess"><h2>Pick an incident to investigate</h2><p style="margin:0">Open any incident and choose <b>Open investigation</b>.</p><button class="btn" data-go="incidents">Go to incidents</button></div>`;
    return;
  }
  const cA = can('incidents.assign'), cU = can('incidents.update') && isOpen(i), cC = can('incidents.close');
  const a = i.assignee && analystById[i.assignee], esc0 = i.escalation && analystById[i.escalation];
  const stepIdx = isOpen(i) ? LIFECYCLE.findIndex(s => s[0] === i.status) : 4;
  const ackTarget = i.created + prefs.ack[i.severity] * MIN;
  const ackTxt = i.ackAt ? (i.ackAt <= ackTarget ? `Met · picked up after ${fmtDur(i.ackAt - i.created)}` : `Missed · picked up after ${fmtDur(i.ackAt - i.created)}`) : (now() > ackTarget ? `Overdue by ${fmtDur(now() - ackTarget)}` : `${fmtDur(ackTarget - now())} left`);
  const ackTone = i.ackAt ? (i.ackAt <= ackTarget ? 'good' : 'critical') : (now() > ackTarget ? 'critical' : 'warning');
  const next = NEXT_STEP[i.status];
  const pb = playbookFor(i), pr = pbProgress(i);
  const agent = AGENTS.find(x => x.name === i.host);
  const groups = ['Containment', 'Remediation'];
  const prevScroll = $('#content').scrollTop;

  root.innerHTML = `
  <div class="card case-head">
    <div class="case-top">
      <span class="mono muted">${i.id}</span>${sevPill(i.severity)}<span class="chip prio-${i.priority}" data-tip="Priority combines severity with how critical the asset is (${ASSET_TIER(i.host)}).">${PRIORITY_LABEL[i.priority]}</span>${statusTag(i.status)}
      ${i.help ? `<span class="st st-help">Help requested</span>` : ''}
      <span class="sample-tag" style="margin-left:auto" data-tip="This incident and everything in it is simulated sample data.">Simulated</span>
    </div>
    <h2 class="case-title">${esc(i.title)}</h2>
    <div class="case-meta">
      <div><span>Owner</span>${whoCell(i.assignee)}</div>
      <div><span>Escalation owner</span>${esc0 ? whoCell(esc0.id) : '<span class="muted">None</span>'}</div>
      <div><span>Opened</span><b>${whenTxt(i.created)}</b><em>open ${fmtDur((isOpen(i) ? now() : i.resolvedAt) - i.created)}</em></div>
      <div><span>Last update</span><b>${whenTxt(i.updated)}</b><em>${fmtDur(now() - i.updated)} ago</em></div>
      <div><span>Asset</span><b class="mono">${esc(i.host)}</b><em>${ASSET_LABEL(i.host)} · ${ASSET_TIER(i.host)}</em></div>
    </div>
    <ol class="lifecycle" aria-label="Incident lifecycle">${LIFECYCLE.map(([k, l], n) => `<li class="${n < stepIdx ? 'past' : n === stepIdx ? 'now' : ''}"><i></i><span>${n === 4 && !isOpen(i) ? STATUS[i.status] : l}</span></li>`).join('')}</ol>
    <div class="case-targets">
      <div data-tip="Target to pick up a ${SEV_LABEL[i.severity].toLowerCase()} incident: ${fmtDur(prefs.ack[i.severity] * MIN)}"><span>Respond target</span><span class="stat-word s-${ackTone}">${ackTxt}</span></div>
      <div data-tip="Target to resolve a ${SEV_LABEL[i.severity].toLowerCase()} incident: ${fmtDur(prefs.sla[i.severity] * MIN)}"><span>Resolve target · ${fmtClock(slaDue(i))}</span>${slaCell(i)}</div>
    </div>
    <div class="actions-row case-actions">
      <select class="select" id="cAssign" aria-label="Owner" ${cA && isOpen(i) ? '' : 'disabled'}><option value="">Unassigned</option>${ANALYSTS.map(x => `<option value="${x.id}" ${x.id === i.assignee ? 'selected' : ''}>${esc(x.name)} · ${x.tier} · ${openFor(x.id).length} open${x.presence === 'away' ? ' · away' : ''}</option>`).join('')}</select>
      <select class="select" id="cEscalate" aria-label="Escalation owner" ${cU ? '' : 'disabled'}><option value="">No escalation</option>${ANALYSTS.filter(x => /L3|Lead|Hunt/.test(x.tier)).map(x => `<option value="${x.id}" ${x.id === i.escalation ? 'selected' : ''}>Escalate to ${esc(x.name)} · ${esc(x.role)}</option>`).join('')}</select>
      ${can('terminal.use') ? `<button class="btn" id="cTerm" data-tip="Open the analyst terminal with ${i.id} as context">${ICON.terminal}Terminal</button>` : ''}
      ${isOpen(i) && next ? `<button class="btn primary" id="cNext" ${next[0] ? (cU ? '' : 'disabled') : (cC ? '' : 'disabled')}>${next[1]}</button>` : ''}
      ${isOpen(i) && next && next[0] ? `<button class="btn" id="cCloseBtn" ${cC ? '' : 'disabled'}>Close incident</button>` : ''}
      ${isOpen(i) ? `<button class="btn" id="cHelp" ${cU ? '' : 'disabled'}>${ICON.hand}${i.help ? 'Clear help request' : 'Request help'}</button>` : `<button class="btn" id="cReopen" ${cC ? '' : 'disabled'}>Reopen</button>`}
      ${a && can('floor.view') ? `<button class="btn" id="cLocate">${ICON.pin}Owner on floor</button>` : ''}
    </div>
  </div>

  ${caseCloseOpen && isOpen(i) ? `<form class="card case-close" id="closeForm">
    <div class="card-h"><h2>Close ${i.id}</h2><span class="muted">a reason is required, and lessons learned help the next shift</span></div>
    <div class="card-b" style="display:grid;gap:12px">
      <div class="field"><label for="clReason">Closure reason</label><select class="select" id="clReason">${Object.entries(CLOSE_REASONS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
      <div class="field"><label for="clLessons">Lessons learned</label><textarea class="input" id="clLessons" required minlength="10" maxlength="800" placeholder="What would have caught this sooner or stopped it? Any rule, process or configuration change?"></textarea></div>
      ${i.actions.some(x => x.state === 'planned' || x.state === 'in_progress') ? `<div class="perm-note">${ICON.lock}<span>${i.actions.filter(x => x.state === 'planned' || x.state === 'in_progress').length} response actions are still open. They will be marked "Not needed" when you close.</span></div>` : ''}
      <div class="actions-row"><button class="btn primary" type="submit">Close incident</button><button class="btn" type="button" id="clCancel">Cancel</button></div>
    </div></form>` : ''}

  <div class="case-grid">
    <div class="case-main">
      <div class="card"><div class="card-h"><h2>What happened</h2><span class="muted">${esc(i.tactic)} · ${i.tech} ${esc(i.techName)}</span></div>
        <div class="card-b"><p class="case-story">${esc(i.story || i.desc)}</p></div></div>

      <div class="card"><div class="card-h"><h2>Correlated alerts</h2><span class="muted">${i.alertCount} alert${i.alertCount === 1 ? '' : 's'} in ${i.chain.length} group${i.chain.length === 1 ? '' : 's'}, oldest first</span>${can('incidents.view') ? `<div class="right"><button class="link-btn" ${J('alerts', {q:i.id.toLowerCase()})}>In alert stream</button></div>` : ''}</div>
        <div class="card-b"><ol class="chain">${groupChain(i.chain).map(c => `<li><span class="t mono">${fmtClockS(c.t)}${c.t2 !== c.t ? `<br><span class="muted">→ ${fmtClockS(c.t2)}</span>` : ''}</span><span class="lvl" style="--c:${lvlColor(c.level)}">${c.level}</span>
          <div><b>${esc(c.desc)}</b>${c.n > 1 ? ` <span class="chip mono">×${c.n}</span>` : ''}<div class="muted" style="font-size:12px">Rule ${c.rule} · ${esc(c.agent)} · ${esc(c.ip)} · <span class="why">Linked because: ${esc(c.why)}</span></div></div></li>`).join('')}</ol></div></div>

      <div class="card"><div class="card-h"><h2>Response actions</h2><span class="muted">${i.actions.filter(x => x.state === 'done').length} of ${i.actions.length} done</span></div>
        <div class="card-b" style="display:grid;gap:14px">
          ${groups.map(g => `<div><div class="sec-h">${g}</div><div class="acts">${i.actions.filter(x => x.kind === g).map(x => `<div class="act ${x.state}"><span class="txt">${esc(x.text)}${x.by && x.state !== 'planned' ? `<em>${esc(x.by)}${x.t ? ' · ' + fmtClock(x.t) : ''}</em>` : ''}</span>
            <select class="select" data-act="${x.id}" aria-label="State of: ${esc(x.text)}" ${cU ? '' : 'disabled'}>${Object.entries(ACTION_STATE).map(([k, v]) => `<option value="${k}" ${k === x.state ? 'selected' : ''}>${v}</option>`).join('')}</select>${runBtn(i, x, cU)}</div>`).join('') || '<div class="muted" style="font-size:12.5px">None yet.</div>'}</div></div>`).join('')}
          ${cU ? `<form class="toolbar" id="actForm"><select class="select" id="actKind" aria-label="Action type"><option>Containment</option><option>Remediation</option></select><input class="input" id="actText" maxlength="160" placeholder="Add an action, for example: Block the sender domain" style="flex:1 1 240px" aria-label="Action" autocomplete="off"><button class="btn" type="submit">${ICON.plus}Add action</button></form>` : ''}
          <p class="muted" style="margin:0;font-size:12px">Actions are records of what analysts did or plan to do. "Run (simulated)" only writes a log entry: Watchfloor is not connected to any firewall, EDR, directory or mail system.</p>
        </div></div>

      ${pb ? `<div class="card"><div class="card-h"><h2>Playbook · ${esc(pb.name)}</h2><span class="muted">${pr.done} of ${pr.total} steps</span></div><div class="card-b">
        <div class="progress" style="margin-bottom:10px"><i style="width:${pr.pct}%"></i></div>
        <ul class="steps">${pb.steps.map(s => { const d = (i.done || []).includes(s.id); return `<li class="${d ? 'done' : ''}"><input type="checkbox" data-cstep="${s.id}" id="cstep-${s.id}" ${d ? 'checked' : ''} ${cU ? '' : 'disabled'}><span class="ph">${esc(s.phase)}</span><label class="txt" for="cstep-${s.id}">${esc(s.text)}</label></li>`; }).join('')}</ul></div></div>` : ''}

      <div class="card"><div class="card-h"><h2>Activity and notes</h2><span class="muted">audit trail: every change, who made it and when</span></div>
        <div class="card-b">
          ${cU || can('incidents.update') ? `<form id="noteForm" class="note-form"><label for="cNote" class="sec-h" style="margin:0">Investigation note</label><textarea class="input" id="cNote" maxlength="2000" placeholder="What did you check, what did you find, what is next?" ${can('incidents.update') ? '' : 'disabled'}></textarea><div><button class="btn primary sm" type="submit" ${can('incidents.update') ? '' : 'disabled'}>Add note</button></div></form>` : ''}
          <ul class="activity">${caseActivity(i).map(e => `<li class="${e.note ? 'note' : ''}" style="--c:${e.c || 'var(--accent)'}"><span class="t mono">${whenTxt(e.t)}</span><span class="m"></span><div>${e.note ? '<span class="chip" style="margin-right:6px">Note</span>' : ''}${esc(e.text)}<div class="by">${esc(e.by || 'System')}</div></div></li>`).join('')}</ul>
        </div></div>
    </div>

    <aside class="case-side">
      <div class="card"><div class="card-h"><h2>Scope</h2></div><div class="card-b" style="display:grid;gap:12px">
        <div><div class="sec-h">Affected users</div>${i.users.length ? `<div class="list">${i.users.map(u => { const p = PEOPLE[u] || {name:u, dept:'', role:''}; return `<div class="item" style="cursor:default"><span class="avatar sm">${p.service ? 'SA' : initials(p.name)}</span><span class="grow"><span class="title">${esc(p.name)}${p.service ? ' <span class="chip" style="font-size:10.5px">service account</span>' : ''}</span><span class="sub">${esc(p.role)}${p.dept ? ' · ' + esc(p.dept) : ''}</span></span></div>`; }).join('')}</div>` : '<div class="muted" style="font-size:12.5px">No user accounts involved.</div>'}</div>
        <div><div class="sec-h">Hosts and systems</div><div class="list">${i.systems.map(h => { const ag = AGENTS.find(x => x.name === h); return `<${ag && can('agents.view') ? `button class="item" data-agent="${ag.id}" data-tip="Open agent health for ${esc(h)}"` : 'div class="item" style="cursor:default"'}><span class="grow"><span class="title mono">${esc(h)}</span><span class="sub">${ASSET_LABEL(h)} · ${ASSET_TIER(h)}</span></span>${ag ? `<span class="status" style="--c:${AGENT_STATE[agentState(ag)].c}"><i></i>${AGENT_STATE[agentState(ag)].label}</span>` : ''}</${ag && can('agents.view') ? 'button' : 'div'}>`; }).join('')}</div></div>
      </div></div>

      <div class="card"><div class="card-h"><h2>Indicators of compromise</h2><span class="muted">${i.iocs.length}</span></div><div class="card-b">
        ${i.iocs.length ? `<div class="iocs">${i.iocs.map((o, k) => `<div class="ioc"><div class="ioc-h"><span class="muted">${esc(o.type)}</span><span class="st" style="--c:${VERDICT_TONE[o.verdict] || 'var(--muted)'}">${esc(o.verdict)}</span></div><div class="ioc-v mono"><span>${esc(o.value)}</span><button class="icon-btn ghost" data-copy-ioc="${k}" aria-label="Copy ${esc(o.type)} ${esc(o.value)}" style="width:26px;height:26px">${ICON.copy}</button></div>${o.note ? `<div class="muted" style="font-size:12px">${esc(o.note)}</div>` : ''}</div>`).join('')}</div>` : '<div class="muted" style="font-size:12.5px">No indicators recorded.</div>'}
        ${cU ? `<form class="mini-form" id="iocForm"><select class="select" id="iocType" aria-label="Indicator type">${['IP address','Domain','URL path','SHA-256','Account','File path','Process'].map(t => `<option>${t}</option>`).join('')}</select><input class="input" id="iocVal" maxlength="200" placeholder="Value" aria-label="Indicator value" autocomplete="off"><button class="btn sm" type="submit">${ICON.plus}Add</button></form>` : ''}
      </div></div>

      <div class="card"><div class="card-h"><h2>Evidence</h2><span class="muted">${i.evidence.length}</span></div><div class="card-b">
        ${i.evidence.length ? `<div class="list">${i.evidence.map(e => `<div class="item" style="cursor:default;align-items:flex-start"><span class="grow"><span class="title" style="white-space:normal">${esc(e.name)}</span><span class="sub">${esc(e.kind)} · ${esc(e.by)} · ${whenTxt(e.t)}${e.detail ? `<br><span class="mono" style="word-break:break-all">${esc(e.detail)}</span>` : ''}</span></span></div>`).join('')}</div>` : '<div class="muted" style="font-size:12.5px">No evidence recorded.</div>'}
        ${cU ? `<form class="mini-form" id="evForm"><select class="select" id="evKind" aria-label="Evidence type">${['Log export','File sample','Memory image','Screenshot','Email','PCAP','Report'].map(t => `<option>${t}</option>`).join('')}</select><input class="input" id="evName" maxlength="160" placeholder="What was collected" aria-label="Evidence description" autocomplete="off"><button class="btn sm" type="submit">${ICON.plus}Add</button></form><p class="muted" style="margin:6px 0 0;font-size:12px">Records what was collected and where it is kept. Files are not uploaded in this prototype.</p>` : ''}
      </div></div>

      <div class="card"><div class="card-h"><h2>Closure</h2></div><div class="card-b">
        ${i.closure && !isOpen(i) ? `<div style="display:grid;gap:8px"><div><span class="sec-h">Reason</span><div>${esc(CLOSE_REASONS[i.closure.reason] || i.closure.reason)}</div></div><div><span class="sec-h">Lessons learned</span><div>${esc(i.closure.lessons || 'None recorded.')}</div></div><div class="muted" style="font-size:12px">Closed by ${esc(i.closure.by)} · ${whenTxt(i.closure.t)}</div></div>`
          : `<p class="muted" style="margin:0;font-size:12.5px">Open. Closing requires a reason and lessons learned.</p>${cC ? `<button class="btn sm" id="cCloseSide" style="margin-top:10px">Close incident</button>` : ''}`}
      </div></div>
    </aside>
  </div>`;

  requestAnimationFrame(() => { $('#content').scrollTop = prevScroll; });
  const on = (sel, ev, fn) => { const el = $(sel, root); if (el) el.addEventListener(ev, fn); };
  on('#cAssign', 'change', e => { assign(i, e.target.value || null, meName()); renderCase(); });
  on('#cEscalate', 'change', e => { escalate(i, e.target.value); renderCase(); });
  on('#cNext', 'click', () => { if (next[0]) { setStatus(i, next[0], meName()); renderCase(); } else { caseCloseOpen = true; renderCase(); } });
  ['#cCloseBtn', '#cCloseSide'].forEach(s => on(s, 'click', () => { caseCloseOpen = true; renderCase(); $('#content').scrollTop = 0; }));
  on('#cHelp', 'click', () => { setHelp(i, !i.help); renderCase(); });
  on('#cReopen', 'click', () => { setStatus(i, 'triage', meName()); logActivity(i, 'Reopened', 'var(--high)'); renderCase(); });
  on('#cLocate', 'click', () => { selectDesk(a.desk, true); pushNav(); go('floor', true); });
  on('#clCancel', 'click', () => { caseCloseOpen = false; renderCase(); });
  on('#closeForm', 'submit', e => {
    e.preventDefault();
    const lessons = cleanText($('#clLessons').value, 2000, true);
    if (lessons.length < 10){ $('#clLessons').focus(); toast('Add lessons learned', 'Write at least a sentence so the next shift can learn from it.', 'var(--crit)'); return; }
    i.actions.forEach(x => { if (x.state === 'planned' || x.state === 'in_progress'){ x.state = 'skipped'; } });
    caseCloseOpen = false;
    closeIncident(i, $('#clReason').value, lessons);
    toast(`${i.id} closed`, CLOSE_REASONS[i.closure.reason], 'var(--st-available)');
    renderCase();
  });
  on('#cTerm', 'click', () => termOpenFor(i.id));
  $$('[data-run-act]', root).forEach(b => b.addEventListener('click', () => { requestRun(i, i.actions.find(y => y.id === b.dataset.runAct)); renderCase(); }));
  $$('[data-act]', root).forEach(sel => sel.addEventListener('change', () => {
    const x = i.actions.find(y => y.id === sel.dataset.act); if (!x) return;
    x.state = sel.value; x.by = meName(); x.t = now();
    if (x.state === 'done' && x.kind === 'Containment' && !i.respondAt) i.respondAt = now();
    logActivity(i, `${x.kind} action "${x.text}" marked ${ACTION_STATE[x.state].toLowerCase()}`, x.state === 'done' ? 'var(--st-available)' : 'var(--accent)');
    renderCase();
  }));
  on('#actForm', 'submit', e => {
    e.preventDefault();
    const text = cleanText($('#actText').value, 160); if (!text) return;
    const x = {id:i.id + '-a' + Date.now(), kind:$('#actKind').value, text, state:'planned', by:meName(), t:now()};
    i.actions.push(x); logActivity(i, `${x.kind} action added: ${text}`); renderCase();
  });
  $$('[data-cstep]', root).forEach(cb => cb.addEventListener('change', () => {
    const s = pb.steps.find(x => x.id === cb.dataset.cstep); if (!s) return;
    i.done = i.done || [];
    if (cb.checked){ if (!i.done.includes(s.id)) i.done.push(s.id); logActivity(i, `Playbook step done: ${s.text}`, 'var(--st-available)'); }
    else { i.done = i.done.filter(x => x !== s.id); logActivity(i, `Playbook step reopened: ${s.text}`, 'var(--faint)'); }
    renderCase();
  }));
  on('#noteForm', 'submit', e => {
    e.preventDefault();
    const v = cleanText($('#cNote').value, 2000, true); if (!v) return;
    i.notes.push({t:now(), text:v, by:meName()}); i.updated = now(); renderCase(); toast('Note added', i.id, 'var(--accent)');
  });
  on('#iocForm', 'submit', e => {
    e.preventDefault();
    const v = cleanText($('#iocVal').value, 300); if (!v) return;
    const o = {type:$('#iocType').value, value:v, verdict:'Suspicious', note:`Added by ${meName()}`, firstSeen:now()};
    i.iocs.push(o); logActivity(i, `Indicator added: ${o.type} ${v}`); renderCase();
  });
  on('#evForm', 'submit', e => {
    e.preventDefault();
    const v = cleanText($('#evName').value, 160); if (!v) return;
    i.evidence.push({name:v, kind:$('#evKind').value, by:meName(), t:now()}); logActivity(i, `Evidence recorded: ${v}`); renderCase();
  });
  $$('[data-copy-ioc]', root).forEach(b => b.addEventListener('click', () => copyText(i.iocs[+b.dataset.copyIoc].value, 'Copied', i.iocs[+b.dataset.copyIoc].value)));
}
