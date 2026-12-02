/* =========================================================
   Approvals: everything waiting for a second person, in one queue
   Response actions that touch a directory, EDR or mail system need a
   second person's approval before they run (simulated, see 21b-automation.js).
   They used to be visible only inside each incident or under Playbooks &
   automation; this queue shows all of them, oldest first, with who asked,
   how long it has waited, and Approve / Reject where the role allows.
   ========================================================= */
// Oldest first: whoever has waited longest is seen first
const approvalQueue = () => pendingRuns().slice().sort((a, b) => a.requestedAt - b.requestedAt);
// What this person can decide: their role may approve, and someone else asked (two-person rule)
const canDecide = r => can('automation.approve') && !isMyRun(r);
const approvalsForMe = () => approvalQueue().filter(canDecide);
// This person's own requests, which need someone else
const myRequests = () => approvalQueue().filter(isMyRun);

/* In this demo nobody else is signed in, so your own requests would wait forever.
   A simulated shift lead decides them about a minute after you ask, and says so. */
const SIM_APPROVER = 'Shift lead (simulated)';
setInterval(() => {
  if (API_MODE) return; // with the API, real people approve
  myRequests().filter(r => now() - r.requestedAt > 60_000).forEach(r => {
    decideRun(r, true, SIM_APPROVER);
    toast(`${r.id} approved by the simulated shift lead`, r.text, RUN_C.succeeded);
  });
}, 10_000);
// Approved or rejected most recently, for context
const recentDecisions = (n = 8) => RUNS.filter(r => r.approvedBy || r.state === 'rejected').sort((a, b) => (b.finishedAt || b.requestedAt) - (a.finishedAt || a.requestedAt)).slice(0, n);

// The decision and what happened after it, so the colour and the words agree
const decisionLabel = r => r.state === 'rejected' ? 'Rejected'
  : ({succeeded:'Approved · succeeded', failed:'Approved · failed', running:'Approved · running'})[r.state] || 'Approved';

function renderApprovals(){
  const v = $('#view-approvals');
  const cA = can('automation.approve'), forMe = approvalsForMe(), asked = myRequests();
  const others = approvalQueue().filter(r => !canDecide(r) && r.requestedBy !== meName()); // roles that cannot approve see these
  const row = r => {
    const i = incidents.find(x => x.id === r.inc), a = AUTO_ACTIONS.find(y => y.id === r.kind);
    const waited = now() - r.requestedAt, own = isMyRun(r);
    const btns = !cA ? `<span class="muted" style="font-size:12px">Your role can't approve automation.</span>`
      : own ? `<span class="muted" style="font-size:12px" data-tip="Two-person rule: the person who asked cannot approve. In this demo a simulated shift lead decides about a minute after you ask.">Waiting for a shift lead or L3 analyst</span>`
      : `<button class="btn primary sm" data-approve="${esc(r.id)}">Approve and run</button><button class="btn sm" data-reject="${esc(r.id)}">Reject</button>`;
    return `<div class="appr" id="appr-${esc(r.id)}">
      <div class="appr-main">
        <div class="appr-h"><span class="run-st" style="--c:${RUN_C.pending}">Waiting ${esc(fmtDur(waited).trim())}</span><b>${esc(r.text)}</b></div>
        <div class="appr-m">${a ? `${esc(a.label)} · ${esc(a.system)} · ` : ''}<span class="mono">${esc(r.id)}</span> · asked by ${esc(r.requestedBy)} at ${fmtClock(r.requestedAt)}</div>
        <div class="appr-m">${i ? `<button class="link-btn" data-inc="${esc(i.id)}"><span class="mono">${esc(i.id)}</span></button> <span class="sev ${i.severity}">${SEV_LABEL[i.severity]}</span> ${esc(i.title)}` : `<span class="mono">${esc(r.inc)}</span> <span class="muted">(incident no longer listed)</span>`}</div>
      </div>
      <div class="appr-a">${btns}</div>
    </div>`;
  };
  const recent = recentDecisions();
  v.innerHTML = `
    <div class="perm-note">${ICON.lock}<span><b style="color:var(--fg)">Simulated automation.</b> Approving runs a simulated action: nothing outside Watchfloor is touched. The person who asked for an action cannot approve it.</span></div>
    <div class="card">
      <div class="card-h" style="flex-wrap:wrap;gap:10px"><h2>Waiting for your approval</h2><span class="muted">${forMe.length ? `${forMe.length}, oldest first` : 'nothing'}</span>
        <div class="right"><button class="link-btn" data-go-runs>All automation runs</button></div></div>
      <div class="card-b">${forMe.length ? `<div class="appr-list">${forMe.map(row).join('')}</div>`
        : `<div class="empty">${cA ? 'Nothing is waiting for you. When someone else asks to run an action that needs a second person, it appears here, on the Approvals badge and in your notifications.'
          : "Your role can't approve automation. A shift lead or L3 analyst can."}</div>`}</div>
    </div>
    ${asked.length ? `<div class="card"><div class="card-h" style="flex-wrap:wrap;gap:10px"><h2>Your requests, waiting for someone else</h2><span class="muted">${asked.length}</span></div>
      <div class="card-b"><p class="muted" style="margin:0 0 10px;font-size:12.5px">The person who asks for an action cannot approve it. A shift lead or L3 analyst decides. ${API_MODE ? 'They see it in their Approvals queue now.' : 'In this demo a simulated shift lead decides about a minute after you ask.'}</p>
      <div class="appr-list">${asked.map(row).join('')}</div></div></div>` : ''}
    ${others.length ? `<div class="card"><div class="card-h"><h2>Waiting for approval by others</h2><span class="muted">${others.length}</span></div>
      <div class="card-b"><div class="appr-list">${others.map(row).join('')}</div></div></div>` : ''}
    ${recent.length ? `<div class="card"><div class="card-h"><h2>Recently decided</h2></div><div class="card-b"><div class="list">${recent.map(r =>
      `<div class="item" style="cursor:default"><span class="run-st" style="--c:${RUN_C[r.state]}">${decisionLabel(r)}</span><span class="grow"><span class="title">${esc(r.text)}</span><span class="sub"><span class="mono">${esc(r.id)} · ${esc(r.inc)}</span> · asked by ${esc(r.requestedBy)}${r.approvedBy ? ` · approved by ${esc(r.approvedBy)}` : ''}</span></span></div>`).join('')}</div></div></div>` : ''}`;
  $$('[data-approve]', v).forEach(b => b.addEventListener('click', () => approveRun(RUNS.find(r => r.id === b.dataset.approve), true)));
  $$('[data-reject]', v).forEach(b => b.addEventListener('click', () => approveRun(RUNS.find(r => r.id === b.dataset.reject), false)));
  const runs = $('[data-go-runs]', v); if (runs) runs.addEventListener('click', () => { pbTab = 'runs'; go('playbooks'); });
}
