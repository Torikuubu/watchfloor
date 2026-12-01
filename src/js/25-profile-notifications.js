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
    ${a ? `<div class="pp-sec"><div class="sec-h" style="margin:0">My status</div><div class="seg"><button data-p="online" aria-pressed="${a.presence === 'online'}">At desk ${a.desk}</button><button data-p="away" aria-pressed="${a.presence === 'away'}">Away</button></div></div>` : ''}
    <div class="pp-sec"><div class="sec-h" style="margin:0">Appearance</div><div class="seg">${[['system','monitor','System'],['light','sun','Light'],['dark','moon','Dark']].map(([k,ic,l]) => `<button data-t="${k}" aria-pressed="${prefs.theme === k}">${ICON[ic]}${l}</button>`).join('')}</div></div>
    <div class="pp-sec">
      ${a && can('incidents.view') ? `<button class="pp-link" data-pp="mine">${ICON.shield}My incidents<span class="muted" style="margin-left:auto">${openFor(a.id).length} open</span></button>` : ''}
      ${a && can('floor.view') ? `<button class="pp-link" data-pp="desk">${ICON.pin}Find my desk<span class="muted mono" style="margin-left:auto">${a.desk}</span></button>` : ''}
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
  if (pr){ const a = analystById[me().analyst]; if (a && a.presence !== pr.dataset.p){ a.presence = pr.dataset.p; refresh(); renderProfilePop(); toast(a.presence === 'away' ? 'You are marked away' : 'You are back at your desk', '', 'var(--accent)'); } return; }
  const l = e.target.closest('[data-pp]'); if (!l) return;
  const k = l.dataset.pp; closeProfile();
  if (k === 'mine') jump('incidents', {who:me().analyst});
  else if (k === 'desk'){ selectDesk(analystById[me().analyst].desk, true); go('floor'); }
  else if (k === 'prefs') go('preferences');
  else if (k === 'access') go('access');
  else if (k === 'signout') toast('Sign-out is not part of this demo', 'In a real build this ends your session with your identity provider.', 'var(--accent)');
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
$('#themeBtn').addEventListener('click', () => {
  prefs.theme = isDark() ? 'light' : 'dark'; savePrefs(); applyTheme();
  if (current === 'preferences') renderPrefs();
  renderProfilePop();
});

const notes = [];
let unread = 0;
function toast(title, body, color, incId){
  const t = document.createElement('div');
  t.className = 'toast'; t.style.setProperty('--c', color || 'var(--accent)');
  t.innerHTML = `<div class="grow"><b>${esc(title)}</b>${body ? `<span class="muted">${esc(body)}</span>` : ''}</div>${incId ? `<button class="link-btn" data-inc="${incId}">Open</button>` : ''}`;
  $('#toasts').prepend(t);
  while ($('#toasts').children.length > 3) $('#toasts').lastChild.remove();
  setTimeout(() => t.remove(), 6000);
}
function notify(title, body, color, incId){
  notes.unshift({t:now(), title, body, color, incId}); notes.length = Math.min(notes.length, 30);
  unread++; renderBell();
  toast(title, body, color, incId);
}
function renderBell(){
  const b = $('#bellCount'); b.hidden = !unread; b.textContent = unread > 9 ? '9+' : unread;
  const p = $('#notifPop');
  if (!p.hidden) p.innerHTML = `<div class="pop-h"><h3>Notifications</h3><button class="link-btn" style="margin-left:auto" id="clearNotes">Clear</button></div>` +
    (notes.length ? notes.map(n => `<button class="n-item" ${n.incId ? `data-inc="${n.incId}"` : ''} style="--c:${n.color}"><i></i><span style="flex:1;min-width:0"><b style="font-weight:600">${esc(n.title)}</b><br><span class="muted">${esc(n.body)}</span></span><span class="mono muted" style="font-size:11px">${fmtClock(n.t)}</span></button>`).join('') : '<div class="empty">No notifications yet. Critical incidents and help requests show up here.</div>');
}
$('#bellBtn').addEventListener('click', e => {
  e.stopPropagation();
  const p = $('#notifPop'); p.hidden = !p.hidden; unread = 0; closeProfile(); renderBell();
});
document.addEventListener('click', e => {
  const p = $('#notifPop');
  if (!p.hidden && !p.contains(e.target) && !e.target.closest('#bellBtn')) p.hidden = true;
  if (!$('#profilePop').hidden && !e.target.closest('#profileBtn')) closeProfile();
  if (e.target.id === 'clearNotes'){ notes.length = 0; renderBell(); }
});

