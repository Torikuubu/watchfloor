/* =========================================================
   Global clicks, search, shell controls
   ========================================================= */
document.addEventListener('click', e => {
  const inc = e.target.closest('[data-inc]');
  if (inc && !e.target.closest('select')){ $('#notifPop').hidden = true; openDrawer(inc.dataset.inc); return; }
  const loc = e.target.closest('[data-locate]'); if (loc){ closeDrawer(); selectDesk(loc.dataset.locate, true); go('floor'); return; }
  const pr = e.target.closest('[data-presence]');
  if (pr){ const a = analystById[pr.dataset.presence]; if (!canPresence(a)) return; if (SERVER_SETTINGS){ changePerson(a.id, {presence:a.presence === 'away' ? 'online' : 'away'}); return; } a.presence = a.presence === 'away' ? 'online' : 'away'; toast(`${a.name} marked ${a.presence === 'away' ? 'away' : 'at desk'}`, '', 'var(--accent)'); scheduleRefresh(); return; }
  const ag = e.target.closest('[data-agent]'); if (ag){ openAgentDrawer(ag.dataset.agent); return; }
  const j = e.target.closest('[data-jump]');
  if (j){ let f = {}; try { f = j.dataset.f ? JSON.parse(j.dataset.f) : {}; } catch(err){} jump(j.dataset.jump, f); return; }
  const g = e.target.closest('[data-go]'); if (g){ go(g.dataset.go); return; }
  const fw = e.target.closest('[data-filter-who]'); if (fw){ jump('incidents', {who:fw.dataset.filterWho, status:'all'}); return; }
  const cl = e.target.closest('[data-clear]'); if (cl){ clearFilters(cl.dataset.clear); return; }
  if (e.target.closest('[data-clear-sel]')){ selectDesk(null); return; }
  const fd = e.target.closest('#floorPanel [data-desk]'); if (fd){ selectDesk(fd.dataset.desk, true); return; }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape'){ if (wallOn){ closeWall(); return; } if ($('#drawer').classList.contains('open')) closeDrawer(); $('#notifPop').hidden = true; closeProfile(); }
  if (e.key === 'Enter' && document.activeElement.matches('tr.row[data-agent]')) openAgentDrawer(document.activeElement.dataset.agent);
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){ e.preventDefault(); $('#globalSearch').focus(); }
  if (e.key === 'Enter' && document.activeElement.matches('tr.row[data-inc]')) openDrawer(document.activeElement.dataset.inc);
});
$('#globalSearch').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  jump('incidents', {q:e.target.value.trim().toLowerCase(), status:'all'});
});
/* ---------- sidebar: one toggle in the top bar, one on the rail edge, and the [ key */
const isNarrow = () => matchMedia('(max-width: 880px)').matches;
function toggleRail(){
  if (isNarrow()){
    const open = !$('#app').classList.contains('rail-open');
    $('#app').classList.toggle('rail-open', open); $('#scrim').classList.toggle('on', open);
    return;
  }
  const c = $('#app').classList.toggle('collapsed');
  store.set('collapsed', c);
  renderRailLabels();
  setTimeout(() => { if (F3.ready) resize3D(); ddPosition(); }, 60);
}
function renderRailLabels(){
  const c = $('#app').classList.contains('collapsed') && !isNarrow();
  const t = isNarrow() ? 'Open menu' : c ? 'Expand sidebar ( [ )' : 'Collapse sidebar ( [ )';
  // The rail-edge toggle collapses the rail on wide screens; the top-bar menu button only exists on narrow ones, where it opens the slide-out menu
  $('#railToggle').title = t; $('#railToggle').setAttribute('aria-label', t.replace(/ \( \[ \)$/, ''));
  $('#menuBtn').title = 'Open menu'; $('#menuBtn').setAttribute('aria-label', 'Open menu');
}
$('#menuBtn').addEventListener('click', toggleRail);
$('#railToggle').addEventListener('click', toggleRail);
if (store.get('collapsed', false)) $('#app').classList.add('collapsed');
$$('#nav a').forEach(a => { const s = a.querySelector('span'); if (s) a.title = s.textContent; });
matchMedia('(max-width: 880px)').addEventListener('change', renderRailLabels);
renderRailLabels();
document.addEventListener('keydown', e => {
  const ae = document.activeElement;
  const typing = /INPUT|TEXTAREA|SELECT/.test(ae.tagName) || ae.isContentEditable || !!ae.closest('.dd-menu');
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '['){ e.preventDefault(); toggleRail(); }
  else if (e.key === 'Backspace' && navStack.length && !wallOn && !$('#drawer').classList.contains('open')){ e.preventDefault(); goBack(); }
});
// Mouse "back" side button goes back inside Watchfloor
window.addEventListener('mouseup', e => { if (e.button === 3 && navStack.length && !wallOn){ e.preventDefault(); goBack(); } });

