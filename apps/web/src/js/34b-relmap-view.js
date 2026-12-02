/* =========================================================
   Relationship map view (v2)
   Full-bleed dark canvas: cluster layout, curved directional edges,
   status-styled connections, label placement without overlaps,
   hover / selection / focus / isolate highlighting, collapsible clusters,
   floating toolbar, legend, zoom controls and a collapsible details panel.
   The data and rules come from 34-relations.js; layout from 34a-relmap-layout.js.
   ========================================================= */
const RM_RANGES = {'24h':['24 hours', 24 * HR], '7d':['7 days', 7 * 24 * HR], '14d':['14 days', 14 * 24 * HR], all:['All time', Infinity]};
const RM_COL = {incident:'#ff5c6c', alert:'#8fa2c2', user:'#34d399', host:'#4ea1ff', ip:'#fb923c', domain:'#a78bfa', hash:'#f472b6', other:'#94a3b8'};
const RM_SEV_COL = {critical:'#ff4d5e', high:'#ff8a3d', medium:'#f2c14e', low:'#62c6ee'};
// Line icons drawn inside entities (centred on 0,0)
const RM_ICON = {
  incident:'<path d="M0 -7 L6 -4.5 V0.5 C6 4 3.4 6.4 0 7.2 C-3.4 6.4 -6 4 -6 0.5 V-4.5 Z"/><path d="M0 -3 V1.2 M0 3.6 V3.8"/>',
  alert:'<path d="M0 -3 V0.6 M0 2.6 V2.8"/>',
  user:'<circle cx="0" cy="-2.6" r="2.8"/><path d="M-5.2 6 C-4.6 2.4 -2.6 1 0 1 C2.6 1 4.6 2.4 5.2 6"/>',
  host:'<rect x="-6" y="-5" width="12" height="8" rx="1.4"/><path d="M-3 6 H3 M0 3 V6"/>',
  ip:'<circle cx="0" cy="0" r="6"/><path d="M-6 0 H6 M0 -6 C2.6 -3 2.6 3 0 6 C-2.6 3 -2.6 -3 0 -6"/>',
  domain:'<path d="M-3 3 L3 -3"/><path d="M-1 -4.4 L1 -6.4 C2.8 -8.2 5.8 -8.2 7.4 -6.4 C9.2 -4.8 9.2 -1.8 7.4 0 L5.4 2"/><path d="M1 4.4 L-1 6.4 C-2.8 8.2 -5.8 8.2 -7.4 6.4 C-9.2 4.8 -9.2 1.8 -7.4 0 L-5.4 -2"/>',
  hash:'<path d="M-4.5 -6 H2.5 L5 -3.5 V6 H-4.5 Z"/><path d="M-2 0 H2.6 M-2 2.8 H2.6"/>',
  other:'<circle cx="0" cy="0" r="1.6"/>',
};
const rm = {mode:'incident', inc:null, range:'7d', typesBy:{incident:Object.keys(REL_TYPES), global:Object.keys(REL_TYPES).filter(t => t !== 'host')},
  status:Object.keys(REL_STATUS), rel:'all', sev:'all', list:false, sel:null, selKind:null, pathA:null, pathB:null, path:null, expanded:{}, collapsed:{},
  focus:null, isolate:null, fixed:new Map(), fixed3:new Map(), dim:'3d', view:{x:0, y:0, k:1}, key:null, panel:typeof innerWidth === 'number' && innerWidth > 1280, legend:true, filtersOpen:false, autoFit:true, layoutSig:null, layout:null, q:''};
const rmIncDefault = () => { const o = incidents.filter(isOpen).sort((a, b) => sevSortKey(a) - sevSortKey(b)); return (o[0] || incidents[0] || {}).id || null; };
function rmResetFilters(){ rm.typesBy = {incident:Object.keys(REL_TYPES), global:Object.keys(REL_TYPES).filter(t => t !== 'host')}; rm.status = Object.keys(REL_STATUS); rm.rel = 'all'; rm.sev = 'all'; rm.isolate = null; rm.focus = null; }
// Coming from another page always shows the full picture: filters, focus and isolation are reset
function openRelMap(opts){
  rmResetFilters();
  Object.assign(rm, {sel:null, selKind:null, path:null, pathA:null, pathB:null}, opts || {});
  if (opts && opts.inc){ rm.mode = 'incident'; rm.inc = opts.inc; rm.sel = relKey('incident', opts.inc); rm.selKind = 'node'; }
  if (opts && opts.node){ rm.sel = opts.node; rm.selKind = 'node'; }
  rm.autoFit = true; rm.panel = true;
  go('relmap');
}
const rmActiveFilters = () => (rm.typesBy[rm.mode].length < Object.keys(REL_TYPES).length - (rm.mode === 'global' ? 1 : 0) ? 1 : 0) + (rm.status.length < 3 ? 1 : 0) + (rm.rel !== 'all' ? 1 : 0) + (rm.sev !== 'all' ? 1 : 0) + (rm.range !== '7d' ? 1 : 0);
const rmShort = (s, n = 26) => s.length > n ? s.slice(0, n - 2) + '…' : s;
const rmName = n => n.type === 'incident' ? `${n.key} · ${rmShort(n.label)}` : n.type === 'alert' ? `Rule ${n.rule}: ${rmShort(n.label)}` : rmShort(n.label, 40);
const rmLabelText = n => n.type === 'incident' ? n.key : n.type === 'alert' ? `rule ${n.rule}${n.n > 1 ? ' ×' + n.n : ''}` : rmShort(n.label, 24);
const rmCol = n => n.type === 'incident' ? RM_SEV_COL[n.sev] || RM_COL.incident : RM_COL[n.type];

/* ---------- Graph for the current state */
function rmGraph(){
  const idx = relIndex(), since = now() - RM_RANGES[rm.range][1];
  if (rm.mode === 'incident' && !idx.nodes.has(relKey('incident', rm.inc || ''))) rm.inc = rmIncDefault();
  const key = rm.mode === 'incident' ? 'inc:' + rm.inc : 'global:' + rm.range;
  if (rm.key !== key){ rm.key = key; rm.fixed = new Map(); rm.fixed3 = new Map(); rm.autoFit = true; rm.layoutSig = null; }
  const g = rm.mode === 'incident' ? relIncidentView(idx, rm.inc) : relGlobalView(idx, since);
  (rm.expanded[key] || []).forEach(id => relExpand(g, idx, id));
  if (rm.sel && rm.selKind === 'node' && !g.nodes.has(rm.sel) && idx.nodes.has(rm.sel)){ g.nodes.set(rm.sel, idx.nodes.get(rm.sel)); relAdd(g, idx, (idx.adj.get(rm.sel) || []).filter(id => { const e = idx.edges.get(id); return g.nodes.has(e.a) || g.nodes.has(e.b); })); }
  const shown = relFilter(g, {types:rm.typesBy[rm.mode], status:rm.status, rel:rm.rel, sev:rm.sev, since});
  // isolate: one entity and its direct neighbours only
  if (rm.isolate && shown.nodes.has(rm.isolate)){
    const keep = new Set([rm.isolate]); shown.edges.forEach(e => { if (e.a === rm.isolate) keep.add(e.b); if (e.b === rm.isolate) keep.add(e.a); });
    shown.nodes.forEach((n, id) => { if (!keep.has(id)) shown.nodes.delete(id); });
    shown.edges.forEach((e, id) => { if (!keep.has(e.a) || !keep.has(e.b)) shown.edges.delete(id); });
  } else rm.isolate = null;
  // collapsed clusters keep the incident and anything it shares with another visible cluster
  const coll = new Set((rm.collapsed[key] || []).filter(id => shown.nodes.has(id))), hiddenBy = new Map();
  if (coll.size){
    const own = rmOwners(shown);
    shown.nodes.forEach((n, id) => { if (n.type === 'incident') return; const o = [...own.get(id)]; if (o.length && o.every(x => coll.has(x))){ shown.nodes.delete(id); o.forEach(x => hiddenBy.set(x, (hiddenBy.get(x) || 0) + 1)); } });
    shown.edges.forEach((e, id) => { if (!shown.nodes.has(e.a) || !shown.nodes.has(e.b)) shown.edges.delete(id); });
  }
  shown.hiddenBy = hiddenBy;
  return {idx, full:g, g:shown};
}
function rmEnsureLayout(g){
  const sig = [...g.nodes.keys()].sort().join('|') + '#' + g.edges.size;
  if (rm.layoutSig === sig && rm.layout) return rm.layout;
  rm.layout = rmClusterLayout(g, {root:g.root, fixed:rm.fixed}); rm.layoutSig = sig;
  return rm.layout;
}
// Fits the given entities (and the boundaries of any clusters among them) into the free area below the toolbar and above the legend
function rmFitTo(ids, L, W, H, pad){
  const set = new Set(ids), boxes = ids.map(id => L.pos.get(id)).filter(Boolean).map(p => ({x0:p.x - pad, x1:p.x + pad, y0:p.y - pad, y1:p.y + pad}));
  L.clusters.filter(c => set.has(c.id)).forEach(c => { const tw = (c.r < 80 ? 44 : 60) * 3.6; boxes.push({x0:Math.min(c.cx - c.r, c.cx - tw) - 16, x1:Math.max(c.cx + c.r, c.cx + tw) + 16, y0:c.cy - c.r - 34, y1:c.cy + c.r + 16}); });
  if (!boxes.length) return {x:W / 2, y:H / 2, k:1};
  const top = 84, bottom = 70, x0 = Math.min(...boxes.map(b => b.x0)), x1 = Math.max(...boxes.map(b => b.x1)), y0 = Math.min(...boxes.map(b => b.y0)), y1 = Math.max(...boxes.map(b => b.y1));
  const k = Math.max(.15, Math.min(1.6, W / (x1 - x0), (H - top - bottom) / (y1 - y0)));
  return {k, x:W / 2 - (x0 + x1) / 2 * k, y:top + (H - top - bottom) / 2 - (y0 + y1) / 2 * k};
}
// Smoothly animates the camera; snaps when the person prefers reduced motion
function rmFly(target, ms){
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches, from = {...rm.view}, t0 = performance.now(), dur = reduce ? 0 : (ms || 420);
  cancelAnimationFrame(rm.flyRaf);
  const step = t => { const k = dur ? Math.min(1, (t - t0) / dur) : 1, e = 1 - Math.pow(1 - k, 3);
    rm.view = {x:from.x + (target.x - from.x) * e, y:from.y + (target.y - from.y) * e, k:from.k + (target.k - from.k) * e}; rmApplyView();
    if (k < 1) rm.flyRaf = requestAnimationFrame(step); else rmPlanLabels(); };
  rm.flyRaf = requestAnimationFrame(step);
}

/* ---------- Highlight sets */
function rmNeighbourhood(g, id){
  const n1 = new Set([id]), e1 = new Set(), n2 = new Set(), e2 = new Set();
  g.edges.forEach(e => { if (e.a === id || e.b === id){ e1.add(e.id); n1.add(e.a); n1.add(e.b); } });
  g.edges.forEach(e => { if (e1.has(e.id)) return; if (n1.has(e.a) || n1.has(e.b)){ e2.add(e.id); n2.add(e.a); n2.add(e.b); } });
  n1.forEach(x => n2.delete(x));
  return {n1, e1, n2, e2};
}

/* ---------- Drawing */
const rmHexPath = (r, flat) => { const pts = []; for (let k = 0; k < 6; k++){ const a = Math.PI / 3 * k + (flat ? 0 : Math.PI / 6); pts.push(`${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`); } return 'M' + pts.join(' L') + ' Z'; };
const rmLabelW = n => Math.max(34, rmLabelText(n).length * 6.3 + 16);
function rmNodeSvg(n, p, cls){
  const r = RM_R[n.type], open = n.type === 'incident' && n.status !== 'resolved' && n.status !== 'false_positive';
  const shape = n.type === 'incident' ? `<path class="rm-body" d="${rmHexPath(r)}"/>`
    : n.type === 'alert' ? `<path class="rm-body" d="M0,${-r - 2} L${r + 1},${r - 1} L${-r - 1},${r - 1} Z"/>`
    : n.type === 'host' ? `<rect class="rm-body" x="${-r}" y="${-r}" width="${r * 2}" height="${r * 2}" rx="5"/>`
    : n.type === 'ip' ? `<path class="rm-body" d="${rmHexPath(r, true)}"/>`
    : n.type === 'domain' ? `<path class="rm-body" d="M0,${-r - 2} L${r + 2},0 L0,${r + 2} L${-r - 2},0 Z"/>`
    : n.type === 'hash' ? `<rect class="rm-body" x="${-r + 1}" y="${-r}" width="${r * 2 - 2}" height="${r * 2}" rx="3"/>`
    : `<circle class="rm-body" r="${r}"/>`;
  const icon = n.type === 'alert' ? '' : `<g class="rm-icon" transform="scale(${n.type === 'incident' ? 1.35 : 1})">${RM_ICON[n.type]}</g>`;
  const w = rmLabelW(n);
  return `<g class="rm-node t-${n.type} ${cls}" data-node="${esc(n.id)}" transform="translate(${p.x.toFixed(1)},${p.y.toFixed(1)})" style="--c:${rmCol(n)}" tabindex="0" role="button" aria-label="${esc(`${REL_TYPES[n.type]}: ${n.type === 'incident' ? n.key + ' ' : ''}${n.label}`)}">
    ${open && (n.sev === 'critical' || n.sev === 'high') ? `<circle class="rm-pulse" r="${r + 6}"/>` : ''}<circle class="rm-halo" r="${r + 9}"/>${shape}${icon}${n.type === 'incident' ? `<circle class="rm-ring" r="${r + 4}"/>` : ''}
    <g class="rm-lbl" transform="translate(0,${r + 15})"><rect x="${-w / 2}" y="-9" width="${w}" height="18" rx="9"/><text dy="4">${esc(rmLabelText(n))}</text></g><title>${esc(`${REL_TYPES[n.type]}\n${n.type === 'incident' ? n.key + ' · ' : ''}${n.label}`)}</title></g>`;
}
const RM_DIRECTED = {contains:1, raisedOn:1, source:1, affects:1, involves:1, indicator:1, primaryUser:1, seenOn:1, connected:1, related:0};
function rmSvg(g, L){
  const hl = rm.sel && rm.selKind === 'node' && g.nodes.has(rm.sel) ? rmNeighbourhood(g, rm.sel) : rm.focus && g.nodes.has(rm.focus) ? rmNeighbourhood(g, rm.focus) : null;
  const pathE = new Set(rm.path ? rm.path.edges : []), pathN = new Set(rm.path ? rm.path.nodes : []);
  const dimming = !!(hl || rm.path || (rm.sel && rm.selKind === 'edge'));
  const selEdge = rm.sel && rm.selKind === 'edge' ? g.edges.get(rm.sel) : null;
  const hulls = L.clusters.filter(c => g.nodes.has(c.id)).map(c => { const n = g.nodes.get(c.id), hid = g.hiddenBy.get(c.id) || 0;
    const lit = hl ? hl.n1.has(c.id) || hl.n2.has(c.id) : rm.path ? pathN.has(c.id) : true;
    return `<g class="rm-cluster ${lit ? '' : 'dim'}" style="--c:${rmCol(n)}"><circle cx="${c.cx.toFixed(1)}" cy="${c.cy.toFixed(1)}" r="${c.r.toFixed(1)}"/>
      <text class="rm-ctitle" x="${c.cx.toFixed(1)}" y="${(c.cy - c.r - 12).toFixed(1)}" data-cluster="${esc(c.id)}">${esc(n.key)}<tspan class="rm-csub"> · ${esc(rmShort(n.label, c.r < 80 ? 20 : 34))}${hid ? ` · ${hid} hidden` : c.members.length ? ` · ${c.members.length} linked` : ''}</tspan></text></g>`; }).join('');
  const es = [...g.edges.values()].map(e => {
    const a = L.pos.get(e.a), b = L.pos.get(e.b); if (!a || !b) return '';
    const dir = RM_DIRECTED[e.rel], c = rmCurve(a, b, RM_R[g.nodes.get(e.a).type], RM_R[g.nodes.get(e.b).type], e.id, dir);
    const on = pathE.has(e.id) || rm.sel === e.id, lvl = hl ? (hl.e1.has(e.id) ? 'h1' : hl.e2.has(e.id) ? 'h2' : 'dim') : dimming ? (on ? 'h1' : 'dim') : '';
    const lw = REL_KIND[e.rel].length * 5.6 + 16;
    return `<g class="rm-edge st-${e.status} ${lvl} ${on ? 'on' : ''}" data-edge="${esc(e.id)}" data-a="${esc(e.a)}" data-b="${esc(e.b)}">
      <path class="hit" d="${c.d}"/><path class="ln" d="${c.d}"${dir ? ` marker-end="url(#rmArr-${e.status})"` : ''}/>
      <g class="rm-elbl" transform="translate(${c.mx.toFixed(1)},${c.my.toFixed(1)})"><rect x="${-lw / 2}" y="-8.5" width="${lw}" height="17" rx="8.5"/><text dy="3.6">${esc(REL_KIND[e.rel])}${e.status !== 'confirmed' ? ' · ' + REL_STATUS[e.status].toLowerCase() : ''}</text></g>
      <title>${esc(`${REL_KIND[e.rel]} · ${REL_STATUS[e.status]}\n${e.reason}`)}</title></g>`;
  }).join('');
  const ns = [...g.nodes.values()].map(n => { const p = L.pos.get(n.id); if (!p) return '';
    const lvl = hl ? (hl.n1.has(n.id) ? 'h1' : hl.n2.has(n.id) ? 'h2' : 'dim') : rm.path ? (pathN.has(n.id) ? 'h1' : 'dim') : selEdge ? (n.id === selEdge.a || n.id === selEdge.b ? 'h1' : 'dim') : '';
    return rmNodeSvg(n, p, [lvl, rm.sel === n.id ? 'sel' : '', n.id === g.root ? 'root' : '', n.id === rm.pathA ? 'endpoint' : '', rm.focus === n.id ? 'focus' : ''].join(' ')); }).join('');
  const v = rm.view;
  return `<svg class="rm-svg ${dimming ? 'dimming' : ''}" role="img" aria-label="Relationship map: ${g.nodes.size} entities, ${g.edges.size} relationships">
    <defs>
      <radialGradient id="rmBg" cx="50%" cy="42%" r="78%"><stop offset="0" stop-color="#0f1c33"/><stop offset=".55" stop-color="#091223"/><stop offset="1" stop-color="#04070e"/></radialGradient>
      <pattern id="rmDots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#1b2a46"/></pattern>
      ${Object.keys(REL_STATUS).map(s => `<marker id="rmArr-${s}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 Z" class="rm-arrow st-${s}"/></marker>`).join('')}
    </defs>
    <rect class="rm-bg" width="100%" height="100%" fill="url(#rmBg)"/>
    <g class="rm-world" transform="translate(${v.x.toFixed(1)},${v.y.toFixed(1)}) scale(${v.k.toFixed(4)})">
      <rect x="-8000" y="-8000" width="16000" height="16000" fill="url(#rmDots)"/>
      <g class="rm-hulls">${hulls}</g><g class="rm-edges">${es}</g><g class="rm-nodes">${ns}</g>
    </g></svg>`;
}

/* ---------- Details panel */
const rmStatusChip = s => `<span class="rm-st st-${s}">${REL_STATUS[s]}</span>`;
const rmIconSvg = type => `<svg viewBox="-12 -12 24 24" aria-hidden="true">${RM_ICON[type]}</svg>`;
function rmIncidentsNear(idx, id){
  const out = new Map(), add = (x, via) => { const n = idx.nodes.get(x); if (n && n.type === 'incident' && x !== id && !out.has(x)) out.set(x, via); };
  (idx.adj.get(id) || []).forEach(eid => { const e = idx.edges.get(eid), o = e.a === id ? e.b : e.a; add(o, 'direct');
    const on = idx.nodes.get(o); if (on && on.type !== 'incident') (idx.adj.get(o) || []).forEach(eid2 => { const e2 = idx.edges.get(eid2); add(e2.a === o ? e2.b : e2.a, on.label); }); });
  return [...out.entries()].map(([x, via]) => ({n:idx.nodes.get(x), via})).sort((a, b) => rmSevRank(a.n.sev) - rmSevRank(b.n.sev));
}
function rmNodePanel(n, g, idx){
  const conn = [...g.edges.values()].filter(e => e.a === n.id || e.b === n.id), more = (idx.adj.get(n.id) || []).filter(id => !g.edges.has(id)).length;
  let facts = [], acts = '', chips = '';
  if (n.type === 'incident'){ const i = incidents.find(x => x.id === n.key);
    if (i){ facts = [['Owner', i.assignee ? analystById[i.assignee].name : 'Unassigned'], ['Opened', whenTxt(i.created)], ['Host', i.host], ['Tactic', i.tactic], ['Alerts', String(i.alertCount)], ['Indicators', String(i.iocs.length)]];
      chips = `<span class="rm-tag" style="--c:${RM_SEV_COL[i.severity]}">${SEV_LABEL[i.severity]} · ${i.priority}</span><span class="rm-tag">${STATUS[i.status]}</span>`;
      acts = `<button class="rm-act primary" data-rm-case="${esc(i.id)}">${ICON.arrow}Open investigation</button>`; } }
  else if (n.type === 'alert'){ facts = [['Rule', `${n.rule} · level ${n.level}`], ['Seen', whenTxt(n.t)], ['Count', String(n.n || 1)], ['Agent', n.agent], ['Source', n.ip]]; chips = `<span class="rm-tag">Level ${n.level}</span>`; acts = `<button class="rm-act" ${J('alerts', {q:'#' + n.key})}>${ICON.arrow}Alert stream</button>`; }
  else if (n.type === 'host'){ const ag = AGENTS.find(a => a.name === n.key); facts = [['Asset', ASSET_LABEL(n.key)], ['Criticality', ASSET_TIER(n.key)], ...(ag && can('agents.view') ? [['Agent', AGENT_STATE[agentState(ag)].label]] : []), ...(HOST_USER[n.key] ? [['Primary user', PEOPLE[HOST_USER[n.key]].name]] : [])]; acts = `<button class="rm-act" data-rm-hunt="${esc('host:' + n.key)}">${ICON.arrow}Search logs</button>`; }
  else if (n.type === 'user'){ const p = PEOPLE[n.key]; facts = p ? [['Name', p.name], ['Department', p.dept], ['Role', p.role], ['Account', p.service ? 'Service account' : 'Person']] : [['Account', n.key]]; acts = `<button class="rm-act" data-rm-hunt="${esc('user:' + n.key)}">${ICON.arrow}Search sign-ins</button>`; }
  else { const x = buildIndicators().find(y => y.value.toLowerCase() === n.key.toLowerCase());
    facts = x ? [['Confidence', `${x.confidence} / 100`], ['Source', INTEL_SOURCES[x.source] || x.source], ['First seen', whenTxt(x.firstSeen)], ['Last seen', whenTxt(x.lastSeen)], ['Sightings', String(x.sightings.length)]] : [['Intelligence', n.internal ? 'Private address · no feed record' : 'No record in the sample feed']];
    if (x) chips = `<span class="rm-tag" style="--c:${x.verdict === 'Malicious' ? '#ff4d5e' : x.verdict === 'Suspicious' ? '#ff8a3d' : '#34d399'}">${esc(x.verdict)}</span>`;
    acts = `${x ? `<button class="rm-act" data-rm-intel="${esc(x.key)}">${ICON.arrow}Threat intel</button>` : ''}<button class="rm-act" data-rm-hunt="${esc('"' + n.key + '"')}">${ICON.arrow}Search logs</button>`; }
  const near = rmIncidentsNear(idx, n.id), isInc = n.type === 'incident', collapsed = (rm.collapsed[rm.key] || []).includes(n.id);
  const byRel = {}; conn.forEach(e => { (byRel[e.rel] = byRel[e.rel] || []).push(e); });
  return `<header class="rm-ph" style="--c:${rmCol(n)}"><span class="rm-badge">${rmIconSvg(n.type)}</span><div class="grow"><div class="rm-kicker">${REL_TYPES[n.type]}${isInc ? ' · ' + esc(n.key) : ''}</div><h3 class="rm-title">${esc(n.label)}</h3>${chips ? `<div class="rm-tags">${chips}</div>` : ''}</div></header>
    <div class="rm-actions">${acts}
      <button class="rm-act" data-rm-focusnode="${esc(n.id)}" aria-pressed="${rm.focus === n.id}">${ICON.eye}${rm.focus === n.id ? 'Leave focus' : 'Focus'}</button>
      <button class="rm-act" data-rm-isolate="${esc(n.id)}" aria-pressed="${rm.isolate === n.id}">${ICON.orbit}${rm.isolate === n.id ? 'Show all' : 'Isolate'}</button>
      ${isInc ? `<button class="rm-act" data-rm-collapse="${esc(n.id)}">${collapsed ? ICON.plus + 'Expand cluster' : ICON.minus + 'Collapse cluster'}</button>` : ''}
      <button class="rm-act" data-rm-expand="${esc(n.id)}" ${more || ['host', 'ip', 'domain', 'hash'].includes(n.type) ? '' : 'disabled'}>${ICON.plus}More connections${more ? ` · ${more}` : ''}</button>
      <button class="rm-act" data-rm-patha="${esc(n.id)}">${ICON.arrow}Path from here</button>${rm.pathA && rm.pathA !== n.id ? `<button class="rm-act" data-rm-pathb="${esc(n.id)}">${ICON.arrow}Path to here</button>` : ''}
      ${isInc && (rm.mode !== 'incident' || rm.inc !== n.key) ? `<button class="rm-act" data-rm-centre="${esc(n.key)}">${ICON.top}Incident view</button>` : ''}
    </div>
    ${facts.length ? `<dl class="rm-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(String(v ?? '—'))}</dd></div>`).join('')}</dl>` : ''}
    ${near.length ? `<section><h4>Associated incidents <span>${near.length}</span></h4><div class="rm-rows">${near.slice(0, 8).map(x => `<button class="rm-row" data-rm-node="${esc(x.n.id)}"><i class="rm-dot" style="--c:${RM_SEV_COL[x.n.sev]}"></i><span class="grow"><b>${esc(x.n.key)}</b> ${esc(rmShort(x.n.label, 32))}<em>${x.via === 'direct' ? 'Directly connected' : 'Via ' + esc(rmShort(x.via, 30))}</em></span></button>`).join('')}</div></section>` : ''}
    <section><h4>Relationships <span>${conn.length}${more ? ` · ${more} more not shown` : ''}</span></h4>${Object.entries(byRel).map(([rel, l]) => `<div class="rm-relgrp"><div class="rm-relh">${esc(REL_KIND[rel])} · ${l.length}</div>${l.sort((a, b) => a.t - b.t).slice(0, 8).map(e => { const o = g.nodes.get(e.a === n.id ? e.b : e.a); return `<button class="rm-row" data-rm-edge="${esc(e.id)}"><i class="rm-dot st-${e.status}"></i><span class="grow">${esc(rmName(o))}<em>${REL_STATUS[e.status]} · ${whenTxt(e.t)}</em></span></button>`; }).join('')}${l.length > 8 ? `<div class="rm-more">${l.length - 8} more</div>` : ''}</div>`).join('') || '<p class="rm-muted">No connections with the current filters.</p>'}</section>`;
}
function rmEdgePanel(e, g){
  const A = g.nodes.get(e.a), B = g.nodes.get(e.b), cU = can('incidents.update'), review = e.rel === 'related' && A.type === 'incident' && B.type === 'incident';
  const expl = {confirmed:'Recorded on an incident or alert, or confirmed by an analyst.', inferred:'Derived from reference data or logs; not recorded on an incident.', suspected:'Suggested by Watchfloor and not confirmed. Review before acting on it.'}[e.status];
  const end = n => `<button class="rm-row" data-rm-node="${esc(n.id)}"><i class="rm-dot" style="--c:${rmCol(n)}"></i><span class="grow">${esc(rmName(n))}<em>${REL_TYPES[n.type]}</em></span></button>`;
  return `<header class="rm-ph" style="--c:#7aa2ff"><span class="rm-badge"><svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="M-7 4 C-3 -6 3 6 7 -4"/></svg></span><div class="grow"><div class="rm-kicker">Relationship</div><h3 class="rm-title">${esc(REL_KIND[e.rel])}</h3><div class="rm-tags">${rmStatusChip(e.status)}<span class="rm-tag">${whenTxt(e.t)}</span></div></div></header>
    <div class="rm-ends">${end(A)}<div class="rm-arrowtxt">${RM_DIRECTED[e.rel] ? '↓' : '↕'} ${esc(REL_KIND[e.rel])}</div>${end(B)}</div>
    <p class="rm-statusline">${expl}</p>
    <section><h4>Why they are connected</h4><p class="rm-reason">${esc(e.reason)}</p></section>
    <section><h4>Evidence <span>${e.evidence.length}</span></h4><ol class="rm-ev">${e.evidence.slice().sort((x, y) => x.t - y.t).slice(0, 30).map(v => `<li><time>${whenTxt(v.t)}</time><span>${esc(v.text)}${v.inc && incidents.some(i => i.id === v.inc) ? ` <button class="link-btn mono" data-inc="${esc(v.inc)}">${esc(v.inc)}</button>` : ''}${v.alert ? ` <button class="link-btn" ${J('alerts', {q:'#' + v.alert})}>alert</button>` : ''}</span></li>`).join('')}</ol></section>
    ${review && e.status === 'suspected' ? (cU ? `<section><h4>Your review</h4><form class="rm-review" id="rmReview"><textarea class="input" id="rmWhy" maxlength="300" placeholder="Why they are, or are not, the same activity"></textarea>
      <div class="rm-actions"><button class="rm-act primary" type="submit" data-rm-confirm="${esc(A.key)}|${esc(B.key)}">${ICON.check}Confirm related</button><button class="rm-act" type="button" data-rm-dismiss="${esc(A.key)}|${esc(B.key)}">${ICON.x}Not related</button></div></form></section>` : '<p class="rm-muted">Your role can\'t review incident links.</p>') : ''}
    ${review && e.status === 'confirmed' && e.review && cU ? `<div class="rm-actions"><button class="rm-act" data-rm-dismiss="${esc(A.key)}|${esc(B.key)}">${ICON.x}Remove link</button></div>` : ''}`;
}
function rmPathPanel(g){
  const steps = rm.path.nodes.map(id => g.nodes.get(id)), pa = steps[0], pb = steps[steps.length - 1], both = pa.type === 'incident' && pb.type === 'incident' && pa !== pb;
  return `<header class="rm-ph" style="--c:#7aa2ff"><span class="rm-badge"><svg viewBox="-12 -12 24 24" aria-hidden="true"><circle cx="-6" cy="6" r="2"/><circle cx="6" cy="-6" r="2"/><path d="M-4.5 4.5 L4.5 -4.5"/></svg></span><div class="grow"><div class="rm-kicker">Path · ${rm.path.edges.length} step${rm.path.edges.length === 1 ? '' : 's'}</div><h3 class="rm-title">${esc(rmShort(rmName(pa), 30))} → ${esc(rmShort(rmName(pb), 30))}</h3></div></header>
    <ol class="rm-path">${steps.map((n, k) => `<li><button class="rm-row" data-rm-node="${esc(n.id)}"><i class="rm-dot" style="--c:${rmCol(n)}"></i><span class="grow">${esc(rmName(n))}<em>${REL_TYPES[n.type]}</em></span></button>${k < rm.path.edges.length ? (e => `<button class="rm-step" data-rm-edge="${esc(e.id)}">${esc(REL_KIND[e.rel])} ${rmStatusChip(e.status)}</button>`)(g.edges.get(rm.path.edges[k])) : ''}</li>`).join('')}</ol>
    <p class="rm-muted">A path shows how two things are connected in the data. It is not proof that they are part of the same attack.</p>
    ${both && can('incidents.update') && !(incidents.find(i => i.id === pa.key).links || []).some(l => l.inc === pb.key && l.status === 'confirmed') ? `<section><h4>Link these incidents</h4><form class="rm-review" id="rmLink"><textarea class="input" id="rmLinkWhy" maxlength="300" placeholder="Why they are the same activity"></textarea><div class="rm-actions"><button class="rm-act primary" type="submit" data-rm-confirm="${esc(pa.key)}|${esc(pb.key)}">${ICON.check}Confirm related</button></div></form></section>` : ''}
    <div class="rm-actions"><button class="rm-act" data-rm-clearpath>${ICON.x}Clear path</button></div>`;
}
function rmOverviewPanel(g){
  const c = {}; g.edges.forEach(e => { c[e.status] = (c[e.status] || 0) + 1; });
  const incs = [...g.nodes.values()].filter(n => n.type === 'incident');
  return `<header class="rm-ph" style="--c:#7aa2ff"><span class="rm-badge"><svg viewBox="-12 -12 24 24" aria-hidden="true"><circle cx="-5" cy="-5" r="2.2"/><circle cx="6" cy="-3" r="2.2"/><circle cx="0" cy="6" r="2.2"/><path d="M-3 -4.6 L4 -3.4 M-4 -3 L-1 4 M5 -1 L1.5 4.4"/></svg></span><div class="grow"><div class="rm-kicker">${rm.mode === 'incident' ? 'Incident view' : 'Global view'}</div><h3 class="rm-title">${g.nodes.size} entities · ${g.edges.size} relationships</h3></div></header>
    <div class="rm-statgrid">${Object.keys(REL_STATUS).map(s => `<div><b>${c[s] || 0}</b>${rmStatusChip(s)}</div>`).join('')}</div>
    ${incs.length ? `<section><h4>Incidents on the map <span>${incs.length}</span></h4><div class="rm-rows">${incs.sort((a, b) => rmSevRank(a.sev) - rmSevRank(b.sev)).slice(0, 10).map(x => `<button class="rm-row" data-rm-node="${esc(x.id)}"><i class="rm-dot" style="--c:${RM_SEV_COL[x.sev]}"></i><span class="grow"><b>${esc(x.key)}</b> ${esc(rmShort(x.label, 32))}<em>${STATUS[x.status] || ''}</em></span></button>`).join('')}</div></section>` : ''}
    <section><h4>Using the map</h4><ul class="rm-help"><li>Hover an entity to light up its connections; click it or a line for details.</li><li><b>Focus</b> zooms to an entity and its neighbours; <b>Isolate</b> hides everything else.</li><li>Collapse a cluster to hide an incident's own entities; shared ones stay.</li><li>Drag entities to tidy; scroll, pinch or use the buttons to zoom. Esc clears the selection.</li></ul></section>
    ${rm.mode === 'global' && !rm.typesBy.global.includes('host') ? '<p class="rm-muted">Hosts are hidden in the global view at first because most servers appear in several incidents. Turn them on in Filters.</p>' : ''}
    ${(g.capped || []).length ? `<p class="rm-muted">Limited: ${g.capped.map(esc).join('; ')}</p>` : ''}`;
}
function rmPanel(g, idx){
  if (rm.path) return rmPathPanel(g);
  if (rm.sel && rm.selKind === 'edge' && g.edges.has(rm.sel)) return rmEdgePanel(g.edges.get(rm.sel), g);
  if (rm.sel && rm.selKind === 'node' && g.nodes.has(rm.sel)) return rmNodePanel(g.nodes.get(rm.sel), g, idx);
  return rmOverviewPanel(g);
}
function rmList(g){
  return `<div class="rm-listwrap"><table class="tbl"><thead><tr><th>From</th><th>Relationship</th><th>To</th><th>Status</th><th>Since</th></tr></thead><tbody>${[...g.edges.values()].sort((a, b) => a.t - b.t).map(e => { const A = g.nodes.get(e.a), B = g.nodes.get(e.b);
    return `<tr><td><button class="link-btn" data-rm-node="${esc(A.id)}">${esc(rmName(A))}</button></td><td><button class="link-btn" data-rm-edge="${esc(e.id)}">${esc(REL_KIND[e.rel])}</button></td><td><button class="link-btn" data-rm-node="${esc(B.id)}">${esc(rmName(B))}</button></td><td>${rmStatusChip(e.status)}</td><td class="mono" style="white-space:nowrap">${whenTxt(e.t)}</td></tr>`; }).join('') || '<tr><td colspan="5"><div class="empty">No relationships with these filters.</div></td></tr>'}</tbody></table></div>`;
}
function rmFiltersPop(g){
  const relOpts = [...new Set([...g.edges.values()].map(e => e.rel))];
  return `<div class="rm-pop" id="rmFilters" role="dialog" aria-label="Filters">
    <div class="rm-pop-sec"><h5>Time range</h5><div class="rm-segs">${Object.entries(RM_RANGES).map(([k, [l]]) => `<button data-rm-range="${k}" aria-pressed="${rm.range === k}">${l}</button>`).join('')}</div></div>
    <div class="rm-pop-sec"><h5>Entities</h5><div class="rm-chips">${Object.entries(REL_TYPES).map(([k, l]) => `<button class="rm-chip" data-rm-type="${k}" aria-pressed="${rm.typesBy[rm.mode].includes(k)}" style="--c:${RM_COL[k]}">${rmIconSvg(k)}${l}</button>`).join('')}</div></div>
    <div class="rm-pop-sec"><h5>Relationship status</h5><div class="rm-chips">${Object.entries(REL_STATUS).map(([k, l]) => `<button class="rm-chip" data-rm-status="${k}" aria-pressed="${rm.status.includes(k)}"><i class="rm-line st-${k}"></i>${l}</button>`).join('')}</div></div>
    <div class="rm-pop-sec rm-pop-row"><label><h5>Relationship type</h5><select class="select" id="rmRel"><option value="all">All</option>${Object.entries(REL_KIND).filter(([k]) => relOpts.includes(k) || rm.rel === k).map(([k, l]) => `<option value="${k}" ${rm.rel === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label><h5>Incident severity</h5><select class="select" id="rmSev"><option value="all">All</option>${Object.entries(SEV_LABEL).map(([k, l]) => `<option value="${k}" ${rm.sev === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="rm-pop-foot"><button class="link-btn" id="rmReset" ${rmActiveFilters() ? '' : 'disabled'}>Reset filters</button><button class="btn sm" id="rmFiltersDone">Done</button></div>
  </div>`;
}

/* ---------- Page */
function renderRelMap(){
  const {idx, g} = rmGraph();
  // 3D unless the analyst chose 2D, or this browser cannot draw it (then the 2D map, said once)
  const use3 = rm.dim === '3d' && rm3Available();
  if (rm.dim === '3d' && !use3 && !rm.said3){ rm.said3 = true; toast('Showing the 2D map', '3D needs WebGL and the 3D library, which are not available here.', 'var(--med)'); }
  const L = use3 ? null : rmEnsureLayout(g);
  const v = $('#view-relmap'), incOpts = incidents.slice().sort((a, b) => b.created - a.created), nf = rmActiveFilters();
  const c = {}; g.edges.forEach(e => { c[e.status] = (c[e.status] || 0) + 1; });
  const nm = id => { const n = g.nodes.get(id); return n ? rmShort(rmName(n), 28) : 'entity'; };
  v.innerHTML = `<div class="rmx ${rm.panel ? 'panel-open' : ''} ${isDark() ? '' : 'light'} ${use3 && !rm.list ? 'is-3d' : ''}">
    <div class="rm-canvas" id="rmCanvas">${rm.list ? rmList(g) : g.nodes.size ? (use3 ? '<div class="rm-3d-slot" id="rm3dSlot"></div>' : rmSvg(g, L)) : '<div class="rm-empty"><b>Nothing to show with these filters</b><span>Widen the time range or turn entity types back on.</span><button class="btn sm" id="rmEmptyReset">Reset filters</button></div>'}</div>
    <div class="rm-top"><div class="rm-toolbar">
      <div class="rm-segs" role="group" aria-label="Layout"><button data-rm-dim="3d" aria-pressed="${use3}" title="3D investigation space">3D</button><button data-rm-dim="2d" aria-pressed="${!use3}" title="Flat map">2D</button></div>
      <div class="rm-segs" role="group" aria-label="View"><button data-rm-mode="incident" aria-pressed="${rm.mode === 'incident'}">Incident</button><button data-rm-mode="global" aria-pressed="${rm.mode === 'global'}">Global</button></div>
      ${rm.mode === 'incident' ? `<select class="select rm-incsel" id="rmInc" aria-label="Incident">${incOpts.map(i => `<option value="${esc(i.id)}" ${i.id === rm.inc ? 'selected' : ''}>${esc(i.id)} · ${esc(rmShort(i.title, 30))}${isOpen(i) ? '' : ' (closed)'}</option>`).join('')}</select>` : ''}
      <div class="rm-search"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="rmQ" placeholder="Search entities" autocomplete="off" value="${esc(rm.q)}" aria-label="Search entities"><div class="rm-results" id="rmResults" hidden></div></div>
      <button class="rm-tb ${nf ? 'on' : ''}" id="rmFilterBtn" aria-expanded="${rm.filtersOpen}">${ICON.sliders}<span>Filters${nf ? ` · ${nf}` : ''}</span></button>
      <button class="rm-tb" data-rm-relayout title="Reset layout" aria-label="Reset layout">${ICON.reset}</button>
      <button class="rm-tb" data-rm-list aria-pressed="${rm.list}" title="${rm.list ? 'Show the graph' : 'Show as a table'}" aria-label="Table view">${ICON.plan}</button>
      <button class="rm-tb" data-rm-panel aria-pressed="${rm.panel}" title="${rm.panel ? 'Hide details' : 'Show details'}" aria-label="Details panel">${ICON.tag}</button>
      ${rm.filtersOpen ? rmFiltersPop(g) : ''}
    </div>
    <div class="rm-hud">${rm.isolate ? `<button class="rm-pill on" data-rm-isolate="${esc(rm.isolate)}">Isolated · ${esc(nm(rm.isolate))} ✕</button>` : ''}${rm.focus ? `<button class="rm-pill on" data-rm-focusnode="${esc(rm.focus)}">Focus · ${esc(nm(rm.focus))} ✕</button>` : ''}
      <span class="rm-pill">${g.nodes.size} entities · ${g.edges.size} links${c.suspected ? ` · <b class="amber">${c.suspected} to review</b>` : ''}</span><span class="rm-pill sample" title="Every entity and relationship comes from Watchfloor's simulated sample data">Sample data</span></div></div>
    ${rm.legend ? `<div class="rm-legend"><div class="rm-lg-types">${Object.entries(REL_TYPES).map(([k, l]) => `<span style="--c:${RM_COL[k]}">${rmIconSvg(k)}${l}</span>`).join('')}</div>
      <div class="rm-lg-st">${Object.entries(REL_STATUS).map(([k, l]) => `<span><i class="rm-line st-${k}"></i>${l}</span>`).join('')}<button class="link-btn" data-rm-legend>Hide</button></div></div>` : `<button class="rm-pill rm-legend-btn" data-rm-legend>Legend</button>`}
    <div class="rm-zoom"><button data-rm-zoom="1.3" aria-label="Zoom in" title="Zoom in">${ICON.plus}</button><button data-rm-zoom="0.77" aria-label="Zoom out" title="Zoom out">${ICON.minus}</button><button data-rm-fit aria-label="Fit to screen" title="Fit to screen">${ICON.top}</button></div>
    <aside class="rm-side" aria-label="Details">${rm.panel ? `<button class="rm-side-x" data-rm-panel aria-label="Hide details">${ICON.x}</button><div class="rm-side-b">${rmPanel(g, idx)}</div>` : ''}</aside>
  </div>`;
  const canvas = $('#rmCanvas', v);
  if (!rm.list && g.nodes.size && use3){
    // the panel overlaps the canvas on wide layouts; the 3D picture is centred in the free part
    if (!rm3Mount($('#rm3dSlot', v), g, idx, rmPanelW())){ rm.dim = '2d'; renderRelMap(); return; }
  } else if (!rm.list && g.nodes.size){
    if (rm.autoFit){ const r = canvas.getBoundingClientRect(); if (r.width){ rm.view = rmFitTo([...g.nodes.keys()], L, r.width - rmPanelW(), r.height, 70); rm.autoFit = false; rmApplyView(); } }
    rmPlanLabels();
  }
  rmBind(v, g, idx, L, use3);
}
// Width the details panel takes from the canvas (none when it is a bottom sheet on narrow layouts)
const rmPanelW = () => { const x = $('#view-relmap .rmx'); if (!rm.panel || !x) return 0; return x.clientWidth > 980 ? 380 : x.clientWidth > 700 ? 340 : 0; };
function rmApplyView(){ const w = $('#view-relmap .rm-world'); if (w) w.setAttribute('transform', `translate(${rm.view.x.toFixed(1)},${rm.view.y.toFixed(1)}) scale(${rm.view.k.toFixed(4)})`); const s = $('#view-relmap .rm-svg'); if (s) s.classList.toggle('far', rm.view.k < .55); }
// Labels: priority to the selection, incidents and highlighted entities; anything that would overlap is skipped
function rmPlanLabels(){
  const svg = $('#view-relmap .rm-svg'); if (!svg || !rm.layout) return;
  const items = [];
  $$('.rm-node', svg).forEach(el => {
    const id = el.dataset.node, p = rm.layout.pos.get(id); if (!p) return;
    const type = [...el.classList].find(c => c.startsWith('t-')).slice(2), cl = el.classList;
    let pri = cl.contains('sel') || cl.contains('focus') ? 200 : cl.contains('h1') ? 120 : type === 'incident' ? 90 : cl.contains('dim') ? 5 : type === 'alert' ? 25 : 40;
    if (rm.view.k < .5 && pri < 90) pri = -1;
    items.push({id, pri, x:p.x, y:p.y + RM_R[type] + 15, w:+el.querySelector('.rm-lbl rect').getAttribute('width') + 8, h:20});
  });
  const show = rmLabelPlan(items.filter(i => i.pri >= 0));
  $$('.rm-node', svg).forEach(el => el.classList.toggle('nolbl', !show.has(el.dataset.node)));
}
// After selecting on the canvas, glide the entity into view only if the details panel now covers it
function rmKeepVisible(id){
  const p = rm.layout && rm.layout.pos.get(id), box = $('#rmCanvas'); if (!p || !box) return;
  // on narrow layouts the panel is a bottom sheet over the lower 58%
  const sheet = rm.panel && box.clientWidth <= 700, W = box.clientWidth - rmPanelW(), H = sheet ? box.clientHeight * .42 : box.clientHeight, sx = p.x * rm.view.k + rm.view.x, sy = p.y * rm.view.k + rm.view.y;
  if (sx > 40 && sx < W - 40 && sy > 90 && sy < H - 30) return;
  rmFly({k:rm.view.k, x:rm.view.x + (W / 2 - sx), y:rm.view.y + ((sheet ? 90 + (H - 90) / 2 : H / 2) - sy)}, 380);
}
function rmZoom(f, cx, cy){ const v = rm.view, k = Math.max(.15, Math.min(4, v.k * f)); v.x = cx - (cx - v.x) * k / v.k; v.y = cy - (cy - v.y) * k / v.k; v.k = k; rmApplyView(); clearTimeout(rm.lblT); rm.lblT = setTimeout(rmPlanLabels, 120); }
function rmBind(v, g, idx, L, use3){
  const rerender = () => renderRelMap();
  const on = (sel, ev, fn) => { const el = $(sel, v); if (el) el.addEventListener(ev, fn); };
  const box = () => $('#rmCanvas', v).getBoundingClientRect();
  const select = (id, kind) => { rm.sel = id; rm.selKind = kind; rm.path = null; rm.panel = true; rerender(); };
  const centreOn = (ids, pad) => { if (use3){ rm3Frame(ids); return; } const r = box(); rmFly(rmFitTo(ids, rm.layout, r.width - rmPanelW(), r.height, pad || 90), 480); };
  const placed = id => use3 ? !!(R3.L && R3.L.pos.has(id)) : !!(rm.layout && rm.layout.pos.has(id));
  $$('[data-rm-dim]', v).forEach(b => b.addEventListener('click', () => { if (rm.dim === b.dataset.rmDim) return; rm.dim = b.dataset.rmDim; rm.autoFit = true; R3.lastFit = null; rerender(); }));
  $$('[data-rm-mode]', v).forEach(b => b.addEventListener('click', () => { rm.mode = b.dataset.rmMode; rm.sel = null; rm.path = null; rm.pathA = null; rm.focus = null; rm.isolate = null; rerender(); }));
  on('#rmInc', 'change', e => { rm.inc = e.target.value; rm.sel = relKey('incident', rm.inc); rm.selKind = 'node'; rm.path = null; rm.pathA = null; rm.focus = null; rm.isolate = null; rerender(); });
  on('#rmFilterBtn', 'click', () => { rm.filtersOpen = !rm.filtersOpen; rerender(); });
  on('#rmFiltersDone', 'click', () => { rm.filtersOpen = false; rerender(); });
  $$('[data-rm-range]', v).forEach(b => b.addEventListener('click', () => { rm.range = b.dataset.rmRange; rerender(); }));
  $$('[data-rm-type]', v).forEach(b => b.addEventListener('click', () => { const t = b.dataset.rmType, l = rm.typesBy[rm.mode]; rm.typesBy[rm.mode] = l.includes(t) ? (l.length > 1 ? l.filter(x => x !== t) : l) : l.concat(t); rerender(); }));
  $$('[data-rm-status]', v).forEach(b => b.addEventListener('click', () => { const t = b.dataset.rmStatus; rm.status = rm.status.includes(t) ? (rm.status.length > 1 ? rm.status.filter(x => x !== t) : rm.status) : rm.status.concat(t); rerender(); }));
  on('#rmRel', 'change', e => { rm.rel = e.target.value; rerender(); });
  on('#rmSev', 'change', e => { rm.sev = e.target.value; rerender(); });
  ['#rmReset', '#rmEmptyReset'].forEach(id => on(id, 'click', () => { rmResetFilters(); rm.range = '7d'; rerender(); }));
  on('[data-rm-relayout]', 'click', () => { rm.fixed = new Map(); rm.fixed3 = new Map(); rm.layoutSig = null; R3.sig = null; R3.lastFit = null; rm.autoFit = true; rerender(); });
  on('[data-rm-list]', 'click', () => { rm.list = !rm.list; rerender(); });
  $$('[data-rm-panel]', v).forEach(b => b.addEventListener('click', () => { rm.panel = !rm.panel; rerender(); }));
  $$('[data-rm-legend]', v).forEach(b => b.addEventListener('click', () => { rm.legend = !rm.legend; rerender(); }));
  $$('[data-rm-zoom]', v).forEach(b => b.addEventListener('click', () => { if (use3){ rm3Zoom(+b.dataset.rmZoom); return; } const r = box(), f = +b.dataset.rmZoom, vw = rm.view, k = Math.max(.15, Math.min(4, vw.k * f)), cx = (r.width - rmPanelW()) / 2, cy = r.height / 2; rmFly({k, x:cx - (cx - vw.x) * k / vw.k, y:cy - (cy - vw.y) * k / vw.k}, 260); }));
  on('[data-rm-fit]', 'click', () => centreOn([...g.nodes.keys()], 70));
  // Panel actions
  $$('[data-rm-node]', v).forEach(b => b.addEventListener('click', () => { const id = b.dataset.rmNode; select(id, 'node'); if (placed(id)) centreOn([...rmNeighbourhood(g, id).n1], 120); }));
  $$('[data-rm-edge]', v).forEach(b => b.addEventListener('click', () => select(b.dataset.rmEdge, 'edge')));
  $$('[data-rm-focusnode]', v).forEach(b => b.addEventListener('click', () => { const id = b.dataset.rmFocusnode; if (rm.focus === id){ rm.focus = null; rerender(); return; } rm.focus = id; rm.sel = id; rm.selKind = 'node'; rerender(); centreOn([...rmNeighbourhood(g, id).n1], 110); }));
  $$('[data-rm-isolate]', v).forEach(b => b.addEventListener('click', () => { const id = b.dataset.rmIsolate; rm.isolate = rm.isolate === id ? null : id; rm.sel = id; rm.selKind = 'node'; rm.autoFit = true; rerender(); }));
  $$('[data-rm-collapse]', v).forEach(b => b.addEventListener('click', () => { const id = b.dataset.rmCollapse, l = rm.collapsed[rm.key] || []; rm.collapsed[rm.key] = l.includes(id) ? l.filter(x => x !== id) : l.concat(id); rerender(); }));
  $$('[data-rm-expand]', v).forEach(b => b.addEventListener('click', () => { const k = rm.key, id = b.dataset.rmExpand; rm.expanded[k] = [...new Set((rm.expanded[k] || []).concat(id))]; if (rm.collapsed[k]) rm.collapsed[k] = rm.collapsed[k].filter(x => x !== id); rerender(); }));
  $$('[data-rm-patha]', v).forEach(b => b.addEventListener('click', () => { rm.pathA = b.dataset.rmPatha; rm.pathB = null; rm.path = null; toast('Path start set', 'Select another entity and choose "Path to here".', 'var(--accent)'); rerender(); }));
  $$('[data-rm-pathb]', v).forEach(b => b.addEventListener('click', () => { rm.pathB = b.dataset.rmPathb; rm.path = relPath(g, rm.pathA, rm.pathB); if (!rm.path) toast('No path', 'These two are not connected in the current view. Try "More connections" or loosen the filters.', 'var(--med)'); rerender(); if (rm.path) centreOn(rm.path.nodes, 110); }));
  on('[data-rm-clearpath]', 'click', () => { rm.path = null; rm.pathA = null; rm.pathB = null; rerender(); });
  $$('[data-rm-case]', v).forEach(b => b.addEventListener('click', () => openCase(b.dataset.rmCase)));
  $$('[data-rm-centre]', v).forEach(b => b.addEventListener('click', () => { rm.mode = 'incident'; rm.inc = b.dataset.rmCentre; rm.sel = relKey('incident', rm.inc); rm.selKind = 'node'; rm.focus = null; rm.isolate = null; rerender(); }));
  $$('[data-rm-hunt]', v).forEach(b => b.addEventListener('click', () => { huntQuery = cleanText(b.dataset.rmHunt, 300); huntRange = 24; go('hunt'); }));
  $$('[data-rm-intel]', v).forEach(b => b.addEventListener('click', () => { go('intel'); openIntel(b.dataset.rmIntel); }));
  const review = (pair, status, why) => { const [a, b] = pair.split('|'); const r = relReview(a, b, status, why); if (!r.ok){ toast('Not saved', r.error, 'var(--crit)'); return; } toast(status === 'confirmed' ? 'Incidents linked' : 'Link dismissed', `${a} and ${b}`, 'var(--st-available)'); rm.path = null; rm.sel = null; rerender(); };
  $$('[data-rm-confirm]', v).forEach(b => b.addEventListener('click', e => { e.preventDefault(); const t = $('#rmWhy', v) || $('#rmLinkWhy', v); review(b.dataset.rmConfirm, 'confirmed', t ? t.value : ''); }));
  $$('[data-rm-dismiss]', v).forEach(b => b.addEventListener('click', () => { const t = $('#rmWhy', v); review(b.dataset.rmDismiss, 'dismissed', t ? t.value : ''); }));
  ['#rmReview', '#rmLink'].forEach(id => on(id, 'submit', e => e.preventDefault()));
  // Search: results in view first, then entities that can be added
  const q = $('#rmQ', v), res = $('#rmResults', v);
  const pick = id => { rm.q = ''; select(id, 'node'); if (placed(id)) centreOn([...rmNeighbourhood(g, id).n1], 120); };
  if (q){
    q.addEventListener('input', () => {
      rm.q = q.value; const s = q.value.trim().toLowerCase(); if (!s){ res.hidden = true; return; }
      const m = n => n.label.toLowerCase().includes(s) || n.key.toLowerCase().includes(s);
      const inView = [...g.nodes.values()].filter(m).slice(0, 7), other = [...idx.nodes.values()].filter(n => !g.nodes.has(n.id) && m(n)).slice(0, 4);
      res.innerHTML = inView.map(n => `<button data-rm-find="${esc(n.id)}" style="--c:${rmCol(n)}">${rmIconSvg(n.type)}${esc(rmName(n))}</button>`).join('') + other.map(n => `<button data-rm-find="${esc(n.id)}" class="out" style="--c:${rmCol(n)}">${rmIconSvg(n.type)}${esc(rmName(n))}<em>add to map</em></button>`).join('') || '<div class="rm-noresult">No match</div>';
      res.hidden = false;
      $$('[data-rm-find]', res).forEach(b => b.addEventListener('click', () => pick(b.dataset.rmFind)));
    });
    q.addEventListener('keydown', e => { if (e.key === 'Enter'){ const b = res.querySelector('[data-rm-find]'); if (b) pick(b.dataset.rmFind); } if (e.key === 'Escape'){ q.value = ''; rm.q = ''; res.hidden = true; } });
  }
  rmBindCanvas(v, g, L);
}
// Pointer interaction on the canvas: pan, zoom (wheel and pinch), drag entities, hover highlight, select
function rmBindCanvas(root, g, L){
  const svg = $('.rm-svg', root); if (!svg) return;
  const pt = e => { const r = svg.getBoundingClientRect(); return {x:e.clientX - r.left, y:e.clientY - r.top}; };
  const world = p => ({x:(p.x - rm.view.x) / rm.view.k, y:(p.y - rm.view.y) / rm.view.k});
  let drag = null; const pointers = new Map();
  svg.addEventListener('wheel', e => { e.preventDefault(); const p = pt(e); rmZoom(Math.exp(-e.deltaY * .0016), p.x, p.y); }, {passive:false});
  svg.addEventListener('pointerdown', e => {
    pointers.set(e.pointerId, pt(e));
    if (pointers.size === 2){ const [a, b] = [...pointers.values()]; drag = {pinch:Math.hypot(a.x - b.x, a.y - b.y), k:rm.view.k}; return; }
    // read targets now: pointer capture retargets later events to the svg
    const nd = e.target.closest('[data-node]'), ed = e.target.closest('[data-edge]'), ct = e.target.closest('[data-cluster]'), p = pt(e);
    drag = nd ? {node:nd.dataset.node, el:nd, start:p, moved:false} : {pan:true, edge:ed ? ed.dataset.edge : null, cluster:ct ? ct.dataset.cluster : null, start:p, v:{...rm.view}, moved:false};
    try { svg.setPointerCapture(e.pointerId); } catch(err){}
  });
  svg.addEventListener('pointermove', e => {
    if (!drag) return;
    const p = pt(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (drag.pinch && pointers.size === 2){ const [a, b] = [...pointers.values()]; rmZoom(drag.k * Math.hypot(a.x - b.x, a.y - b.y) / drag.pinch / rm.view.k, (a.x + b.x) / 2, (a.y + b.y) / 2); return; }
    if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.pan){ rm.view.x = drag.v.x + p.x - drag.start.x; rm.view.y = drag.v.y + p.y - drag.start.y; rmApplyView(); return; }
    const w = world(p), pos = L.pos.get(drag.node); pos.x = w.x; pos.y = w.y; rm.fixed.set(drag.node, {x:w.x, y:w.y});
    drag.el.setAttribute('transform', `translate(${w.x.toFixed(1)},${w.y.toFixed(1)})`);
    $$(`.rm-edge[data-a="${CSS.escape(drag.node)}"], .rm-edge[data-b="${CSS.escape(drag.node)}"]`, svg).forEach(ge => {
      const ed = g.edges.get(ge.dataset.edge); if (!ed) return; const a = L.pos.get(ed.a), b = L.pos.get(ed.b);
      const c = rmCurve(a, b, RM_R[g.nodes.get(ed.a).type], RM_R[g.nodes.get(ed.b).type], ed.id, RM_DIRECTED[ed.rel]);
      ge.querySelectorAll('path').forEach(pa => pa.setAttribute('d', c.d)); const lb = ge.querySelector('.rm-elbl'); if (lb) lb.setAttribute('transform', `translate(${c.mx.toFixed(1)},${c.my.toFixed(1)})`);
    });
  });
  const end = e => {
    pointers.delete(e.pointerId);
    if (!drag) return; const d = drag; drag = null;
    if (d.pinch || d.moved){ rmPlanLabels(); return; }
    if (d.node){ rm.sel = d.node; rm.selKind = 'node'; rm.path = null; rm.panel = true; renderRelMap(); rmKeepVisible(d.node); }
    else if (d.edge){ rm.sel = d.edge; rm.selKind = 'edge'; rm.path = null; rm.panel = true; renderRelMap(); }
    else if (d.cluster){ rm.sel = d.cluster; rm.selKind = 'node'; rm.panel = true; renderRelMap(); }
    else if (rm.sel || rm.path){ rm.sel = null; rm.path = null; renderRelMap(); }
  };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); drag = null; });
  // Hover: light up direct connections without re-rendering
  const clearHover = () => { svg.classList.remove('hovering'); $$('.hv', svg).forEach(x => x.classList.remove('hv')); };
  svg.addEventListener('pointerover', e => {
    const nd = e.target.closest('[data-node]'); if (!nd || drag) return;
    const nb = rmNeighbourhood(g, nd.dataset.node);
    svg.classList.add('hovering');
    $$('.rm-node', svg).forEach(n => n.classList.toggle('hv', nb.n1.has(n.dataset.node)));
    $$('.rm-edge', svg).forEach(x => x.classList.toggle('hv', nb.e1.has(x.dataset.edge)));
  });
  svg.addEventListener('pointerout', e => { const nd = e.target.closest('[data-node]'); if (!nd || (e.relatedTarget && nd.contains(e.relatedTarget))) return; clearHover(); });
  svg.addEventListener('dblclick', e => { const nd = e.target.closest('[data-node]'); if (!nd) return; const k = rm.key; rm.expanded[k] = [...new Set((rm.expanded[k] || []).concat(nd.dataset.node))]; rm.sel = nd.dataset.node; rm.selKind = 'node'; renderRelMap(); });
  svg.addEventListener('keydown', e => {
    const nd = e.target.closest && e.target.closest('[data-node]');
    if (nd && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); const id = nd.dataset.node; rm.sel = id; rm.selKind = 'node'; rm.panel = true; renderRelMap(); const again = $(`#view-relmap [data-node="${CSS.escape(id)}"]`); if (again) again.focus(); }
  });
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && current === 'relmap' && !$('#drawer').classList.contains('open') && (rm.sel || rm.focus || rm.path || rm.filtersOpen)){ rm.sel = null; rm.focus = null; rm.path = null; rm.filtersOpen = false; renderRelMap(); } });
