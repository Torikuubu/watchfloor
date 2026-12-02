/* =========================================================
   Profile menu, preview-as, theme switch
   ========================================================= */
function renderProfileBtn(){
  const u = me();
  $('#profileBtn').innerHTML = `<span class="avatar">${avatarText(u)}</span><span class="who-txt"><b>${esc(dispName(u))}</b><span class="r">${esc(roleOf(u).name)}</span></span>`;
}
function closeProfile(){ $('#profilePop').hidden = true; $('#profileBtn').setAttribute('aria-expanded', 'false'); }
function renderProfilePop(){
  const p = $('#profilePop'); if (p.hidden) return;
  const u = me(), r = roleOf(u), a = u.analyst && analystById[u.analyst];
  const realIsAdmin = roleOf(USERS.find(x => x.id === REAL_USER)).perms.includes('admin.users');
  p.innerHTML = `
    <div class="pp-head"><span class="avatar lg">${avatarText(u)}</span>
      <div style="min-width:0"><b style="font-size:15px">${esc(dispName(u))}</b><div class="muted" style="font-size:12.5px">${esc(u.title)} · @${esc(uname(u))}</div><div style="margin-top:6px"><span class="role-chip">${ICON.lock.replace('class="i"', 'class="i" style="width:12px;height:12px"')}${esc(r.name)}</span></div></div></div>
    ${a ? `<div class="pp-sec"><div class="sec-h" style="margin:0">My status</div><div class="seg"><button data-p="online" aria-pressed="${a.presence === 'online'}">${a.desk ? 'At desk ' + a.desk : 'Available'}</button><button data-p="away" aria-pressed="${a.presence === 'away'}">Away</button></div></div>` : ''}
    <div class="pp-sec"><div class="sec-h" style="margin:0">Appearance</div><div class="seg">${[['system','monitor','System'],['light','sun','Light'],['dark','moon','Dark']].map(([k,ic,l]) => `<button data-t="${k}" aria-pressed="${prefs.theme === k}">${ICON[ic]}${l}</button>`).join('')}</div></div>
    <div class="pp-sec">
      ${a && can('incidents.view') ? `<button class="pp-link" data-pp="mine">${ICON.shield}My incidents<span class="muted" style="margin-left:auto">${openFor(a.id).length} open</span></button>` : ''}
      ${a && a.desk && can('floor.view') ? `<button class="pp-link" data-pp="desk">${ICON.pin}Find my desk<span class="muted mono" style="margin-left:auto">${a.desk}</span></button>` : ''}
      <button class="pp-link" data-pp="prefs">${ICON.sliders}Preferences</button>
      ${can('admin.users') ? `<button class="pp-link" data-pp="access">${ICON.usersCog}Users &amp; roles</button>` : ''}
    </div>
    ${realIsAdmin ? `<div class="pp-sec"><label class="sec-h" style="margin:0" for="ppViewAs">Preview as another user</label>
      <select class="select" id="ppViewAs">${USERS.filter(x => x.active).map(x => `<option value="${x.id}" ${x.id === meId ? 'selected' : ''}>${esc(x.id === REAL_USER ? 'You (' + roleOf(x).name + ')' : x.name + ' · ' + roleOf(x).name)}</option>`).join('')}</select>
      <span class="muted" style="font-size:12px">See exactly what each role can and can't do.</span></div>` : ''}
    <div class="pp-sec"><button class="pp-link" data-pp="signout">${ICON.logout}Sign out</button></div>`;
}
$('#profileBtn').addEventListener('click', e => {
  e.stopPropagation();
  const p = $('#profilePop'); p.hidden = !p.hidden; $('#notifPop').hidden = true;
  $('#profileBtn').setAttribute('aria-expanded', String(!p.hidden));
  renderProfilePop();
});
$('#profilePop').addEventListener('click', e => {
  e.stopPropagation();
  const t = e.target.closest('[data-t]');
  if (t){ prefs.theme = t.dataset.t; savePrefs(); applyTheme(); renderProfilePop(); if (current === 'preferences') renderPrefs(); return; }
  const pr = e.target.closest('[data-p]');
  if (pr){ const a = analystById[me().analyst];
    // API mode: the server records it (ADR-0012) and answers with the roster
    if (a && a.presence !== pr.dataset.p && SERVER_SETTINGS){ changePerson(a.id, {presence:pr.dataset.p}).then(() => renderProfilePop()); return; }
    if (a && a.presence !== pr.dataset.p){ a.presence = pr.dataset.p; scheduleRefresh(); renderProfilePop(); toast(a.presence === 'away' ? 'You are marked away' : 'You are back at your desk', '', 'var(--accent)'); } return; }
  const l = e.target.closest('[data-pp]'); if (!l) return;
  const k = l.dataset.pp; closeProfile();
  if (k === 'mine') jump('incidents', {who:me().analyst});
  else if (k === 'desk'){ selectDesk(analystById[me().analyst].desk, true); go('floor'); }
  else if (k === 'prefs') go('preferences');
  else if (k === 'access') go('access');
  else if (k === 'signout'){
    // Ends the Watchfloor session, then the identity provider's (it returns to the "Signed out" page)
    if (API_MODE) fetch('/auth/logout', {method:'POST', credentials:'same-origin'}).then(r => r.ok ? r.json() : null).catch(() => null)
      .then(j => location.replace(j && /^https?:\/\//.test(j.redirect) ? j.redirect : '/?signedout=1'));
    else toast('Sign-out is not part of this demo', 'In a real build this ends your session with your identity provider.', 'var(--accent)');
  }
});
$('#profilePop').addEventListener('change', e => { if (e.target.id === 'ppViewAs') setViewAs(e.target.value); });
function setViewAs(id){
  if (id === meId) return;
  meId = id;
  if (id !== REAL_USER) logAudit(`Previewed Watchfloor as ${me().name} (${roleOf(me()).name})`, 'You');
  closeDrawer(); closeProfile();
  updateNavPerms(); renderProfileBtn(); renderPreviewBar();
  show(current);
  toast(id === REAL_USER ? 'Preview ended' : `Previewing as ${me().name}`, id === REAL_USER ? 'You are back on your own account.' : roleOf(me()).name, 'var(--st-help)');
}
function renderPreviewBar(){
  const b = $('#previewBar'), on = meId !== REAL_USER;
  b.hidden = !on;
  if (!on) return;
  const u = me();
  b.innerHTML = `${ICON.eye}<span>Previewing as <b>${esc(u.name)}</b> · ${esc(roleOf(u).name)}. Anything this role can't do is turned off.</span><button class="btn sm" id="exitPreview">Exit preview</button>`;
  $('#exitPreview').addEventListener('click', () => setViewAs(REAL_USER));
}
function renderThemeBtn(){
  const b = $('#themeBtn'); if (!b) return;
  const d = isDark();
  b.innerHTML = d ? ICON.sun : ICON.moon;
  b.setAttribute('aria-label', d ? 'Switch to light mode' : 'Switch to dark mode');
  b.title = d ? 'Switch to light mode' : 'Switch to dark mode';
}
if ($('#themeBtn')) $('#themeBtn').addEventListener('click', () => {
  prefs.theme = isDark() ? 'light' : 'dark'; savePrefs(); applyTheme();
  if (current === 'preferences') renderPrefs();
  renderProfilePop();
});

function toast(title, body, color, incId){
  const t = document.createElement('div');
  t.className = 'toast'; t.style.setProperty('--c', color || 'var(--accent)');
  t.innerHTML = `<div class="grow"><b>${esc(title)}</b>${body ? `<span class="muted">${esc(body)}</span>` : ''}</div>${incId ? `<button class="link-btn" data-inc="${incId}">Open</button>` : ''}`;
  $('#toasts').prepend(t);
  while ($('#toasts').children.length > 3) $('#toasts').lastChild.remove();
  setTimeout(() => t.remove(), 6000);
}
/* ---------- Notification centre
   Two kinds of item:
   - "Needs attention": worked out from the current data every refresh (critical incidents,
     unassigned critical/high, overdue, pending approvals, help requests, handover reminder).
     Each has a stable key, so it appears once and disappears when the situation is resolved.
   - "Updates": events from notify() (new incidents, escalations, closures …), de-duplicated.
   Read state is kept per key across reloads. Items respect the viewer's permissions. */
const NOTIF_CAT = {
  critical:{label:'Critical, and new high-priority', c:'var(--crit)'}, unassigned:{label:'Unassigned P1 and P2', c:'var(--high)'},
  overdue:{label:'Past target', c:'var(--high)'}, help:{label:'Help requests', c:'var(--st-help)'},
  approval:{label:'Waiting for your approval', c:'var(--accent)'}, handover:{label:'Handover', c:'var(--med)'},
};
const cleanNotifEvents = v => Array.isArray(v) ? v.filter(e => isObj(e) && Number.isFinite(e.t)).slice(0, 60).map(e => ({key:cleanText(e.key, 200), t:e.t, title:cleanText(e.title, 160), body:cleanText(e.body, 300),
  color:CSS_COLOR(e.color), incId:typeof e.incId === 'string' && /^INC-\d{1,8}$/.test(e.incId) ? e.incId : null})) : [];
const notes = cleanNotifEvents(store.get('notifEvents', []));
const notifRead = new Set((v => Array.isArray(v) ? v.filter(k => typeof k === 'string').slice(-800) : [])(store.get('notifRead', [])));
let notifTab = 'attention';
const saveNotif = () => { store.set('notifEvents', notes); store.set('notifRead', [...notifRead].slice(-800)); };
function attentionItems(){
  const out = [], add = (key, cat, title, body, t, link) => out.push({key, cat, title, body, t, link});
  if (can('incidents.view')){
    incidents.filter(isOpen).forEach(i => {
      const who = i.assignee ? analystById[i.assignee].name : 'unassigned', age = fmtDur(now() - i.created).trim();
      // Critical incidents stay listed while open; high-priority (P2) ones only while new and not yet picked up, so ordinary work does not pile up here
      if (i.severity === 'critical') add('crit:' + i.id, 'critical', i.title, `${i.id} · ${who} · open ${age}`, i.created, {inc:i.id});
      else if (i.priority === 'P2' && !i.ackAt && now() - i.created < HR) add('new:' + i.id, 'critical', `New P2: ${i.title}`, `${i.id} · ${who} · opened ${age} ago`, i.created, {inc:i.id});
      if (!i.assignee && (i.priority === 'P1' || i.priority === 'P2')) add('unassigned:' + i.id, 'unassigned', i.title, `${i.id} · ${i.priority} · waiting ${age} for an owner`, i.created, {inc:i.id});
      if (slaBreached(i)) add('overdue:' + i.id, 'overdue', i.title, `${i.id} · ${who} · ${fmtDur(now() - slaDue(i)).trim()} past target`, slaDue(i), {inc:i.id});
      if (i.help) add('help:' + i.id, 'help', `${who === 'unassigned' ? 'Someone' : who} asked for help`, `${i.id} · ${i.title}`, i.updated, {inc:i.id});
    });
  }
  if (can('automation.approve')) RUNS.filter(r => r.state === 'pending' && r.requestedBy !== meName()).forEach(r => add('approval:' + r.id, 'approval', r.text, `${r.id} · ${r.inc} · requested by ${r.requestedBy}`, r.requestedAt, {runs:true}));
  if (can('handover.write')){
    const start = shiftStartOf(now()), end = start + 8 * HR, signed = handovers.some(h => h.t >= start);
    if (!signed && end - now() <= 45 * MIN) add('handover:' + start, 'handover', 'Shift handover not signed yet', `${prefs.shiftName} ends at ${shiftWindow('B').slice(-5)}. ${incidents.filter(isOpen).length} open incidents to hand over.`, end - 45 * MIN, {view:'handover'});
  }
  return out;
}
function notify(title, body, color, incId){
  const key = 'ev:' + title + '|' + (incId || '');
  const dup = notes.find(n => n.key === key && now() - n.t < 10 * MIN);
  if (dup){ dup.t = now(); dup.body = body; notifRead.delete('ev:' + dup.key); saveNotif(); renderBell(); return; } // same event again: refresh it, no second toast
  notes.unshift({key, t:now(), title, body, color, incId}); if (notes.length > 60) notes.length = 60;
  saveNotif(); renderBell();
  toast(title, body, color, incId);
}
const evKey = n => 'ev:' + n.key;
function notifCounts(){ const att = attentionItems(); return {att, unreadAtt:att.filter(a => !notifRead.has(a.key)).length, unreadEv:notes.filter(n => !notifRead.has(evKey(n))).length}; }
function renderBell(){
  const {att, unreadAtt, unreadEv} = notifCounts(), unread = unreadAtt + unreadEv;
  const b = $('#bellCount'); b.hidden = !unread; b.textContent = unread > 9 ? '9+' : unread;
  $('#bellBtn').setAttribute('aria-label', `Notifications${unread ? `, ${unread} unread` : ''}`);
  const p = $('#notifPop'); if (p.hidden) return;
  const item = (key, c, title, body, t, link, read) => `<div class="n-row ${read ? 'read' : ''}"><button class="n-item" data-nkey="${esc(key)}" data-nlink="${esc(JSON.stringify(link || {}))}" style="--c:${c}"><i></i><span style="flex:1;min-width:0"><b style="font-weight:600">${esc(title)}</b><br><span class="muted">${esc(body)}</span></span><span class="mono muted" style="font-size:11px;white-space:nowrap">${fmtClock(t)}</span></button>${read ? '' : `<button class="n-mark" data-nread="${esc(key)}" aria-label="Mark as read" data-tip="Mark as read"></button>`}</div>`;
  const groups = Object.keys(NOTIF_CAT).map(c => [c, att.filter(a => a.cat === c)]).filter(([, l]) => l.length);
  p.innerHTML = `<div class="pop-h"><h3>Notifications</h3><button class="link-btn" style="margin-left:auto" id="notifAllRead">Mark all read</button></div>
    <div class="seg n-tabs" role="tablist"><button role="tab" data-ntab="attention" aria-pressed="${notifTab === 'attention'}">Needs attention${unreadAtt ? ` (${unreadAtt})` : ''}</button><button role="tab" data-ntab="updates" aria-pressed="${notifTab === 'updates'}">Updates${unreadEv ? ` (${unreadEv})` : ''}</button></div>
    <div class="n-list">${notifTab === 'attention'
      ? (groups.map(([c, l]) => `<div class="n-sec">${NOTIF_CAT[c].label} · ${l.length}</div>${l.sort((x, y) => y.t - x.t).slice(0, 8).map(a => item(a.key, NOTIF_CAT[c].c, a.title, a.body, a.t, a.link, notifRead.has(a.key))).join('')}${l.length > 8 ? `<div class="n-more muted">${l.length - 8} more in ${c === 'approval' ? 'Playbooks & automation' : 'Incidents'}</div>` : ''}`).join('') || '<div class="empty">Nothing needs attention right now.</div>')
      : (notes.map(n => item(evKey(n), n.color, n.title, n.body, n.t, n.incId ? {inc:n.incId} : {}, notifRead.has(evKey(n)))).join('') + (notes.length ? '<div class="n-more"><button class="link-btn" id="clearNotes">Clear updates</button></div>' : '') || '<div class="empty">No updates yet. New incidents, escalations and closures appear here.</div>')}</div>`;
}
function notifOpenLink(link){
  $('#notifPop').hidden = true;
  if (link.inc) openDrawer(link.inc);
  else if (link.runs){ pbTab = 'runs'; go('playbooks'); }
  else if (link.view) go(link.view);
}
$('#bellBtn').addEventListener('click', e => {
  e.stopPropagation();
  const p = $('#notifPop'); p.hidden = !p.hidden; closeProfile(); renderBell();
});
$('#notifPop').addEventListener('click', e => {
  e.stopPropagation();
  const t = e.target.closest('[data-ntab]'); if (t){ notifTab = t.dataset.ntab; renderBell(); return; }
  const r = e.target.closest('[data-nread]'); if (r){ notifRead.add(r.dataset.nread); saveNotif(); renderBell(); return; }
  if (e.target.closest('#notifAllRead')){ const {att} = notifCounts(); att.forEach(a => notifRead.add(a.key)); notes.forEach(n => notifRead.add(evKey(n))); saveNotif(); renderBell(); return; }
  if (e.target.closest('#clearNotes')){ notes.forEach(n => notifRead.delete(evKey(n))); notes.length = 0; saveNotif(); renderBell(); return; }
  const it = e.target.closest('[data-nkey]'); if (it){ notifRead.add(it.dataset.nkey); saveNotif(); let l = {}; try { l = JSON.parse(it.dataset.nlink); } catch(err){} renderBell(); notifOpenLink(l); }
});
document.addEventListener('click', e => {
  const p = $('#notifPop');
  if (!p.hidden && !p.contains(e.target) && !e.target.closest('#bellBtn')) p.hidden = true;
  if (!$('#profilePop').hidden && !e.target.closest('#profileBtn')) closeProfile();
});
