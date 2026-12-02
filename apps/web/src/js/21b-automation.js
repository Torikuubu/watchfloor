/* =========================================================
   Response automation (simulated)
   Some response actions match an automation. "Running" one only
   writes a log and changes the action's state after a short delay:
   Watchfloor is not connected to any firewall, EDR, directory or
   mail system, and nothing outside this page is touched.
   ========================================================= */
const AUTO_ACTIONS = [
  {id:'block', label:'Block indicator', system:'Firewall / proxy / DNS', re:/^(Block|Sinkhole)\b/i, approval:false, hint:'"Block" or "Sinkhole"'},
  {id:'isolate', label:'Isolate host', system:'Endpoint protection (EDR)', re:/^Isolate\b/i, approval:true, hint:'"Isolate"'},
  {id:'disable', label:'Disable account', system:'Directory', re:/^(Disable|Lock)\b(?! the task)/i, approval:true, hint:'"Disable" or "Lock" (accounts)'},
  {id:'reset', label:'Reset password and sessions', system:'Directory', re:/^(Reset|Revoke)\b/i, approval:true, hint:'"Reset" or "Revoke"'},
  {id:'purge', label:'Remove message from mailboxes', system:'Mail', re:/^Remove the message from all mailboxes/i, approval:true, hint:'"Remove the message from all mailboxes"'},
];
const RUN_STATE = {pending:'Waiting for approval', running:'Running', succeeded:'Succeeded', failed:'Failed', rejected:'Rejected'};
const RUN_C = {pending:'var(--st-help)', running:'var(--accent)', succeeded:'var(--st-available)', failed:'var(--crit)', rejected:'var(--faint)'};
const autoFor = x => x && (x.state === 'planned' || x.state === 'in_progress' || x.state === 'done') ? AUTO_ACTIONS.find(a => a.re.test(x.text)) || null : null;
let runSeq = 1000;
const RUNS = [];
let runFilter = {state:'all', kind:'all'}, pbTab = 'playbooks';
function newRun(i, x, auto, by, t){
  const r = {id:'RUN-' + (++runSeq), inc:i.id, act:x.id, kind:auto.id, text:x.text, state:auto.approval ? 'pending' : 'running', requestedBy:by, requestedAt:t, log:[{t, text:`Requested by ${by}${auto.approval ? '. Needs approval from a second person.' : '. No approval needed for this action.'}`}]};
  RUNS.unshift(r); return r;
}
// Seed: past runs for actions already done, one waiting for approval, one that failed.
// When a saved session was restored, its runs are used instead.
if (WORLD && WORLD.runs){ RUNS.push(...WORLD.runs); runSeq = Math.max(runSeq, WORLD.runSeq, ...WORLD.runs.map(r => +r.id.slice(4))); }
else (() => {
  incidents.slice().reverse().forEach(i => (i.actions || []).forEach(x => {
    const a = autoFor(x); if (!a || x.state !== 'done') return;
    const t = (x.t || i.created) - 4 * 60e3, by = x.by || 'Watchfloor';
    const r = newRun(i, x, a, by, t);
    if (a.approval){ r.approvedBy = 'Shift lead'; r.log.push({t:t + 90e3, text:'Approved by Shift lead'}); }
    r.state = 'succeeded'; r.finishedAt = t + 2 * 60e3; r.log.push({t:t + 100e3, text:`Simulated ${a.system} call sent`}, {t:r.finishedAt, text:'Simulated result: succeeded'});
  }));
  const open = incidents.filter(i => isOpen(i));
  const pick = (skip) => { for (const i of open) for (const x of i.actions || []){ const a = autoFor(x); if (a && a.approval && x.state !== 'done' && !RUNS.some(r => r.act === x.id) && i.id !== skip) return [i, x, a]; } return null; };
  const p = pick();
  if (p){ const [i, x, a] = p, who = i.assignee ? analystById[i.assignee].name : 'Watchfloor'; newRun(i, x, a, who, now() - 6 * 60e3); x.state = 'in_progress'; }
  const f = pick(p && p[0].id);
  if (f){ const [i, x, a] = f, who = i.assignee ? analystById[i.assignee].name : 'Watchfloor', t = now() - 38 * 60e3;
    const r = newRun(i, x, a, who, t); r.approvedBy = 'Shift lead'; r.state = 'failed'; r.finishedAt = t + 3 * 60e3;
    r.log.push({t:t + 2 * 60e3, text:'Approved by Shift lead'}, {t:t + 150e3, text:`Simulated ${a.system} call sent`}, {t:r.finishedAt, text:'Simulated result: failed. The target did not respond (sample failure). Retry, or do it by hand and mark the action done.'}); }
})();
const pendingRuns = () => RUNS.filter(r => r.state === 'pending');
// Did the signed-in person ask for this run? In API mode the server says so by account
// (ADR-0004: names are never compared); in the standalone demo it is the display name.
const isMyRun = r => API_MODE ? r.mine === true : r.requestedBy === meName();

/* ---------- API mode: runs are requested and decided by the server (ADR-0004) */
// Replace or add runs from the server, keeping the same objects where they exist
function applyServerRuns(list, replaceAll){
  const fresh = list.map(runFromServer);
  if (replaceAll) RUNS.length = 0;
  fresh.forEach(r => { const old = RUNS.find(x => x.id === r.id); if (old) Object.assign(old, r); else RUNS.unshift(r); });
  RUNS.sort((a, b) => b.requestedAt - a.requestedAt);
  scheduleRefresh();
  if (current === 'playbooks') renderPlaybooks();
}
async function apiRunCall(url, body, done){
  let r;
  try { r = await apiFetch(url, {method:'POST', body:JSON.stringify(body)}); }
  catch(e){ toast('Not sent', 'The Watchfloor API could not be reached.', 'var(--crit)'); return null; }
  if (!r.ok){ await apiTrouble(r); return null; }
  const run = await r.json();
  applyServerRuns([run]);
  if (done) done(run);
  return run;
}
// Fetches the whole list again (after a live update)
let runsReload = null;
function reloadServerRuns(){
  if (runsReload) return runsReload;
  runsReload = apiFetch('/api/v1/runs').then(r => r.ok ? r.json() : null).then(b => {
    if (!b) return;
    const before = new Set(RUNS.filter(r => r.state === 'pending').map(r => r.id));
    applyServerRuns(b.items, true);
    // Tell the approver about requests that are new and theirs to decide
    RUNS.filter(r => r.state === 'pending' && !before.has(r.id) && !isMyRun(r) && can('automation.approve'))
      .forEach(r => notify(`${r.id} needs your approval`, `${r.text} (${r.inc}) · asked by ${r.requestedBy} · see Approvals`, RUN_C.pending, r.inc));
  }).catch(() => {}).finally(() => { runsReload = null; });
  return runsReload;
}
function requestRun(i, x){
  const a = autoFor(x); if (!a || !can('incidents.update')) return;
  if (API_MODE) return apiRunCall(`/api/v1/incidents/${encodeURIComponent(i.id)}/runs`, {action:x.id}, run => {
    refetchIncident(i.id);
    toast(run.state === 'pending' ? 'Approval needed' : 'Running (simulated)', `${run.id} · ${x.text}${run.state === 'pending' ? ' · waiting for a second person' : ''}`, RUN_C[run.state]);
  });
  if (RUNS.some(r => r.act === x.id && (r.state === 'pending' || r.state === 'running'))){ toast('Already requested', x.text, 'var(--accent)'); return; }
  const r = newRun(i, x, a, meName(), now());
  if (x.state === 'planned') setActionState(i, x, 'in_progress', meName(), false);
  logActivity(i, `Simulated automation requested: ${a.label} (${r.id})${a.approval ? ', waiting for approval' : ''}`);
  if (a.approval){ toast('Approval needed', `${r.id} · ${x.text}`, RUN_C.pending); notify(`${r.id} needs approval`, `${x.text} (${i.id}) · see Approvals`, RUN_C.pending, i.id); }
  else startRun(r);
  scheduleRefresh();
}
function approveRun(r, ok){
  if (!can('automation.approve') || r.state !== 'pending') return;
  if (isMyRun(r)){ toast('Needs a second person', 'You requested this run, so someone else has to approve it.', 'var(--st-help)'); return; }
  if (API_MODE) return apiRunCall(`/api/v1/runs/${encodeURIComponent(r.id)}/decision`, {approve:!!ok}, run => {
    refetchIncident(run.incident);
    toast(`${run.id} ${ok ? 'approved' : 'rejected'}`, run.text, RUN_C[run.state]);
  });
  decideRun(r, ok, meName());
}
// Records the decision of `by` (already checked: allowed, and not the person who asked) and runs it if approved
function decideRun(r, ok, by){
  if (r.state !== 'pending') return;
  const i = incidents.find(y => y.id === r.inc);
  if (ok){ r.approvedBy = by; r.log.push({t:now(), text:`Approved by ${by}`}); if (i) logActivity(i, `Simulated automation ${r.id} approved by ${by}`, 'var(--accent)'); startRun(r); }
  else {
    r.state = 'rejected'; r.finishedAt = now(); r.log.push({t:now(), text:`Rejected by ${by}`});
    if (i){ const x = i.actions.find(y => y.id === r.act); if (x && x.state === 'in_progress') setActionState(i, x, 'planned', by, false); logActivity(i, `Simulated automation ${r.id} rejected by ${by}`, 'var(--faint)'); }
  }
  scheduleRefresh(); if (current === 'playbooks') renderPlaybooks();
}
function startRun(r){
  const a = AUTO_ACTIONS.find(y => y.id === r.kind);
  r.state = 'running'; r.log.push({t:now(), text:`Simulated ${a.system} call sent`});
  setTimeout(() => finishRun(r), 3500);
}
function finishRun(r){
  const i = incidents.find(y => y.id === r.inc), x = i && i.actions.find(y => y.id === r.act), ok = Math.random() < .85;
  r.state = ok ? 'succeeded' : 'failed'; r.finishedAt = now();
  r.log.push({t:now(), text:ok ? 'Simulated result: succeeded' : 'Simulated result: failed. The target did not respond (sample failure). Retry, or do it by hand and mark the action done.'});
  if (i && x){
    if (ok) setActionState(i, x, 'done', 'Automation (simulated)', false);
    logActivity(i, `Simulated automation ${r.id} ${ok ? 'succeeded' : 'failed'}: ${x.text}`, ok ? 'var(--st-available)' : 'var(--crit)', 'Automation (simulated)');
  }
  toast(`${r.id} ${ok ? 'succeeded' : 'failed'} (simulated)`, r.text, RUN_C[r.state], r.inc);
  scheduleRefresh();
  if (current === 'playbooks') renderPlaybooks();
  if (current === 'case' && caseId === r.inc) renderCase();
}
function renderRuns(){
  const f = runFilter, cA = can('automation.approve');
  const list = RUNS.filter(r => (f.state === 'all' || r.state === f.state) && (f.kind === 'all' || r.kind === f.kind));
  list.sort((a, b) => b.requestedAt - a.requestedAt);
  const k = s => RUNS.filter(r => r.state === s).length;
  return `
    <div class="perm-note">${ICON.lock}<span><b style="color:var(--fg)">Simulated automation.</b> Watchfloor is not connected to any firewall, EDR, directory or mail system. Running an action here only writes a log entry and updates the incident; nothing outside this page changes. Actions that affect people or hosts need a second person to approve them.</span></div>
    <div class="kpis">${[['pending','Waiting for approval'],['running','Running'],['succeeded','Succeeded'],['failed','Failed']].map(([s, l]) => `<button class="kpi ${s === 'pending' && k(s) ? 'warn' : s === 'failed' && k(s) ? 'bad' : ''} ${f.state === s ? 'on' : ''}" data-rst="${s}" aria-pressed="${f.state === s}"><span class="lbl">${l}</span><span class="val">${k(s)}</span><span class="sub">${s === 'pending' ? (cA ? 'you can approve' : 'needs an approver') : 'all time, simulated'}</span></button>`).join('')}</div>
    <div class="card">
      <div class="card-h" style="flex-wrap:wrap;gap:10px"><h2>Automation runs</h2><span class="muted">${list.length} of ${RUNS.length}</span>
        <div class="right" style="display:flex;gap:8px;flex-wrap:wrap">
          <select class="select" id="runState" aria-label="Run state"><option value="all">All states</option>${Object.entries(RUN_STATE).map(([s, l]) => `<option value="${s}" ${f.state === s ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <select class="select" id="runKind" aria-label="Action type"><option value="all">All actions</option>${AUTO_ACTIONS.map(a => `<option value="${a.id}" ${f.kind === a.id ? 'selected' : ''}>${a.label}</option>`).join('')}</select>
        </div></div>
      <div class="runs">${list.map(r => { const a = AUTO_ACTIONS.find(y => y.id === r.kind); return `<details class="run" ${r.state === 'pending' || r.state === 'running' ? 'open' : ''}>
        <summary><span class="run-st" style="--c:${RUN_C[r.state]}">${RUN_STATE[r.state]}</span><span class="grow"><b>${esc(r.text)}</b><span class="sub"><span class="mono">${r.id}</span> · ${esc(a.label)} · ${esc(a.system)} · <button class="link-btn mono" data-inc="${r.inc}">${r.inc}</button> · ${esc(r.requestedBy)} · ${fmtDur(now() - r.requestedAt)} ago</span></span><span class="chip">Simulated</span></summary>
        <ol class="run-log">${r.log.map(l => `<li><span class="mono muted">${fmtClockS(l.t)}</span> ${esc(l.text)}</li>`).join('')}</ol>
        ${r.state === 'pending' ? (cA ? `<div class="actions-row" style="padding:0 16px 14px"><button class="btn primary sm" data-approve="${r.id}">Approve and run</button><button class="btn sm" data-reject="${r.id}">Reject</button>${isMyRun(r) ? '<span class="muted" style="font-size:12px">You requested this, so someone else must approve it.</span>' : ''}</div>` : `<p class="muted" style="margin:0;padding:0 16px 14px;font-size:12.5px">Your role can't approve automation. A shift lead or L3 analyst can.</p>`) : ''}
      </details>`; }).join('') || '<div class="empty">No runs match these filters.</div>'}</div>
    </div>
    <div class="card"><div class="card-h"><h2>Available automations</h2></div><div class="card-b"><div class="list">${AUTO_ACTIONS.map(a => `<div class="item" style="cursor:default"><span class="grow"><span class="title">${esc(a.label)}</span><span class="sub">${esc(a.system)} · offered on actions starting with ${esc(a.hint)}</span></span><span class="chip">${a.approval ? 'Needs approval' : 'Runs straight away'}</span></div>`).join('')}</div></div></div>`;
}
function bindRuns(v){
  const on = (sel, ev, fn) => { const el = $(sel, v); if (el) el.addEventListener(ev, fn); };
  $$('[data-rst]', v).forEach(b => b.addEventListener('click', () => { runFilter.state = runFilter.state === b.dataset.rst ? 'all' : b.dataset.rst; renderPlaybooks(); }));
  on('#runState', 'change', e => { runFilter.state = e.target.value; renderPlaybooks(); });
  on('#runKind', 'change', e => { runFilter.kind = e.target.value; renderPlaybooks(); });
  $$('[data-approve]', v).forEach(b => b.addEventListener('click', () => approveRun(RUNS.find(r => r.id === b.dataset.approve), true)));
  $$('[data-reject]', v).forEach(b => b.addEventListener('click', () => approveRun(RUNS.find(r => r.id === b.dataset.reject), false)));
}
function pbTabs(){
  const n = pendingRuns().length;
  return `<div class="seg" role="tablist" aria-label="Section" style="margin-bottom:14px"><button role="tab" data-pbtab="playbooks" aria-pressed="${pbTab === 'playbooks'}">Playbooks</button><button role="tab" data-pbtab="runs" aria-pressed="${pbTab === 'runs'}">Automation runs${n ? ` (${n} waiting)` : ''}</button></div>`;
}
function renderPlaybooks(){
  if (pbTab === 'runs'){ $('#view-playbooks').innerHTML = pbTabs() + renderRuns(); bindRuns($('#view-playbooks')); }
  else renderPlaybookList();
  $$('[data-pbtab]', $('#view-playbooks')).forEach(b => b.addEventListener('click', () => { pbTab = b.dataset.pbtab; renderPlaybooks(); }));
}
// Button on an incident's response action when an automation matches it
function runBtn(i, x, cU){
  const a = autoFor(x); if (!a || x.state === 'done' || !cU || !isOpen(i)) return '';
  const live = RUNS.find(r => r.act === x.id && (r.state === 'pending' || r.state === 'running'));
  if (live) return `<span class="chip" data-tip="${esc(live.id)} · ${RUN_STATE[live.state]}" style="color:${RUN_C[live.state]}">${live.state === 'pending' ? 'Awaiting approval' : 'Running…'}</span>`;
  return `<button class="btn sm" data-run-act="${x.id}" data-tip="${esc(`${a.label} via ${a.system}. Simulated: nothing outside Watchfloor changes.${a.approval ? ' Needs a second person to approve.' : ''}`)}">Run (simulated)</button>`;
}
