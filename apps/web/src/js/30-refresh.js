/* =========================================================
   Refresh loop
   ========================================================= */
// Any number of changes in one moment (a click, a simulation tick) cause one refresh,
// run once the current handler has finished. Store changes schedule it automatically;
// changes to data the store does not own (runs, presence, preferences) call scheduleRefresh().
let refreshQueued = false;
function scheduleRefresh(){
  if (refreshQueued) return;
  refreshQueued = true;
  Promise.resolve().then(() => { refreshQueued = false; refresh(); });
}
onStoreChange(() => scheduleRefresh());
// API mode: when the server's copy of the open case or drawer arrives (someone else's change, or our own),
// draw it again, unless the person is typing there, so a note being written is never wiped
onIncidentChange((i, change) => {
  if (change.kind !== 'server') return;
  const typing = el => el && el.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (current === 'case' && caseId === i.id && !typing($('#view-case'))) renderCase();
  if (drawerInc === i.id && $('#drawer').classList.contains('open') && !typing($('#drawer'))) renderDrawer();
});
function refresh(){
  saveWorld();
  renderBell();
  const open = incidents.filter(isOpen);
  $('#navInc').textContent = open.length;
  $('#navInc').classList.toggle('hot', open.some(i => i.severity === 'critical' || slaBreached(i)));
  $('#navAlerts').textContent = alerts.filter(a => now() - a.t < HR && a.level >= 7).length;
  renderShift();
  // The badge counts what is waiting for this person's decision, not their own requests
  const pend = approvalsForMe().length, nb = $('#navApprovals'); nb.textContent = pend; nb.hidden = !pend;
  const agBad = AGENTS.filter(agentDown).length;
  $('#navAgents').textContent = agBad;
  $('#navAgents').classList.toggle('hot', AGENTS.some(a => a.status === 'disconnected'));
  incidents.forEach(i => {
    if (slaBreached(i) && !breachSeen.has(i.id)){
      breachSeen.add(i.id);
      const a = i.assignee && analystById[i.assignee];
      chatNotify('breach', `SLA breached: ${i.title}`, `${i.id} · ${a ? 'owner ' + a.name : 'unassigned'} · ${SEV_LABEL[i.severity].toLowerCase()}`, i.id);
    }
  });
  if (wallOn) renderWall();
  if (!viewAllowed(current)) { /* no access: nothing to refresh */ }
  else if (current === 'agents') agRows();
  else if (current === 'handover'){ if (!$('#view-handover').contains(document.activeElement)) renderHandover(); }
  else if (current === 'overview') renderOverview();
  else if (current === 'incidents') incRows();
  else if (current === 'approvals') renderApprovals();
  else if (current === 'alerts') alRows();
  else if (current === 'team') teamRows();
  else if (current === 'floor') floorRefresh();
  if (F3.ready && current !== 'floor'){ if (F3.running) updateFloor3D(); else F3.stale = true; }
  if (wallOn && current !== 'floor') floorRefresh();
}
// keep SLA countdowns fresh without re-rendering everything
setInterval(() => {
  $$('[data-sla]').forEach(el => {
    const i = incidents.find(x => x.id === el.dataset.sla); if (!i) return;
    const tmp = document.createElement('div'); tmp.innerHTML = slaCell(i);
    el.replaceWith(tmp.firstElementChild);
  });
}, 30000);

