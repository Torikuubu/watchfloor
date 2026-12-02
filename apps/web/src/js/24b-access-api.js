/* =========================================================
   Users & roles in API mode: the server's real accounts and roles
   Accounts appear when people first sign in; an administrator assigns
   roles, switches accounts on or off and edits role permissions here.
   The server checks every rule again (not your own role or account, at
   least one active administrator, Administrator keeps every permission)
   and audits each change. Names and usernames come from the identity
   provider, so they are always set with textContent-safe esc().
   ========================================================= */
const apiAccess = {tab:'users', users:null, roles:null, loading:false, error:null};

async function loadAccessApi(){
  apiAccess.loading = true; apiAccess.error = null;
  try {
    const [u, r] = await Promise.all([apiFetch('/api/v1/users'), apiFetch('/api/v1/roles')]);
    if (!u.ok || !r.ok){ apiAccess.error = (u.status === 403 || r.status === 403) ? "Your role can't manage users." : `The server answered ${u.ok ? r.status : u.status}.`; }
    else { apiAccess.users = (await u.json()).items; apiAccess.roles = (await r.json()).items; }
  } catch(e){ apiAccess.error = 'The Watchfloor API could not be reached.'; }
  apiAccess.loading = false;
  if (current === 'access') renderAccessApi();
}

// Sends one change; on success reloads the lists, on refusal shows the server's reason
async function accessChange(url, body, done){
  let r;
  try { r = await apiFetch(url, {method:'POST', body:JSON.stringify(body)}); }
  catch(e){ toast('Change not saved', 'The Watchfloor API could not be reached.', 'var(--crit)'); return loadAccessApi(); }
  if (!r.ok){ await apiTrouble(r); return loadAccessApi(); }
  toast(done, '', 'var(--st-available)');
  return loadAccessApi();
}

function renderAccessApi(){
  const root = $('#view-access');
  if (!apiAccess.users && !apiAccess.error){ root.innerHTML = '<div class="empty">Loading accounts…</div>'; if (!apiAccess.loading) loadAccessApi(); return; }
  if (apiAccess.error){ root.innerHTML = `<div class="empty">${esc(apiAccess.error)}</div>`; return; }
  const users = apiAccess.users, roles = apiAccess.roles, myId = BOOT.me && BOOT.me.id;
  const roleOpts = sel => `<option value="" ${sel ? '' : 'selected'}>No role (cannot see anything)</option>` +
    roles.map(r => `<option value="${esc(r.id)}" ${sel === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
  // The analyst on the roster each account belongs to (ADR-0012): one account per analyst
  const linkedTo = Object.fromEntries(users.filter(u => u.analyst).map(u => [u.analyst.id, u]));
  const analystOpts = u => `<option value="" ${u.analyst ? '' : 'selected'}>Not linked</option>` +
    ANALYSTS.map(a => { const other = linkedTo[a.id] && linkedTo[a.id].id !== u.id ? linkedTo[a.id] : null;
      return `<option value="${esc(a.id)}" ${u.analyst && u.analyst.id === a.id ? 'selected' : ''} ${other ? 'disabled' : ''}>${esc(a.name)}${other ? ' (linked to ' + esc(other.name) + ')' : ''}</option>`; }).join('');
  const waiting = users.filter(u => u.active && !u.role).length;
  let body = '';
  if (apiAccess.tab === 'users'){
    body = `${waiting ? `<div class="help-banner">${waiting} ${waiting === 1 ? 'person has' : 'people have'} signed in and ${waiting === 1 ? 'is' : 'are'} waiting for a role.</div>` : ''}
      <div class="card"><div class="card-h"><h2>Accounts</h2><span class="muted">${users.length} · created when someone first signs in</span></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Person</th><th>Username</th><th>Role</th><th>Analyst</th><th>Active</th><th>Last signed in</th></tr></thead><tbody>
      ${users.map(u => { const me = u.id === myId; return `<tr>
        <td><span class="who"><span class="avatar sm">${esc(initials(u.name || u.username))}</span><span><b style="font-weight:500">${esc(u.name)}</b>${me ? ' <span class="chip">you</span>' : ''}${u.email ? `<div class="sub">${esc(u.email)}</div>` : ''}</span></span></td>
        <td class="mono">@${esc(u.username)}</td>
        <td><select class="select" data-api-role="${esc(u.id)}" aria-label="Role for ${esc(u.name)}" ${me ? 'disabled title="You cannot change your own role"' : ''}>${roleOpts(u.role && u.role.id)}</select></td>
        <td><select class="select" data-api-analyst="${esc(u.id)}" aria-label="Analyst on the roster for ${esc(u.name)}">${analystOpts(u)}</select></td>
        <td><span class="toggle"><input type="checkbox" data-api-active="${esc(u.id)}" ${u.active ? 'checked' : ''} ${me ? 'disabled title="You cannot switch off your own account"' : ''} aria-label="${esc(u.name)} can sign in"><span></span></span></td>
        <td class="muted" style="white-space:nowrap">${u.active ? (u.lastSeenAt ? fmtDur(now() - Date.parse(u.lastSeenAt)).trim() + ' ago' : 'Never') : 'Switched off'}</td></tr>`; }).join('')}
      </tbody></table></div></div>`;
  } else {
    const groups = [...new Set(PERMS.map(p => p.group))];
    body = `<div class="card"><div class="card-h"><h2>Roles & permissions</h2><span class="muted">changes apply at once; the Administrator role keeps every permission</span></div>
      <div class="tbl-wrap"><table class="tbl matrix"><thead><tr><th>Permission</th>${roles.map(r => `<th class="role">${esc(r.name)}<small>${r.users} ${r.users === 1 ? 'person' : 'people'}</small></th>`).join('')}</tr></thead><tbody>
      ${groups.map(g => `<tr class="grp"><td colspan="${roles.length + 1}">${esc(g)}</td></tr>` + PERMS.filter(p => p.group === g).map(p => `<tr><td>${esc(p.label)}</td>${roles.map(r =>
        `<td class="c"><input type="checkbox" data-api-perm="${esc(p.id)}" data-api-perm-role="${esc(r.id)}" ${r.permissions.includes(p.id) ? 'checked' : ''} ${r.locked ? 'disabled' : ''} aria-label="${esc(r.name)}: ${esc(p.label)}"></td>`).join('')}</tr>`).join('')).join('')}
      </tbody></table></div></div>`;
  }
  root.innerHTML = `<div class="perm-note">${ICON.lock}<span>Accounts and roles are stored by the Watchfloor API and checked on every request. Sign-in and MFA are handled by the identity provider.</span></div>
    <div class="seg" role="tablist" style="align-self:flex-start">${[['users', 'Users'], ['roles', 'Roles & permissions']].map(([k, l]) =>
      `<button role="tab" data-api-tab="${k}" aria-pressed="${apiAccess.tab === k}">${l}</button>`).join('')}</div>${body}`;

  $$('[data-api-tab]', root).forEach(b => b.addEventListener('click', () => { apiAccess.tab = b.dataset.apiTab; renderAccessApi(); }));
  $$('[data-api-role]', root).forEach(s => s.addEventListener('change', () => {
    const u = users.find(x => x.id === s.dataset.apiRole);
    accessChange(`/api/v1/users/${encodeURIComponent(u.id)}`, {type:'setRole', role:s.value || null}, `${u.name}: role updated`);
  }));
  $$('[data-api-analyst]', root).forEach(s => s.addEventListener('change', async () => {
    const u = users.find(x => x.id === s.dataset.apiAnalyst), a = s.value ? analystById[s.value] : null;
    await accessChange(`/api/v1/users/${encodeURIComponent(u.id)}`, {type:'setAnalyst', analyst:s.value || null},
      a ? `${u.name} is linked to ${a.name}` : `${u.name} is not linked to an analyst`);
    // Your own link: "My status", "My incidents" and "Find my desk" follow it at once
    const mine = u.id === myId && apiAccess.users && apiAccess.users.find(x => x.id === myId);
    if (mine) { BOOT.me.analyst = mine.analyst; linkSignedInAnalyst(); scheduleRefresh(); }
  }));
  $$('[data-api-active]', root).forEach(cb => cb.addEventListener('change', () => {
    const u = users.find(x => x.id === cb.dataset.apiActive);
    accessChange(`/api/v1/users/${encodeURIComponent(u.id)}`, {type:'setActive', active:cb.checked}, cb.checked ? `${u.name} can sign in again` : `${u.name} is switched off and signed out`);
  }));
  $$('[data-api-perm]', root).forEach(cb => cb.addEventListener('change', () => {
    const r = roles.find(x => x.id === cb.dataset.apiPermRole);
    const next = cb.checked ? [...new Set(r.permissions.concat(cb.dataset.apiPerm))] : r.permissions.filter(p => p !== cb.dataset.apiPerm);
    accessChange(`/api/v1/roles/${encodeURIComponent(r.id)}`, {permissions:next}, `${r.name}: permissions updated`);
  }));
}
