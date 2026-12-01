/* =========================================================
   Shared fragments
   ========================================================= */
const sevPill = s => `<span class="sev ${s}">${SEV_LABEL[s]}</span>`;
const statePill = s => `<span class="st st-${s}">${STATE[s].label}</span>`;
const statusTag = s => `<span class="status" style="--c:${STATUS_COLOR[s]}"><i></i>${STATUS[s]}</span>`;
function whoCell(id){
  if (!id) return `<span class="muted">Unassigned</span>`;
  const a = analystById[id];
  return `<span class="who"><span class="avatar sm ring" style="--ring:${STATE[analystState(a)].color}">${initials(a.name)}</span>${esc(a.name)}</span>`;
}
function slaCell(i){
  if (!isOpen(i)) return `<span class="muted" style="font-size:12px">Closed in ${fmtDur(i.resolvedAt - i.created)}</span>`;
  const total = prefs.sla[i.severity] * MIN, used = now() - i.created, left = total - used;
  const pct = Math.min(100, used / total * 100);
  const c = left < 0 ? 'var(--crit)' : pct > 75 ? 'var(--st-working)' : 'var(--st-available)';
  return `<div class="sla ${left < 0 ? 'breach' : ''}" data-sla="${i.id}"><div class="bar"><i style="width:${pct}%;--c:${c}"></i></div><span>${left < 0 ? 'Breached ' + fmtDur(-left) + ' ago' : fmtDur(left) + ' left'}</span></div>`;
}
const lvlColor = l => l >= 12 ? 'var(--crit)' : l >= 10 ? 'var(--high)' : l >= 7 ? 'var(--med)' : 'var(--low)';
const sevColor = s => `var(--${s === 'critical' ? 'crit' : s === 'high' ? 'high' : s === 'medium' ? 'med' : 'low'})`;
// data-jump="view" + data-f='{filters}' makes any element navigate to a filtered view
const J = (v, f) => `data-jump="${v}"${f ? ` data-f="${esc(JSON.stringify(f))}"` : ''}`;
const kpiBtn = (cls, jump, lbl, val, sub, title) => `<button class="kpi ${cls}" ${jump} title="${esc(title || '')}"><span class="lbl">${lbl}</span><span class="val">${val}</span><span class="sub">${sub}</span><span class="go">${ICON.arrow}</span></button>`;
const INC_DEFAULT = {q:'', sev:'all', status:'open', who:'any', tactic:'all', age:'any', help:false};
const AL_DEFAULT = {q:'', min:0, agent:'any', tactic:'all', time:'all'};
const AG_DEFAULT = {q:'', state:'all', group:'all', os:'all'};
const TEAM_DEFAULT = {q:'', role:'all', state:'all'};
function jump(view, f){
  closeDrawer();
  f = f || {};
  pushNav();
  if (view === 'incidents') Object.assign(incFilter, INC_DEFAULT, f);
  else if (view === 'alerts') Object.assign(alertFilter, AL_DEFAULT, f);
  else if (view === 'floor'){ floorFilter = f.state || 'all'; if (f.desk) selectDesk(f.desk, true); }
  else if (view === 'agents') Object.assign(agentFilter, AG_DEFAULT, f);
  else if (view === 'team') Object.assign(teamFilter, TEAM_DEFAULT, f);
  else if (view === 'coverage'){ covFilter = f.filter || 'all'; covQ = ''; covTactic = f.tactic || 'all'; }
  go(view, true);
}
const fmeta = (n, total, noun, active, key) => `Showing <b>${n}</b> of ${total} ${noun}${active ? ` · <button class="link-btn" data-clear="${key}">Clear filters</button>` : ''}`;
function clearFilters(k){
  if (k === 'inc'){ Object.assign(incFilter, INC_DEFAULT); renderIncidents(); }
  else if (k === 'al'){ Object.assign(alertFilter, AL_DEFAULT); renderAlerts(); }
  else if (k === 'ag'){ Object.assign(agentFilter, AG_DEFAULT); renderAgents(); }
  else if (k === 'team'){ Object.assign(teamFilter, TEAM_DEFAULT); renderTeam(); }
  else if (k === 'users'){ userQ = ''; userRole = 'all'; userStatus = 'all'; renderAccess(); }
  else if (k === 'cov'){ covFilter = 'all'; covQ = ''; covTactic = 'all'; covWindow = 'all'; renderCoverage(); }
  else if (k === 'intel'){ Object.assign(intelFilter, INTEL_DEFAULT); renderIntel(); }
}

