/* =========================================================
   Floor: shared selection, 2D plan, floor view and side panel
   Uses the same layout as the 3D room (ROOM, DESKS, ZONES).
   ========================================================= */
let selDesk = null, selZone = null;
let floorFilter = 'all';
let floorMode = prefs.floorMode;
let floorColorBy = 'people'; // 'people' = analyst work state, 'ws' = workstation state
function selectDesk(id, fly){
  selDesk = id; selZone = null;
  if (current === 'floor' || wallOn){ renderFloorPanel(); update2D(); }
  if (F3.ready){ updateSelection3D(); if (fly && id) flyToDesk(id); }
  else if (fly) F3.pendingFly = id;
}
function selectZone(id, fly){
  selZone = id; selDesk = null;
  if (current === 'floor' || wallOn){ renderFloorPanel(); update2D(); }
  if (F3.ready){ updateSelection3D(); if (id && fly !== false) flyToZone(id); }
  else if (id) F3.pendingZone = id;
}

/* ---------- 2D plan */
const S = 28; // px per metre
const tx = x => (x - ROOM.x1 + .5) * S, tz = z => (z - ROOM.z1 + .5) * S;
const VBW = (ROOM.x2 - ROOM.x1 + 1) * S, VBH = (ROOM.z2 - ROOM.z1 + 1) * S;
const ZONE_FILL = {ops:'transparent', wall:'transparent', command:'var(--surface-3)', intel:'color-mix(in srgb,var(--st-help) 8%,transparent)', ir:'color-mix(in srgb,var(--crit) 7%,transparent)', brief:'color-mix(in srgb,var(--med) 8%,transparent)', infra:'color-mix(in srgb,var(--low) 9%,transparent)'};
function floorSVG(opt){
  opt = opt || {};
  const mini = !!opt.mini, id = mini ? 'm' : '';
  const R = (x1, z1, x2, z2, a) => `<rect x="${tx(x1)}" y="${tz(z1)}" width="${(x2 - x1) * S}" height="${(z2 - z1) * S}" ${a}/>`;
  let s = `<svg viewBox="${opt.vb || `0 0 ${VBW} ${VBH}`}" ${mini ? '' : 'id="plan2d"'} role="img" aria-label="Floor plan of the SOC">
  <defs><pattern id="tiles${id}" width="${0.6*S}" height="${0.6*S}" patternUnits="userSpaceOnUse"><path d="M ${0.6*S} 0 L 0 0 0 ${0.6*S}" fill="none" stroke="var(--line-soft)" stroke-width="1"/></pattern></defs>
  ${R(ROOM.x1, ROOM.z1, ROOM.x2, ROOM.z2, 'fill="var(--surface-2)"')}
  ${R(ROOM.x1, ROOM.z1, ROOM.x2, ROOM.z2, `fill="url(#tiles${id})"`)}`;
  // zones (rooms get a tinted fill, a border and a clickable label)
  ZONES.filter(z => z.id !== 'ops' && z.id !== 'wall').forEach(z => {
    const [x1, z1, x2, z2] = z.rect, sel = !mini && selZone === z.id;
    s += `<g class="zone2d" ${mini ? '' : `data-zone="${z.id}" role="button" tabindex="0" aria-label="${esc(z.name)}"`}>${R(x1, z1, x2, z2, `fill="${ZONE_FILL[z.id]}" stroke="${sel ? 'var(--accent)' : 'var(--muted)'}" stroke-width="${sel ? 3 : 1.5}" ${z.id === 'command' ? 'rx="4"' : ''}`)}
      ${mini ? '' : `<text x="${tx((x1 + x2) / 2)}" y="${tz(z1) + 16}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--muted)">${esc(z.name)}</text>`}</g>`;
  });
  if (!mini && (selZone === 'ops' || selZone === 'wall')){ const [x1, z1, x2, z2] = zoneById[selZone].rect; s += R(x1, z1, x2, z2, 'fill="none" stroke="var(--accent)" stroke-width="3" stroke-dasharray="6 4" rx="6"'); }
  // risers, video wall, room furniture, racks
  s += `${R(-9.2, -2.3, 9.2, 3.2, 'fill="var(--surface-3)" opacity=".55"')}${R(-9.2, .7, 9.2, 3.2, 'fill="var(--surface-3)" opacity=".7"')}
    <line x1="${tx(-9.2)}" x2="${tx(9.2)}" y1="${tz(-2.3)}" y2="${tz(-2.3)}" stroke="var(--accent)" stroke-opacity=".5"/><line x1="${tx(-9.2)}" x2="${tx(9.2)}" y1="${tz(.7)}" y2="${tz(.7)}" stroke="var(--accent)" stroke-opacity=".5"/>
    <g ${mini ? '' : 'data-zone="wall" class="zone2d" role="button" tabindex="0" aria-label="Video wall"'}>${R(-7, -9.95, 7, -9.6, 'fill="var(--accent)" rx="2"')}</g>
    ${mini ? '' : `<text x="${tx(0)}" y="${tz(-9.6) + 16}" text-anchor="middle" fill="var(--muted)" font-size="11" font-family="var(--font-mono)" letter-spacing="2">VIDEO WALL</text>`}
    ${[-13.3, -11.1].map(x => R(x - .8, -9.95, x + .8, -9.75, 'fill="var(--st-help)" opacity=".7"')).join('')}
    <ellipse cx="${tx(12.3)}" cy="${tz(-6.6)}" rx="${1.5*S}" ry="${.68*S}" fill="var(--surface-3)" stroke="var(--line)"/>
    ${R(ROOM.x2 - .12, -7.5, ROOM.x2, -5.7, 'fill="var(--crit)" opacity=".6"')}
    ${R(-13.2, 4.9, -12, 8.7, 'fill="var(--surface-3)" stroke="var(--line)" rx="3"')}
    ${R(ROOM.x1, 5.9, ROOM.x1 + .12, 7.7, 'fill="var(--med)" opacity=".7"')}
    ${RACKS.map((rk, k) => R(10.45 + k * .72, 7.4, 11.05 + k * .72, 8.4, `fill="${rk.status === 'Warning' ? 'var(--st-working)' : 'var(--fg)'}" opacity="${rk.status === 'Warning' ? .7 : .35}" rx="2"`)).join('')}
    <path d="M${tx(-1.6)} ${tz(ROOM.z2)} H${tx(ROOM.x1)} V${tz(ROOM.z1)} H${tx(ROOM.x2)} V${tz(ROOM.z2)} H${tx(1.6)}" fill="none" stroke="var(--muted)" stroke-width="6" stroke-linejoin="round"/>
    ${mini ? '' : `<text x="${tx(0)}" y="${tz(ROOM.z2) - 8}" text-anchor="middle" fill="var(--faint)" font-size="11" font-family="var(--font-mono)">ENTRANCE</text>`}`;
  // desks
  DESKS.forEach(d => {
    const a = analystAtDesk(d.id), col = deskColour(d), ws = wsState(d), st = deskState(d);
    const dim = !mini && floorFilter !== 'all' && floorFilter !== col.key;
    const sel = !mini && selDesk === d.id;
    const urgent = prefs.pulse && col.urgent;
    const w = d.w * S, dh = 0.84 * S, onDesk = a && a.presence === 'online';
    s += `<g class="desk2d ${dim ? 'dimmed' : ''}" ${mini ? `data-locate="${d.id}"` : `data-desk="${d.id}" tabindex="0" role="button" aria-label="Desk ${d.id}${a ? ', ' + esc(a.name) + ', ' + STATE[st].label : ''}, workstation ${WS[ws].label.toLowerCase()}"`} transform="translate(${tx(d.x)},${tz(d.z)})">
      <circle cx="0" cy="${0.55*S}" r="${1.05*S}" fill="${col.css}" opacity="${col.off ? 0 : 0.12}" class="${urgent ? 'pulse' : ''}"/>
      <rect class="deskrect" x="${-w/2}" y="${-dh/2}" width="${w}" height="${dh}" rx="3" fill="var(--surface-3)" stroke="${sel ? 'var(--accent)' : 'var(--line)'}" stroke-width="${sel ? 3 : 1}"/>
      ${[-.62, 0, .62].map(mx => `<rect x="${(mx - .27) * S}" y="${-dh/2 + 3}" width="${.54 * S}" height="3" rx="1" fill="${ws === 'active' ? col.css : ws === 'disconnected' ? 'var(--crit)' : 'var(--faint)'}" opacity=".9"/>`).join('')}
      <circle cx="0" cy="${0.62*S}" r="${0.36*S}" fill="${onDesk ? 'var(--surface)' : 'var(--surface-2)'}" stroke="${col.css}" stroke-width="${mini ? 2.5 : 3}" class="${urgent ? 'pulse' : ''}"/>
      ${a && !mini ? `<text x="0" y="${0.62*S + 3.5}" text-anchor="middle" font-size="9" font-weight="700" fill="var(--fg)">${initials(a.name)}</text>` : ''}
      ${!mini ? `<text x="0" y="${1.38*S}" text-anchor="middle" font-size="10" fill="${a ? 'var(--fg)' : 'var(--faint)'}" font-weight="500">${a ? esc(a.name.split(' ')[0]) : ws === 'disconnected' ? 'Fault' : 'Empty'}</text>
      <text x="${-w/2 + 4}" y="${dh/2 - 4}" font-size="8.5" fill="var(--faint)" font-family="var(--font-mono)">${d.id}</text>` : ''}
      ${!mini && a && openFor(a.id).length && floorColorBy === 'people' ? `<g transform="translate(${w/2 - 9},${-dh/2 + 10})"><circle r="7.5" fill="${col.css}"/><text y="3" text-anchor="middle" font-size="9" font-weight="700" fill="#0A0E15">${openFor(a.id).length}</text></g>` : ''}
    </g>`;
  });
  return s + '</svg>';
}
const vb = {x:0, y:0, w:VBW, h:VBH};
function update2D(){
  const host = $('#floor2d'); if (!host || host.hidden) return;
  const ae = document.activeElement, focusDesk = ae && host.contains(ae) && ae.dataset ? ae.dataset.desk : null;
  host.innerHTML = floorSVG({vb:`${vb.x} ${vb.y} ${vb.w} ${vb.h}`});
  if (focusDesk){ const el = host.querySelector(`[data-desk="${focusDesk}"]`); if (el) el.focus(); }
}
function zoom2D(f, cx, cy){
  const nw = Math.min(VBW * 1.6, Math.max(VBW / 5, vb.w * f)), nh = nw * VBH / VBW;
  cx = cx ?? vb.x + vb.w/2; cy = cy ?? vb.y + vb.h/2;
  vb.x = cx - (cx - vb.x) * nw / vb.w; vb.y = cy - (cy - vb.y) * nh / vb.h; vb.w = nw; vb.h = nh;
  const svg = $('#plan2d'); if (svg) svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
}
function bind2D(host){
  let drag = null;
  host.addEventListener('wheel', e => {
    e.preventDefault();
    const svg = $('#plan2d'); if (!svg) return;
    const p = svgPoint(svg, e.clientX, e.clientY);
    zoom2D(e.deltaY > 0 ? 1.12 : 0.89, p.x, p.y);
  }, {passive:false});
  host.addEventListener('pointerdown', e => { drag = {x:e.clientX, y:e.clientY, vx:vb.x, vy:vb.y, moved:false}; });
  host.addEventListener('pointermove', e => {
    if (!drag) return;
    const svg = $('#plan2d'); const r = svg.getBoundingClientRect();
    const scale = Math.max(vb.w / r.width, vb.h / r.height);
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4){ drag.moved = true; svg.classList.add('dragging'); }
    if (drag.moved){ vb.x = drag.vx - dx * scale; vb.y = drag.vy - dy * scale; svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`); }
  });
  const end = e => {
    if (!drag) return;
    const moved = drag.moved; drag = null;
    const svg = $('#plan2d'); if (svg) svg.classList.remove('dragging');
    if (moved || !e.target.closest) return;
    const g = e.target.closest('[data-desk]'); if (g){ selectDesk(g.dataset.desk); return; }
    const z = e.target.closest('[data-zone]'); if (z) selectZone(z.dataset.zone);
  };
  host.addEventListener('pointerup', end);
  host.addEventListener('pointerleave', () => { if (drag){ drag = null; const svg = $('#plan2d'); if (svg) svg.classList.remove('dragging'); } });
  host.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target; if (!t.dataset) return;
    if (t.dataset.desk){ e.preventDefault(); selectDesk(t.dataset.desk); } else if (t.dataset.zone){ e.preventDefault(); selectZone(t.dataset.zone); }
  });
}
function svgPoint(svg, cx, cy){
  const pt = svg.createSVGPoint(); pt.x = cx; pt.y = cy;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}

/* ---------- floor view */
function renderFloor(){
  const root = $('#view-floor');
  if (!root.dataset.built){
    root.dataset.built = '1';
    root.innerHTML = `<div class="floor">
      <div class="stage" id="stage">
        <div id="floor3d"></div>
        <div id="floor2d" hidden></div>
        <div class="labels" id="labels"></div>
        <div class="stage-top">
          <div class="seg" id="modeSeg"><button data-mode="3d">${ICON.cube}3D room</button><button data-mode="2d">${ICON.plan}2D plan</button></div>
          <div class="seg" id="colorSeg" role="group" aria-label="Colour desks by"><button data-cb="people" data-tip="Desk lights show what each analyst is working on">People</button><button data-cb="ws" data-tip="Desk lights show workstation state: active, idle, locked, disconnected">Workstations</button></div>
          <div class="seg" id="filterSeg">${['all','critical','help','working','available','away'].map(s => `<button data-f="${s}">${s === 'all' ? 'Everyone' : STATE[s].label}</button>`).join('')}</div>
          <select class="select" id="zoneSel" aria-label="Go to a zone"><option value="">Go to a zone…</option>${ZONES.map(z => `<option value="${z.id}">${esc(z.name)}</option>`).join('')}</select>
          <select class="select" id="findAnalyst" aria-label="Find an analyst"><option value="">Find an analyst…</option>${ANALYSTS.slice().sort((p, q) => p.name.localeCompare(q.name)).map(a => `<option value="${a.id}">${esc(a.name)} · ${esc(a.role)}</option>`).join('')}</select>
        </div>
        <div class="stage-legend" id="legend"></div>
        <div class="stage-hint" id="hint"></div>
        <div class="stage-ctrl">
          <button class="icon-btn" data-ctl="in" aria-label="Zoom in" title="Zoom in">${ICON.plus}</button>
          <button class="icon-btn" data-ctl="out" aria-label="Zoom out" title="Zoom out">${ICON.minus}</button>
          <button class="icon-btn" data-ctl="reset" aria-label="Reset view" title="Reset view">${ICON.reset}</button>
          <button class="icon-btn" data-ctl="top" aria-label="Top-down view" title="Top-down view" data-3d>${ICON.top}</button>
          <button class="icon-btn" data-ctl="rotate" aria-label="Auto-rotate" title="Auto-rotate" data-3d>${ICON.orbit}</button>
          <button class="icon-btn" data-ctl="labels" aria-label="Show name labels" title="Name labels">${ICON.tag}</button>
          <button class="icon-btn" data-ctl="wall" aria-label="Wall display" title="Wall display">${ICON.tv}</button>
        </div>
      </div>
      <aside class="floor-panel" id="floorPanel" aria-label="Floor details"></aside>
    </div>`;
    $('#modeSeg').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b){ floorMode = b.dataset.mode; renderFloor(); } });
    $('#colorSeg').addEventListener('click', e => { const b = e.target.closest('[data-cb]'); if (b && b.dataset.cb !== floorColorBy){ floorColorBy = b.dataset.cb; floorFilter = 'all'; floorRefresh(); } });
    $('#filterSeg').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b){ floorFilter = b.dataset.f; floorRefresh(); } });
    $('.stage-ctrl').addEventListener('click', e => { const b = e.target.closest('[data-ctl]'); if (b) control(b.dataset.ctl); });
    bind2D($('#floor2d'));
    $('#zoneSel').addEventListener('change', e => { const z = e.target.value; e.target.value = ''; if (z) selectZone(z); });
    $('#findAnalyst').addEventListener('change', e => { const a = analystById[e.target.value]; e.target.value = ''; if (a){ floorFilter = 'all'; selectDesk(a.desk, true); floorRefresh(); } });
    $('#legend').addEventListener('click', e => { const b = e.target.closest('[data-lf]'); if (b){ floorFilter = floorFilter === b.dataset.lf ? 'all' : b.dataset.lf; floorRefresh(); } });
    $('#labels').addEventListener('click', e => { const b = e.target.closest('[data-desk]'); if (b) selectDesk(b.dataset.desk, true); });
  }
  $$('#modeSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === floorMode));
  $('#floor2d').hidden = floorMode !== '2d';
  $('#floor3d').hidden = floorMode !== '3d';
  $('#labels').hidden = floorMode !== '3d';
  $('#hint').textContent = floorMode === '3d' ? 'Drag to rotate · right-drag to pan · scroll to zoom · click a desk or a room' : 'Drag to pan · scroll to zoom · click a desk or a room';
  $$('[data-3d]').forEach(b => b.hidden = floorMode !== '3d');
  if (floorMode === '3d'){ if (init3D()) start3D(); }
  else stop3D();
  floorRefresh();
}
function floorRefresh(){
  if (current !== 'floor' && !wallOn) return;
  $$('#colorSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.cb === floorColorBy));
  $('#filterSeg').hidden = floorColorBy !== 'people';
  $$('#filterSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === floorFilter));
  const rb = $('[data-ctl="rotate"]'); if (rb) rb.setAttribute('aria-pressed', !!prefs.autoRotate);
  const lb = $('[data-ctl="labels"]'); if (lb) lb.setAttribute('aria-pressed', !!prefs.labels);
  if (floorColorBy === 'ws'){
    const wc = wsCounts();
    $('#legend').innerHTML = `<div class="sec-h" style="margin:0 0 2px">Workstations</div>` + WS_ORDER.map(k => `<button class="row" data-lf="ws:${k}" aria-pressed="${floorFilter === 'ws:' + k}" style="--c:${WS[k].color}" data-tip="${esc(WS[k].desc)}"><i></i>${WS[k].label}<b>${wc[k]}</b></button>`).join('');
  } else {
    const sc = stateCounts();
    $('#legend').innerHTML = `<div class="sec-h" style="margin:0 0 2px">People</div>` + STATE_ORDER.map(s => `<button class="row" data-lf="${s}" aria-pressed="${floorFilter === s}" style="--c:${STATE[s].color}" data-tip="${esc(STATE[s].desc)}"><i></i>${STATE[s].label}<b>${sc[s]}</b></button>`).join('');
  }
  update2D();
  if (F3.ready) updateFloor3D();
  const fp = $('#floorPanel'); if (!fp || !fp.contains(document.activeElement)) renderFloorPanel();
}
function control(c){
  if (c === 'wall'){ openWall(); return; }
  if (c === 'labels'){ prefs.labels = !prefs.labels; savePrefs(); floorRefresh(); return; }
  if (floorMode === '2d'){
    if (c === 'in') zoom2D(0.8); else if (c === 'out') zoom2D(1.25);
    else if (c === 'reset'){ vb.x = 0; vb.y = 0; vb.w = VBW; vb.h = VBH; update2D(); }
    return;
  }
  if (!F3.ready) return;
  if (c === 'in') dolly(0.78); else if (c === 'out') dolly(1.28);
  else if (c === 'reset') flyTo(F3.home.pos, F3.home.target);
  else if (c === 'top') flyTo(new THREE.Vector3(0, 34, 0.01), new THREE.Vector3(0, 0, 0));
  else if (c === 'rotate'){ prefs.autoRotate = !prefs.autoRotate; savePrefs(); floorRefresh(); }
}

/* ---------- side panel: floor summary, desk, or zone */
const wsLine = d => { const ws = wsState(d), a = analystAtDesk(d.id); return `<span class="status" style="--c:${WS[ws].color}"><i></i>Workstation ${WS[ws].label.toLowerCase()}</span><span class="muted" style="font-size:12px">${ws === 'locked' ? 'locked while away' : ws === 'idle' && a ? `no activity since ${fmtClock(lastActivity(a))}` : ws === 'active' && a ? `last activity ${fmtDur(now() - lastActivity(a))} ago` : ws === 'disconnected' ? esc(d.fault || 'offline') : ''}</span>`; };
function zonePanel(z){
  const desks = DESKS.filter(d => d.zone === z.id), people = desks.map(d => analystAtDesk(d.id)).filter(Boolean);
  const [x1, z1, x2, z2] = z.rect, area = Math.round((x2 - x1) * (z2 - z1));
  let body = '';
  if (z.id === 'ops' || z.id === 'intel' || z.id === 'command'){
    const sc = {}; desks.forEach(d => { const s = deskState(d); sc[s] = (sc[s] || 0) + 1; });
    const wc = {}; desks.forEach(d => { const w = wsState(d); wc[w] = (wc[w] || 0) + 1; });
    body = `<div class="stats3"><div><b>${people.filter(a => a.presence === 'online').length}</b><span>At their desk</span></div><div><b>${desks.length}</b><span>Desks</span></div><div><b>${people.reduce((n, a) => n + openFor(a.id).length, 0)}</b><span>Open incidents</span></div></div>
      <div><div class="sec-h">People</div><div class="legend">${STATE_ORDER.filter(s => sc[s]).map(s => `<span style="--c:${STATE[s].color}"><i style="border-radius:50%"></i>${STATE[s].label} <b class="mono">${sc[s]}</b></span>`).join('')}</div></div>
      <div><div class="sec-h">Workstations</div><div class="legend">${WS_ORDER.filter(k => wc[k]).map(k => `<span style="--c:${WS[k].color}"><i></i>${WS[k].label} <b class="mono">${wc[k]}</b></span>`).join('')}</div></div>
      <div><div class="sec-h">Desks</div><div class="list">${desks.map(d => { const a = analystAtDesk(d.id), st = deskState(d); return `<button class="item" data-desk="${d.id}"><span class="avatar sm ring" style="--ring:${STATE[st].color}">${a ? initials(a.name) : '—'}</span><span class="grow"><span class="title">${a ? esc(a.name) : 'Empty desk'}</span><span class="sub">${a ? STATE[st].label + ' · ' : ''}workstation ${WS[wsState(d)].label.toLowerCase()}</span></span><span class="mono muted">${d.id}</span></button>`; }).join('')}</div></div>`;
  } else if (z.id === 'ir'){
    const use = irRoomUse();
    body = use ? `<div class="help-banner" style="background:color-mix(in srgb,var(--crit) 12%,transparent);color:var(--crit)">${ICON.shield}<span>In use: bridge for ${use.id} (${use.priority})</span></div>
      <div class="list"><button class="item" data-inc="${use.id}"><span class="chip prio-${use.priority}">${use.priority}</span><span class="grow"><span class="title">${esc(use.title)}</span><span class="sub">Owner ${use.assignee ? esc(analystById[use.assignee].name) : 'unassigned'}${use.escalation ? ' · escalated to ' + esc(analystById[use.escalation].name) : ''} · ${STATUS[use.status]}</span></span></button></div>`
      : `<p style="margin:0"><span class="stat-word s-good">Available</span> No P1 incident currently needs a bridge.</p>`;
    body += `<p class="muted" style="margin:0;font-size:12px">Room use is simulated: the room shows as booked when a P1 incident is being investigated or contained.</p>`;
  } else if (z.id === 'brief'){
    body = `<div class="dl"><div><span>Next session</span><b>${esc(prefs.shiftName)} handover at ${shiftWindow('B').slice(-5)}</b></div><div><span>To hand over</span><b>${incidents.filter(isOpen).length} open incidents</b></div></div>${can('incidents.view') ? `<div><button class="btn sm" ${J('handover')}>Open the shift handover</button></div>` : ''}`;
  } else if (z.id === 'infra'){
    body = `<div class="list">${RACKS.map(r => `<div class="item" style="cursor:default;align-items:flex-start"><span class="mono muted" style="min-width:24px">${r.id}</span><span class="grow"><span class="title">${esc(r.name)}</span><span class="sub">${r.units.map(esc).join(' · ')}${r.note ? `<br><b style="color:var(--st-working)">${esc(r.note)}</b>` : ''}</span></span><span class="status" style="--c:${r.status === 'Warning' ? 'var(--st-working)' : 'var(--st-available)'}"><i></i>${r.status}</span></div>`).join('')}</div>
      <p class="muted" style="margin:0;font-size:12px">Sample facility data. Watchfloor does not monitor these devices; rack status here is illustrative.</p>`;
  } else if (z.id === 'wall'){
    const open = incidents.filter(isOpen);
    body = `<div class="stats3"><div><b>${open.length}</b><span>Open</span></div><div><b>${open.filter(i => i.severity === 'critical').length}</b><span>Critical</span></div><div><b>${open.filter(slaBreached).length}</b><span>Past SLA</span></div></div>
      <p class="muted" style="margin:0;font-size:12.5px">Four panels: headline counts, alert sources (sample map), alerts per hour with the latest incidents, and the floor's people and workstation states.</p>
      <div><button class="btn sm" data-ctl-wall>Open the wall display</button></div>`;
  }
  return `<div class="fp-head"><span class="avatar lg" style="background:var(--accent-soft);color:var(--accent)">${ICON.plan}</span><div style="min-width:0"><h2>${esc(z.name)}</h2><div class="muted" style="font-size:12.5px">${area} m²${z.seats ? ` · ${z.seats} seat${z.seats === 1 ? '' : 's'}` : ''}</div></div></div>
    <p style="margin:0">${esc(z.purpose)}</p>${body}
    <div class="actions-row"><button class="btn sm" data-clear-sel>Floor summary</button></div>`;
}
function renderFloorPanel(){
  const p = $('#floorPanel'); if (!p) return;
  if (selZone && zoneById[selZone]){
    p.innerHTML = zonePanel(zoneById[selZone]);
    const w = $('[data-ctl-wall]', p); if (w) w.addEventListener('click', openWall);
    return;
  }
  const d = selDesk && deskById[selDesk];
  if (!d){
    const attention = DESKS.map(x => ({d:x, a:analystAtDesk(x.id), st:deskState(x)})).filter(x => x.st === 'critical' || x.st === 'help');
    const wc = wsCounts();
    p.innerHTML = `<div><h2 style="font-size:17px">The floor right now</h2><p class="muted" style="margin:6px 0 0">Click a desk to see who sits there, or a room to inspect it.</p></div>
      <div><div class="sec-h">Needs attention (${attention.length})</div><div class="list">${attention.map(({d, a, st}) => {
        const worst = openFor(a.id).sort((p, q) => sevSortKey(p) - sevSortKey(q))[0];
        return `<button class="item" data-desk="${d.id}"><span class="avatar sm ring" style="--ring:${STATE[st].color}">${initials(a.name)}</span><span class="grow"><span class="title">${esc(a.name)}</span><span class="sub">${STATE[st].label} · ${worst ? esc(worst.title) : ''}</span></span><span class="mono muted">${d.id}</span></button>`; }).join('') || '<div class="empty">Everyone is on track.</div>'}</div></div>
      <div><div class="sec-h">Workstations</div><div class="legend">${WS_ORDER.map(k => `<span style="--c:${WS[k].color}" data-tip="${esc(WS[k].desc)}"><i></i>${WS[k].label} <b class="mono">${wc[k]}</b></span>`).join('')}</div></div>
      <div><div class="sec-h">Zones</div><div class="list">${ZONES.map(z => `<button class="item" data-zone-pick="${z.id}"><span class="grow"><span class="title">${esc(z.name)}</span><span class="sub">${esc(z.purpose.split('.')[0])}</span></span>${z.id === 'ir' && irRoomUse() ? '<span class="st st-critical">In use</span>' : ''}</button>`).join('')}</div></div>`;
    $$('[data-zone-pick]', p).forEach(b => b.addEventListener('click', () => selectZone(b.dataset.zonePick)));
    return;
  }
  const a = analystAtDesk(d.id), zn = zoneById[d.zone];
  if (!a){
    p.innerHTML = `<div class="fp-head"><span class="avatar lg" style="background:var(--surface-2)">${d.id}</span><div><h2>Desk ${d.id}</h2><div class="muted">${zn ? esc(zn.name) : ''}</div></div></div>
      <div style="display:flex;flex-direction:column;gap:4px">${wsLine(d)}</div>
      <p class="muted" style="margin:0">No analyst is seated here. Change seating under Preferences → Floor plan.</p>
      <div><button class="btn" data-clear-sel>Back to floor summary</button></div>`;
    return;
  }
  const st = analystState(a), open = openFor(a.id).sort((p, q) => sevSortKey(p) - sevSortKey(q));
  const oldest = open.reduce((m, i) => Math.min(m, i.created), Infinity);
  const done = incidents.filter(i => i.assignee === a.id && i.resolvedAt && i.resolvedAt >= startOfDay()).length;
  p.innerHTML = `<div class="fp-head"><span class="avatar lg ring" style="--ring:${STATE[st].color}">${initials(a.name)}</span>
      <div style="min-width:0"><h2>${esc(a.name)}</h2><div class="muted" style="font-size:12.5px">${esc(a.role)} · ${a.tier} · Desk ${d.id}${zn ? ' · ' + esc(zn.name) : ''}</div><div style="margin-top:6px">${statePill(st)}</div></div></div>
    <div style="display:flex;flex-direction:column;gap:4px">${wsLine(d)}</div>
    <div class="dl"><div><span>Shift</span><b>${esc(prefs.shiftName)} · ${shiftWindow('B')}</b></div><div><span>Workload</span><b>${open.length} of ${prefs.capacity}</b></div></div>
    <div class="stats3"><div><b>${open.length}</b><span>Open</span></div><div><b>${open.length ? fmtDur(now() - oldest) : '—'}</b><span>Oldest</span></div><div><b>${done}</b><span>Closed today</span></div></div>
    <div><div class="sec-h">Active incidents</div><div class="list">${open.map(i => `<button class="item" data-inc="${i.id}"><span class="chip prio-${i.priority}">${i.priority}</span><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · ${STATUS[i.status]}${slaBreached(i) ? ' · <span style="color:var(--crit);font-weight:600">past SLA</span>' : ''}${i.help ? ' · <span style="color:var(--st-help);font-weight:600">help requested</span>' : ''}</span></span></button>`).join('') || '<div class="empty" style="padding:14px">No open incidents.</div>'}</div></div>
    <div class="actions-row">
      <button class="btn sm" data-presence="${a.id}" ${presenceAttr(a)}>${a.presence === 'away' ? 'Mark at desk' : 'Mark away'}</button>
      ${can('team.view') ? `<button class="btn sm" data-profile-open="${a.id}">Profile</button>` : ''}
      <button class="btn sm" data-filter-who="${a.id}">All their incidents</button>
      <button class="btn sm" data-clear-sel>Floor summary</button>
    </div>`;
  const pr = $('[data-profile-open]', p); if (pr) pr.addEventListener('click', () => openProfile(a.id));
}
