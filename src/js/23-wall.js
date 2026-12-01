/* =========================================================
   6. Wall display
   ========================================================= */
let wallOn = false, wallTimer = null, wallFs = false;
let wallPrevMode = null;
function openWall(){
  if (!can('floor.view')){ toast('Wall display needs floor access', 'Ask an administrator for "View the analyst floor".', 'var(--crit)'); return; }
  closeDrawer(); closeProfile(); $('#notifPop').hidden = true;
  if (!$('#view-floor').dataset.built) renderFloor();
  wallOn = true;
  $('#wall').hidden = false;
  $('#wallStage').appendChild($('#stage'));
  wallPrevMode = floorMode;
  if (!F3.failed) floorMode = '3d';
  $('#floor2d').hidden = floorMode !== '2d'; $('#floor3d').hidden = floorMode !== '3d'; $('#labels').hidden = floorMode !== '3d';
  if (floorMode === '3d' && init3D()){ resize3D(); start3D(); flyTo(F3.home.pos, F3.home.target, 1.2); }
  else { floorMode = '2d'; $('#floor2d').hidden = false; update2D(); }
  floorRefresh();
  renderWall();
  clearInterval(wallTimer); wallTimer = setInterval(renderWallClock, 1000);
  try { const el = $('#wall'); if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); } catch(e){}
  setTimeout(() => $('#wallExit').focus(), 50);
}
function closeWall(){
  if (!wallOn) return;
  wallOn = false; clearInterval(wallTimer);
  if (wallPrevMode) floorMode = F3.failed ? '2d' : wallPrevMode;
  $('#view-floor .floor').prepend($('#stage'));
  $('#wall').hidden = true;
  try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch(e){}
  if (current === 'floor') renderFloor(); else stop3D();
}
$('#wallExit').addEventListener('click', closeWall);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && wallOn && wallFs) closeWall(); wallFs = !!document.fullscreenElement; });
function renderWallClock(){
  const t = $('#wallTime'); if (!t) return;
  const d = new Date();
  t.textContent = d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', hour12:!prefs.h24});
  $('#wallDate').textContent = `${d.toLocaleDateString([], {weekday:'long', day:'numeric', month:'long'})} · ${prefs.shiftName} ${shiftWindow('B')}`;
}
function renderWall(){
  if (!wallOn) return;
  const open = incidents.filter(isOpen), sc = stateCounts();
  const att = DESKS.map(d => ({d, a:analystAtDesk(d.id), st:deskState(d)})).filter(x => x.st === 'critical' || x.st === 'help');
  const recent = alerts.filter(a => a.level >= 7).slice(0, 6);
  $('#wallSide').innerHTML = `
    <div style="display:flex;align-items:center;gap:10px"><svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="8" fill="var(--accent)"/><path d="M7 22a9 9 0 0118 0" stroke="var(--accent-ink)" stroke-width="2.6" fill="none" stroke-linecap="round"/><circle cx="16" cy="22" r="2.2" fill="var(--accent-ink)"/></svg><b style="font-family:var(--font-display);font-size:18px">Watchfloor</b><span class="demo-chip" style="margin-left:auto">Sample data</span></div>
    <div class="wall-clock"><b id="wallTime"></b><span id="wallDate"></span></div>
    <div class="wall-kpis">${[['Open', open.length, 'var(--fg)'], ['Critical', open.filter(i => i.severity === 'critical').length, 'var(--crit)'], ['SLA breached', open.filter(slaBreached).length, 'var(--high)'], ['Unassigned', open.filter(i => !i.assignee).length, 'var(--med)']].map(([l, n, c]) => `<div><b style="color:${c}">${n}</b><span>${l}</span></div>`).join('')}</div>
    <div class="legend">${STATE_ORDER.filter(s => s !== 'empty').map(s => `<span style="--c:${STATE[s].color}"><i style="border-radius:50%"></i>${STATE[s].label} <b class="mono">${sc[s]}</b></span>`).join('')}</div>
    <div><div class="sec-h">Needs attention</div><div class="list">${att.map(({d, a, st}) => { const w = openFor(a.id).sort((p, q) => sevSortKey(p) - sevSortKey(q))[0]; return `<div class="item" style="cursor:default"><span class="avatar sm ring" style="--ring:${STATE[st].color}">${initials(a.name)}</span><span class="grow"><span class="title">${esc(a.name)} · ${d.id}</span><span class="sub">${STATE[st].label}${w ? ' · ' + esc(w.title) : ''}</span></span></div>`; }).join('') || '<div class="muted">Everyone is on track.</div>'}</div></div>
    <div><div class="sec-h">Latest alerts, level 7+</div><div class="alerts-mini">${recent.map(a => `<div><span class="muted">${fmtClock(a.t)}</span><span style="color:${lvlColor(a.level)}">L${a.level}</span><span>${esc(a.agent)}</span><span>${esc(a.desc)}</span></div>`).join('')}</div></div>
    <div class="muted" style="margin-top:auto">Agents not reporting: <b style="color:var(--fg)">${AGENTS.filter(agentDown).length}</b> of ${AGENTS.length}</div>`;
  renderWallClock();
}

