/* =========================================================
   Users & roles (admin), continued
   ========================================================= */
let auditKind = 'all', accessTab = 'users', userQ = '', userRole = 'all', userStatus = 'all', resetArm = 0;
function afterAccessChange(){
  saveAccess(); updateNavPerms(); renderProfileBtn(); renderPreviewBar(); termAfterShow();
  if (!viewAllowed(current)) show(current);
}
function renderAccess(){
  // Signed in through the API: show the server's real accounts and roles (24b-access-api.js)
  if (API_MODE && !BOOT.error) return renderAccessApi();
  const root = $('#view-access');
  const activeIn = r => USERS.filter(u => u.role === r.id && u.active).length;
  const groups = [...new Set(PERMS.map(p => p.group))];
  const mfaOff = USERS.filter(u => u.active && !u.mfa).length;
  let body = '';
  if (accessTab === 'users'){
    const q = userQ.trim().toLowerCase();
    const statusOk = u => userStatus === 'all' || (userStatus === 'active' ? u.active : userStatus === 'disabled' ? !u.active : userStatus === 'nomfa' ? (u.active && !u.mfa) : true);
    const list = USERS.filter(u => (userRole === 'all' || u.role === userRole) && statusOk(u) && (!q || [u.name, uname(u), u.title, roleOf(u).name].join(' ').toLowerCase().includes(q)));
    body = `<div class="toolbar">
        <label class="search" style="margin:0;max-width:340px;flex:1 1 220px;display:flex" for="userSearch"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="userSearch" value="${esc(userQ)}" placeholder="Search people, usernames or roles" autocomplete="off"></label>
        <select class="select" id="userRoleF" aria-label="Role filter"><option value="all">All roles</option>${ROLES.map(r => `<option value="${r.id}" ${userRole === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
        <select class="select" id="userStatusF" aria-label="Status filter">${[['all','Any status'],['active','Active'],['disabled','Disabled'],['nomfa','MFA turned off']].map(([k, l]) => `<option value="${k}" ${userStatus === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <button class="btn primary" id="addUserBtn" style="margin-left:auto">${ICON.plus}Add user</button>
      </div>
      <div class="fmeta">${fmeta(list.length, USERS.length, 'users', !!(userQ || userRole !== 'all' || userStatus !== 'all'), 'users')}</div>
      <div class="card"><div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>User</th><th>Username</th><th>Role</th><th>Desk</th><th>MFA</th><th>Active</th><th>Last active</th></tr></thead>
        <tbody>${list.map(u => `<tr>
          <td><span class="who"><span class="avatar sm">${avatarText(u)}</span><span><b style="font-weight:500">${esc(dispName(u))}</b><div class="sub">${esc(u.title)}</div></span></span></td>
          <td class="mono">@${esc(uname(u))}</td>
          <td><select class="select" data-user-role="${u.id}" aria-label="Role for ${esc(dispName(u))}">${ROLES.map(r => `<option value="${r.id}" ${r.id === u.role ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></td>
          <td class="mono">${u.analyst ? analystById[u.analyst].desk : '—'}</td>
          <td>${u.mfa ? '<span class="st st-available">On</span>' : '<span class="st st-critical">Off</span>'}</td>
          <td><span class="toggle"><input type="checkbox" data-user-active="${u.id}" ${u.active ? 'checked' : ''} aria-label="${esc(dispName(u))} can sign in"><span></span></span></td>
          <td class="muted" style="white-space:nowrap">${u.active ? (now() - u.last < 2*MIN ? 'Now' : fmtDur(now() - u.last) + ' ago') : 'Disabled'}</td>
        </tr>`).join('') || `<tr><td colspan="7"><div class="empty">No users match "${esc(userQ)}".</div></td></tr>`}</tbody></table></div></div>`;
  } else if (accessTab === 'roles'){
    body = `<div class="toolbar"><p class="muted" style="margin:0;max-width:68ch">Tick what each role can do. Changes apply straight away to everyone with that role. Administrator always keeps every permission so no one gets locked out.</p>
        <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="resetAccess">Reset to defaults</button><button class="btn primary" id="newRoleBtn">${ICON.plus}New role</button></div></div>
      <div class="card"><div class="tbl-wrap"><table class="tbl matrix">
        <thead><tr><th>Permission</th>${ROLES.map(r => `<th class="role">${esc(r.name)}<small>${activeIn(r)} user${activeIn(r) === 1 ? '' : 's'}${r.locked ? ' · locked' : ''}</small>${r.custom && !activeIn(r) ? `<button class="link-btn" data-del-role="${r.id}" style="font-size:11.5px">Delete</button>` : ''}</th>`).join('')}</tr></thead>
        <tbody>${groups.map(g => `<tr class="grp"><td colspan="${ROLES.length + 1}">${esc(g)}</td></tr>` + PERMS.filter(p => p.group === g).map(p => `<tr><td>${esc(p.label)}</td>${ROLES.map(r => `<td class="c"><input type="checkbox" data-role="${r.id}" data-perm-id="${p.id}" ${r.perms.includes(p.id) ? 'checked' : ''} ${r.locked ? 'disabled' : ''} aria-label="${esc(r.name)}: ${esc(p.label)}"></td>`).join('')}</tr>`).join('')).join('')}</tbody>
      </table></div></div>
      <div class="grid">${ROLES.map(r => `<div class="card span-4"><div class="card-h"><h2>${esc(r.name)}</h2><span class="right muted" style="font-size:12px">${r.perms.length} of ${PERMS.length} permissions</span></div>
        <div class="card-b" style="display:flex;flex-direction:column;gap:10px"><p class="muted" style="margin:0">${esc(r.desc || '')}</p>
        <div style="display:flex;flex-wrap:wrap;gap:6px">${USERS.filter(u => u.role === r.id && u.active).map(u => `<span class="avatar sm" title="${esc(dispName(u))}">${avatarText(u)}</span>`).join('') || '<span class="muted" style="font-size:12.5px">No active users</span>'}</div></div></div>`).join('')}</div>`;
  } else {
    const shown = audit.filter(e => auditKind === 'all' || (e.kind || 'access') === auditKind);
    body = `<div class="card"><div class="card-h" style="flex-wrap:wrap;gap:10px"><h2>Audit log</h2><span class="muted">access changes and terminal commands, newest first · kept in this browser only, so not tamper-evident</span>
      <div class="right"><div class="seg" role="group" aria-label="Show">${[['all','All'],['access','Access changes'],['terminal','Terminal commands']].map(([k, l]) => `<button data-akind="${k}" aria-pressed="${auditKind === k}">${l} (${k === 'all' ? audit.length : audit.filter(e => (e.kind || 'access') === k).length})</button>`).join('')}</div></div></div>
      <div class="card-b"><ul class="timeline wide">${shown.map(e => `<li style="--c:${e.kind === 'terminal' ? 'var(--faint)' : 'var(--accent)'}"><span class="t" style="font-size:11.5px">${new Date(e.t).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:!prefs.h24})}</span><span class="m"></span><span><b style="font-weight:600">${esc(e.who)}</b> · <span class="${e.kind === 'terminal' ? 'mono' : ''}">${esc(e.text)}</span></span></li>`).join('') || '<div class="empty">Nothing recorded yet.</div>'}</ul></div></div>`;
  }
  root.innerHTML = `
    <div class="kpis">
      ${kpiBtn('', 'data-atab="users" data-ustatus="active"', 'Active users', USERS.filter(u => u.active).length, `${USERS.filter(u => !u.active).length} disabled`, 'Show active users')}
      ${kpiBtn('', 'data-atab="roles"', 'Roles', ROLES.length, `${ROLES.filter(r => r.custom).length} custom`, 'Show roles and permissions')}
      ${kpiBtn('', 'data-atab="users" data-urole="admin"', 'Administrators', activeAdmins(), 'keep this number small', 'Show administrators')}
      ${kpiBtn(mfaOff ? 'bad' : '', 'data-atab="users" data-ustatus="nomfa"', 'MFA turned off', mfaOff, 'active users without MFA', 'Show users without MFA')}
    </div>
    <div class="seg" role="tablist" id="accessTabs" style="align-self:flex-start">${[['users','Users'],['roles','Roles & permissions'],['audit','Audit log']].map(([k,l]) => `<button role="tab" data-atab="${k}" aria-pressed="${accessTab === k}">${l}</button>`).join('')}</div>
    ${body}`;

  root.querySelectorAll('[data-akind]').forEach(b => b.addEventListener('click', () => { auditKind = b.dataset.akind; renderAccess(); }));
  root.querySelectorAll('[data-atab]').forEach(b => b.addEventListener('click', () => {
    pushNav();
    accessTab = b.dataset.atab;
    if (b.closest('.kpis')){ userQ = ''; userRole = b.dataset.urole || 'all'; userStatus = b.dataset.ustatus || 'all'; }
    renderAccess(); renderBackBtn();
  }));
  const us = $('#userSearch');
  if (us) us.addEventListener('input', () => { userQ = us.value; renderAccess(); const n = $('#userSearch'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); });
  const add = $('#addUserBtn'); if (add) add.addEventListener('click', openUserForm);
  const urf = $('#userRoleF'); if (urf) urf.addEventListener('change', () => { userRole = urf.value; renderAccess(); });
  const usf = $('#userStatusF'); if (usf) usf.addEventListener('change', () => { userStatus = usf.value; renderAccess(); });
  $$('[data-user-role]', root).forEach(sel => sel.addEventListener('change', () => {
    const u = USERS.find(x => x.id === sel.dataset.userRole), from = roleOf(u), to = ROLES.find(r => r.id === sel.value);
    if (u.role === 'admin' && to.id !== 'admin' && u.active && activeAdmins() === 1){ sel.value = u.role; toast('Keep at least one administrator', 'Make someone else an administrator first.', 'var(--crit)'); return; }
    u.role = to.id;
    logAudit(`Changed ${dispName(u)}'s role from ${from.name} to ${to.name}`);
    afterAccessChange(); renderAccess();
    toast('Role updated', `${dispName(u)} is now ${to.name}`, 'var(--st-available)');
  }));
  $$('[data-user-active]', root).forEach(cb => cb.addEventListener('change', () => {
    const u = USERS.find(x => x.id === cb.dataset.userActive);
    if (!cb.checked && u.id === REAL_USER){ cb.checked = true; toast("You can't disable your own account", 'Ask another administrator to do it.', 'var(--crit)'); return; }
    if (!cb.checked && u.role === 'admin' && activeAdmins() === 1){ cb.checked = true; toast('Keep at least one administrator', 'You cannot disable the last active administrator.', 'var(--crit)'); return; }
    u.active = cb.checked;
    logAudit(`${u.active ? 'Re-enabled' : 'Disabled'} ${dispName(u)}`);
    afterAccessChange(); renderAccess();
    toast(u.active ? 'User enabled' : 'User disabled', `${dispName(u)} ${u.active ? 'can sign in again' : 'can no longer sign in'}`, 'var(--accent)');
  }));
  $$('.matrix input[data-role]', root).forEach(cb => cb.addEventListener('change', () => {
    const r = ROLES.find(x => x.id === cb.dataset.role), p = PERMS.find(x => x.id === cb.dataset.permId);
    if (r.locked){ cb.checked = true; return; }
    if (cb.checked){ if (!r.perms.includes(p.id)) r.perms.push(p.id); } else r.perms = r.perms.filter(x => x !== p.id);
    logAudit(`${cb.checked ? 'Granted' : 'Removed'} "${p.label}" ${cb.checked ? 'to' : 'from'} ${r.name}`);
    afterAccessChange();
    toast('Permission updated', `${r.name}: ${cb.checked ? 'can now' : 'can no longer'} ${p.label.charAt(0).toLowerCase() + p.label.slice(1)}`, 'var(--st-available)');
  }));
  $$('[data-del-role]', root).forEach(b => b.addEventListener('click', () => {
    const r = ROLES.find(x => x.id === b.dataset.delRole); if (!r || activeIn(r)) return;
    USERS.filter(u => u.role === r.id).forEach(u => { u.role = 'viewer'; });
    ROLES = ROLES.filter(x => x !== r);
    logAudit(`Deleted role ${r.name}`); afterAccessChange(); renderAccess();
    toast('Role deleted', r.name, 'var(--accent)');
  }));
  const nr = $('#newRoleBtn'); if (nr) nr.addEventListener('click', openRoleForm);
  const rs = $('#resetAccess'); if (rs) rs.addEventListener('click', () => {
    if (Date.now() - resetArm > 4000){ resetArm = Date.now(); rs.textContent = 'Click again to reset'; rs.classList.add('danger'); return; }
    resetArm = 0; ROLES = clone(DEFAULT_ROLES); USERS = clone(DEFAULT_USERS); meId = REAL_USER;
    logAudit('Reset users and roles to the defaults');
    afterAccessChange(); renderAccess(); toast('Users and roles reset', 'Every role and assignment is back to the defaults.', 'var(--accent)');
  });
}
function drawerForm(kicker, title, formId, fields, submit){
  drawerInc = null; $('#drawer').dataset.forInc = '';
  $('#drawer').innerHTML = `<div class="drawer-h"><div style="flex:1"><span class="muted" style="font-size:12px">${kicker}</span><h2>${title}</h2></div><button class="icon-btn" data-close aria-label="Close">${ICON.x}</button></div>
    <form class="drawer-b" id="${formId}">${fields}<div><button class="btn primary" type="submit">${submit}</button></div></form>`;
  $('#drawer [data-close]').addEventListener('click', closeDrawer);
  $('#drawer').classList.add('open'); $('#scrim').classList.add('on');
  setTimeout(() => { const f = $('#drawer input'); if (f) f.focus(); }, 60);
  return $('#' + formId);
}
function openUserForm(){
  const form = drawerForm('Users &amp; roles', 'Add user', 'userForm', `
    <div class="field"><label for="ufName">Full name</label><input class="input" id="ufName" required maxlength="60" autocomplete="off"></div>
    <div class="field"><label for="ufTitle">Job title</label><input class="input" id="ufTitle" maxlength="60" placeholder="For example: SOC analyst" autocomplete="off"></div>
    <div class="field"><label for="ufRole">Role</label><select class="select" id="ufRole">${ROLES.map(r => `<option value="${r.id}" ${r.id === 'viewer' ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></div>
    <p class="muted" style="margin:0">Start new people with the smallest role that lets them do their job. In a real deployment they would get an invite and set up MFA on first sign-in.</p>`, 'Add user');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = cleanText($('#ufName').value, 60); if (!name) return;
    let base = makeUsername(name), un = base, k = 2;
    while (USERS.some(u => uname(u) === un)) un = base + (k++);
    const u = {id:'u-' + Date.now(), name, title:cleanText($('#ufTitle').value, 60) || 'Team member', role:$('#ufRole').value, active:true, mfa:false, last:now(), username:un};
    USERS.push(u);
    logAudit(`Added ${name} as ${roleOf(u).name}`);
    afterAccessChange(); closeDrawer(); accessTab = 'users'; userQ = ''; renderAccess();
    toast('User added', `${name} (@${un}) · ${roleOf(u).name}`, 'var(--st-available)');
  });
}
function openRoleForm(){
  const form = drawerForm('Users &amp; roles', 'New role', 'roleForm', `
    <div class="field"><label for="rfName">Role name</label><input class="input" id="rfName" required maxlength="40" placeholder="For example: Threat hunter" autocomplete="off"></div>
    <div class="field"><label for="rfDesc">What this role is for</label><input class="input" id="rfDesc" maxlength="120" placeholder="One sentence" autocomplete="off"></div>
    <div class="field"><label for="rfFrom">Start with the permissions of</label><select class="select" id="rfFrom">${ROLES.map(r => `<option value="${r.id}" ${r.id === 'viewer' ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></div>
    <p class="muted" style="margin:0">You can fine-tune each permission in the matrix after you create the role.</p>`, 'Create role');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = cleanText($('#rfName').value, 40); if (!name) return;
    if (ROLES.some(r => r.name.toLowerCase() === name.toLowerCase())){ toast('That role already exists', 'Pick a different name.', 'var(--crit)'); return; }
    const from = ROLES.find(r => r.id === $('#rfFrom').value);
    const r = {id:'r-' + Date.now(), name, desc:cleanText($('#rfDesc').value, 200), perms:from.perms.filter(p => p !== 'admin.users'), custom:true};
    ROLES.push(r);
    logAudit(`Created role ${name} from ${from.name}`);
    afterAccessChange(); closeDrawer(); accessTab = 'roles'; renderAccess();
    toast('Role created', `${name} · ${r.perms.length} permissions`, 'var(--st-available)');
  });
}

