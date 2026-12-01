/* =========================================================
   Relationship map view
   SVG graph with a small built-in force layout. Shapes and letters
   tell entity types apart (colour is secondary); line style tells the
   relationship status apart. Details, evidence and actions are in the
   side panel; a list mode gives the same information without the graph.
   ========================================================= */
const RM_SHAPE = {incident:'I', alert:'A', user:'U', host:'H', ip:'IP', domain:'D', hash:'F', other:'?'};
const RM_RANGES = {'24h':['Last 24 hours', 24 * HR], '7d':['Last 7 days', 7 * 24 * HR], '14d':['Last 14 days', 14 * 24 * HR], all:['All', Infinity]};
// Entity types shown, per view: the global view hides hosts at first, because most servers appear in several incidents
const rm = {mode:'incident', inc:null, range:'7d', typesBy:{incident:Object.keys(REL_TYPES), global:Object.keys(REL_TYPES).filter(t => t !== 'host')}, status:Object.keys(REL_STATUS), rel:'all', sev:'all', list:false, labels:false,
  sel:null, selKind:null, pathA:null, pathB:null, path:null, expanded:{}, pos:new Map(), view:{x:0, y:0, k:1}, q:'', key:null};
const RM_W = 1000, RM_H = 640;
const rmIncDefault = () => { const o = incidents.filter(isOpen).sort((a, b) => sevSortKey(a) - sevSortKey(b)); return (o[0] || incidents[0] || {}).id || null; };
function rmResetFilters(){ rm.typesBy = {incident:Object.keys(REL_TYPES), global:Object.keys(REL_TYPES).filter(t => t !== 'host')}; rm.status = Object.keys(REL_STATUS); rm.rel = 'all'; rm.sev = 'all'; }
// Coming from another page always shows the full picture: filters are reset
function openRelMap(opts){
  rmResetFilters();
  Object.assign(rm, {sel:null, selKind:null, path:null, pathA:null, pathB:null}, opts || {});
  if (opts && opts.inc){ rm.mode = 'incident'; rm.inc = opts.inc; rm.sel = relKey('incident', opts.inc); rm.selKind = 'node'; }
  if (opts && opts.node){ rm.sel = opts.node; rm.selKind = 'node'; }
  go('relmap');
}
// The graph currently shown: base view + expansions, then filters
function rmGraph(){
  const idx = relIndex(), since = now() - RM_RANGES[rm.range][1];
  if (rm.mode === 'incident' && !idx.nodes.has(relKey('incident', rm.inc || ''))) rm.inc = rmIncDefault();
  const key = rm.mode === 'incident' ? 'inc:' + rm.inc : 'global:' + rm.range;
  if (rm.key !== key){ rm.key = key; rm.view = {x:0, y:0, k:1}; rm.pos = new Map(); rm.autoFit = true; } // each view keeps its own layout
  const g = rm.mode === 'incident' ? relIncidentView(idx, rm.inc) : relGlobalView(idx, since);
  (rm.expanded[key] || []).forEach(id => relExpand(g, idx, id));
  if (rm.sel && rm.selKind === 'node' && !g.nodes.has(rm.sel) && idx.nodes.has(rm.sel)){ g.nodes.set(rm.sel, idx.nodes.get(rm.sel)); relAdd(g, idx, (idx.adj.get(rm.sel) || []).filter(id => { const e = idx.edges.get(id); return g.nodes.has(e.a) || g.nodes.has(e.b); })); }
  const shown = relFilter(g, {types:rm.typesBy[rm.mode], status:rm.status, rel:rm.rel, sev:rm.sev, since});
  return {idx, full:g, g:shown};
}

/* ---------- Layout: deterministic start, then a few hundred steps of a simple force simulation */
const rmHash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
function rmFit(g){
  const ps = [...g.nodes.keys()].map(id => rm.pos.get(id)).filter(Boolean); if (!ps.length) return;
  const x0 = Math.min(...ps.map(p => p.x)) - 60, x1 = Math.max(...ps.map(p => p.x)) + 60, y0 = Math.min(...ps.map(p => p.y)) - 40, y1 = Math.max(...ps.map(p => p.y)) + 50;
  const k = Math.max(.35, Math.min(1.6, RM_W / (x1 - x0), RM_H / (y1 - y0)));
  rm.view = {k, x:(RM_W - (x0 + x1) * k) / 2, y:(RM_H - (y0 + y1) * k) / 2};
}
function rmLayout(g, iterations){
  const P = rm.pos, ids = [...g.nodes.keys()];
  ids.forEach(id => {
    if (P.has(id)) return;
    const nb = [...g.edges.values()].find(e => (e.a === id && P.has(e.b)) || (e.b === id && P.has(e.a)));
    const base = nb ? P.get(nb.a === id ? nb.b : nb.a) : {x:RM_W / 2, y:RM_H / 2};
    const a = rmHash(id) * Math.PI * 2, r = nb ? 70 : 40 + rmHash(id + 'r') * 220;
    P.set(id, {x:base.x + Math.cos(a) * r, y:base.y + Math.sin(a) * r, fixed:id === g.root});
  });
  if (g.root && P.has(g.root) && !P.get(g.root).dragged) Object.assign(P.get(g.root), {x:RM_W / 2, y:RM_H / 2, fixed:true});
  const edges = [...g.edges.values()], LEN = {contains:95, raisedOn:85, source:95, affects:150, involves:150, indicator:160, primaryUser:110, seenOn:140, connected:130, related:260};
  for (let it = 0; it < iterations; it++){
    const cool = 1 - it / iterations, F = new Map(ids.map(id => [id, {x:0, y:0}]));
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++){
      const p = P.get(ids[i]), q = P.get(ids[j]); let dx = p.x - q.x, dy = p.y - q.y, d2 = dx * dx + dy * dy || .01;
      if (d2 > 250000) continue;
      const f = 7000 / d2, d = Math.sqrt(d2); dx /= d; dy /= d;
      F.get(ids[i]).x += dx * f; F.get(ids[i]).y += dy * f; F.get(ids[j]).x -= dx * f; F.get(ids[j]).y -= dy * f;
    }
    edges.forEach(e => { const p = P.get(e.a), q = P.get(e.b); if (!p || !q) return; const dx = q.x - p.x, dy = q.y - p.y, d = Math.sqrt(dx * dx + dy * dy) || .01, k = (d - (LEN[e.rel] || 100)) * .04; F.get(e.a).x += dx / d * k; F.get(e.a).y += dy / d * k; F.get(e.b).x -= dx / d * k; F.get(e.b).y -= dy / d * k; });
    ids.forEach(id => { const p = P.get(id), f = F.get(id); if (p.fixed) return; f.x += (RM_W / 2 - p.x) * .002; f.y += (RM_H / 2 - p.y) * .003; const m = Math.min(12 * cool + 1, Math.hypot(f.x, f.y)), l = Math.hypot(f.x, f.y) || 1; p.x += f.x / l * m; p.y += f.y / l * m; });
  }
}

/* ---------- Drawing */
const RM_C = {incident:'var(--rm-incident)', alert:'var(--rm-alert)', user:'var(--rm-user)', host:'var(--rm-host)', ip:'var(--rm-ip)', domain:'var(--rm-domain)', hash:'var(--rm-hash)', other:'var(--rm-other)'};
function rmShape(n){
  const c = n.type === 'incident' ? sevColor(n.sev) : RM_C[n.type];
  const s = {incident:`<rect x="-20" y="-14" width="40" height="28" rx="7"/>`, alert:`<path d="M0,-11 L10,8 L-10,8 Z"/>`, user:`<circle r="12"/>`, host:`<rect x="-11" y="-11" width="22" height="22" rx="3"/>`,
    ip:`<path d="M-12,0 L-6,-11 L6,-11 L12,0 L6,11 L-6,11 Z"/>`, domain:`<path d="M0,-13 L13,0 L0,13 L-13,0 Z"/>`, hash:`<path d="M-9,-12 H5 L10,-7 V12 H-9 Z"/>`, other:`<circle r="10" stroke-dasharray="3 2"/>`}[n.type];
  return `<g class="rm-shape" style="--c:${c}">${s}</g><text class="rm-glyph" dy="${n.type === 'alert' ? 5 : 4}">${RM_SHAPE[n.type]}</text>`;
}
const rmShort = s => s.length > 26 ? s.slice(0, 24) + '…' : s;
// How an entity is named in lists and panels: incidents by ID, alerts by rule, others by value
const rmName = n => n.type === 'incident' ? `${n.key} · ${rmShort(n.label)}` : n.type === 'alert' ? `Rule ${n.rule}: ${rmShort(n.label)}` : rmShort(n.label);
function rmSvg(g){
  const P = rm.pos, pathE = new Set(rm.path ? rm.path.edges : []), pathN = new Set(rm.path ? rm.path.nodes : []);
  const near = new Set(); if (rm.sel && rm.selKind === 'node') g.edges.forEach(e => { if (e.a === rm.sel || e.b === rm.sel) near.add(e.id); });
  const es = [...g.edges.values()].map(e => {
    const p = P.get(e.a), q = P.get(e.b); if (!p || !q) return '';
    const cls = ['rm-edge', 'st-' + e.status, pathE.has(e.id) ? 'on-path' : '', rm.sel === e.id ? 'sel' : '', near.has(e.id) ? 'near' : ''].join(' ');
    const lab = rm.labels || near.has(e.id) || pathE.has(e.id) || rm.sel === e.id || e.rel === 'related';
    return `<g class="${cls}" data-edge="${esc(e.id)}"><line class="hit" x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${q.x.toFixed(1)}" y2="${q.y.toFixed(1)}"/><line class="ln" x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${q.x.toFixed(1)}" y2="${q.y.toFixed(1)}"/>
      ${lab ? `<text class="rm-elabel" x="${((p.x + q.x) / 2).toFixed(1)}" y="${((p.y + q.y) / 2 - 4).toFixed(1)}">${esc(REL_KIND[e.rel])}${e.status !== 'confirmed' ? ' · ' + REL_STATUS[e.status].toLowerCase() : ''}</text>` : ''}<title>${esc(`${REL_KIND[e.rel]} (${REL_STATUS[e.status].toLowerCase()})\n${e.reason}`)}</title></g>`;
  }).join('');
  const ns = [...g.nodes.values()].map(n => { const p = P.get(n.id); if (!p) return '';
    const cls = ['rm-node', 't-' + n.type, rm.sel === n.id ? 'sel' : '', pathN.has(n.id) ? 'on-path' : '', n.id === rm.pathA || n.id === rm.pathB ? 'endpoint' : '', n.id === g.root ? 'root' : ''].join(' ');
    return `<g class="${cls}" data-node="${esc(n.id)}" transform="translate(${p.x.toFixed(1)},${p.y.toFixed(1)})" tabindex="0" role="button" aria-label="${esc(`${REL_TYPES[n.type]}: ${n.label}`)}">${rmShape(n)}<text class="rm-label" y="${n.type === 'incident' ? 28 : 25}">${esc(rmShort(n.type === 'incident' ? n.key : n.type === 'alert' ? `rule ${n.rule}${n.n > 1 ? ' ×' + n.n : ''}` : n.label))}</text><title>${esc(`${REL_TYPES[n.type]}\n${n.label}`)}</title></g>`; }).join('');
  const v = rm.view;
  return `<svg class="rm-svg" viewBox="0 0 ${RM_W} ${RM_H}" role="img" aria-label="Relationship map: ${g.nodes.size} entities, ${g.edges.size} relationships"><rect class="rm-bg" width="${RM_W}" height="${RM_H}"/><g class="rm-world" transform="translate(${v.x},${v.y}) scale(${v.k})">${es}${ns}</g></svg>`;
}

/* ---------- Side panel */
function rmNodeDetails(n, g, idx){
  const conn = [...g.edges.values()].filter(e => e.a === n.id || e.b === n.id);
  const hidden = (idx.adj.get(n.id) || []).filter(id => !g.edges.has(id)).length + (['host', 'ip', 'domain', 'hash'].includes(n.type) ? 1 : 0);
  let body = '';
  if (n.type === 'incident'){ const i = incidents.find(x => x.id === n.key); if (i) body = `<div class="dl"><div><span>Severity</span><b>${SEV_LABEL[i.severity]} · ${i.priority}</b></div><div><span>Status</span><b>${STATUS[i.status]}</b></div><div><span>Owner</span><b>${i.assignee ? esc(analystById[i.assignee].name) : 'Unassigned'}</b></div><div><span>Opened</span><b>${whenTxt(i.created)}</b></div></div>
    <p class="muted" style="margin:6px 0 0;font-size:12.5px">${esc(i.title)}</p>
    <div class="actions-row"><button class="btn sm primary" data-rm-case="${esc(i.id)}">Open investigation</button>${rm.mode !== 'incident' || rm.inc !== i.id ? `<button class="btn sm" data-rm-focus="${esc(i.id)}">Centre the map on it</button>` : ''}</div>`; }
  else if (n.type === 'alert') body = `<div class="dl"><div><span>Rule</span><b>${n.rule} · level ${n.level}</b></div><div><span>Seen</span><b>${whenTxt(n.t)}</b></div><div><span>Count</span><b>${n.n || 1}</b></div><div><span>Incident</span><b><button class="link-btn mono" data-inc="${esc(n.inc)}">${esc(n.inc)}</button></b></div></div><p class="muted" style="margin:6px 0 0;font-size:12.5px">${esc(n.label)}</p>
    <div class="actions-row"><button class="btn sm" ${J('alerts', {q:'#' + n.key})}>Open in alert stream</button></div>`;
  else if (n.type === 'host'){ const ag = AGENTS.find(a => a.name === n.key); body = `<div class="dl"><div><span>Asset</span><b>${esc(ASSET_LABEL(n.key))}</b></div><div><span>Criticality</span><b>${esc(ASSET_TIER(n.key))}</b></div>${ag && can('agents.view') ? `<div><span>Agent</span><b>${AGENT_STATE[agentState(ag)].label}</b></div>` : ''}${HOST_USER[n.key] ? `<div><span>Primary user</span><b>${esc(PEOPLE[HOST_USER[n.key]].name)}</b></div>` : ''}</div>
    <div class="actions-row"><button class="btn sm" data-rm-hunt="${esc('host:' + n.key)}">Search its logs</button></div>`; }
  else if (n.type === 'user'){ const p = PEOPLE[n.key]; body = `<div class="dl">${p ? `<div><span>Name</span><b>${esc(p.name)}</b></div><div><span>Department</span><b>${esc(p.dept)}</b></div>` : `<div><span>Account</span><b class="mono">${esc(n.key)}</b></div>`}</div><div class="actions-row"><button class="btn sm" data-rm-hunt="${esc('user:' + n.key)}">Search sign-ins</button></div>`; }
  else { const x = buildIndicators().find(y => y.value.toLowerCase() === n.key.toLowerCase());
    body = `${x ? `<div class="dl"><div><span>Intel verdict</span><b>${esc(x.verdict)} · ${x.confidence}/100</b></div><div><span>Source</span><b>${esc(INTEL_SOURCES[x.source] || x.source)}</b></div><div><span>Status</span><b>${esc(x.status.replace('_', ' '))}</b></div></div>` : `<p class="muted" style="margin:0;font-size:12.5px">${n.internal ? 'Private (internal) address. ' : ''}No record in the sample intelligence feed.</p>`}
    <div class="actions-row">${x ? `<button class="btn sm" data-rm-intel="${esc(x.key)}">Open in threat intelligence</button>` : ''}<button class="btn sm" data-rm-hunt="${esc('"' + n.key + '"')}">Search logs</button></div>`; }
  return `<div class="rm-kicker">${REL_TYPES[n.type]}</div><h3 class="rm-title">${esc(n.label)}</h3>${body}
    <div class="actions-row rm-acts"><button class="btn sm" data-rm-expand="${esc(n.id)}" ${hidden ? '' : 'disabled'} data-tip="Add its other connections to the map">Expand</button><button class="btn sm" data-rm-patha="${esc(n.id)}">Path from here</button>${rm.pathA && rm.pathA !== n.id ? `<button class="btn sm" data-rm-pathb="${esc(n.id)}">Path to here</button>` : ''}</div>
    <div class="sec-h" style="margin-top:12px">Connections in view (${conn.length})</div>
    <div class="list rm-conn">${conn.sort((a, b) => a.rel.localeCompare(b.rel)).map(e => { const o = g.nodes.get(e.a === n.id ? e.b : e.a); return `<button class="item" data-rm-edge="${esc(e.id)}"><span class="rm-st st-${e.status}">${REL_STATUS[e.status]}</span><span class="grow"><span class="title">${esc(REL_KIND[e.rel])} · ${esc(rmName(o))}</span><span class="sub">${esc(REL_TYPES[o.type])}</span></span></button>`; }).join('') || '<div class="muted" style="font-size:12.5px">None with the current filters.</div>'}</div>`;
}
function rmEdgeDetails(e, g){
  const A = g.nodes.get(e.a), B = g.nodes.get(e.b), cU = can('incidents.update');
  const review = e.rel === 'related' && A.type === 'incident' && B.type === 'incident';
  return `<div class="rm-kicker">Relationship</div><h3 class="rm-title">${esc(rmName(A))} → ${esc(REL_KIND[e.rel])} → ${esc(rmName(B))}</h3>
    <div><span class="rm-st st-${e.status}">${REL_STATUS[e.status]}</span></div>
    <p class="rm-reason">${esc(e.reason)}</p>
    <div class="sec-h">Evidence (${e.evidence.length})</div>
    <ul class="timeline wide rm-ev">${e.evidence.slice().sort((x, y) => x.t - y.t).slice(0, 30).map(v => `<li style="--c:var(--accent)"><span class="t mono">${whenTxt(v.t)}</span><span class="m"></span><span>${esc(v.text)}${v.inc && incidents.some(i => i.id === v.inc) ? ` <button class="link-btn mono" data-inc="${esc(v.inc)}">${esc(v.inc)}</button>` : ''}${v.alert ? ` <button class="link-btn" ${J('alerts', {q:'#' + v.alert})}>alert</button>` : ''}</span></li>`).join('')}</ul>
    ${e.status === 'inferred' ? '<p class="muted" style="font-size:12px;margin:6px 0 0">Inferred from reference data or logs; it is not recorded on an incident.</p>' : ''}
    ${review && e.status === 'suspected' ? (cU ? `<form class="rm-review" id="rmReview"><label class="sec-h" for="rmWhy">Your review</label><textarea class="input" id="rmWhy" maxlength="300" placeholder="Why they are, or are not, the same activity"></textarea>
      <div class="actions-row"><button class="btn sm primary" type="submit" data-rm-confirm="${esc(A.key)}|${esc(B.key)}">Confirm related</button><button class="btn sm" type="button" data-rm-dismiss="${esc(A.key)}|${esc(B.key)}">Not related</button></div></form>` : `<p class="muted" style="font-size:12.5px">Your role can't review incident links.</p>`) : ''}
    ${review && e.status === 'confirmed' && e.review && cU ? `<div class="actions-row"><button class="btn sm" data-rm-dismiss="${esc(A.key)}|${esc(B.key)}">Remove link</button></div>` : ''}`;
}
function rmPanel(g, idx){
  if (rm.path){
    const steps = rm.path.nodes.map(id => g.nodes.get(id));
    const pa = steps[0], pb = steps[steps.length - 1], both = pa.type === 'incident' && pb.type === 'incident' && pa !== pb;
    return `<div class="rm-kicker">Path · ${rm.path.edges.length} step${rm.path.edges.length === 1 ? '' : 's'}</div><h3 class="rm-title">${esc(rmName(pa))} → ${esc(rmName(pb))}</h3>
      <ol class="rm-path">${steps.map((n, k) => `<li><button class="link-btn" data-rm-node="${esc(n.id)}">${esc(REL_TYPES[n.type])}: ${esc(rmName(n))}</button>${k < rm.path.edges.length ? (e => `<button class="rm-step" data-rm-edge="${esc(e.id)}">${esc(REL_KIND[e.rel])} · <span class="rm-st st-${e.status}">${REL_STATUS[e.status]}</span></button>`)(g.edges.get(rm.path.edges[k])) : ''}</li>`).join('')}</ol>
      <p class="muted" style="font-size:12px">A path shows how two things are connected in the data. It is not proof that they are part of the same attack.</p>
      ${both && can('incidents.update') && !(incidents.find(i => i.id === pa.key).links || []).some(l => l.inc === pb.key && l.status === 'confirmed') ? `<form class="rm-review" id="rmLink"><label class="sec-h" for="rmLinkWhy">Link these incidents</label><textarea class="input" id="rmLinkWhy" maxlength="300" placeholder="Why they are the same activity"></textarea><div class="actions-row"><button class="btn sm primary" type="submit" data-rm-confirm="${esc(pa.key)}|${esc(pb.key)}">Confirm related</button></div></form>` : ''}
      <div class="actions-row"><button class="btn sm" data-rm-clearpath>Clear path</button></div>`;
  }
  if (rm.sel && rm.selKind === 'edge' && g.edges.has(rm.sel)) return rmEdgeDetails(g.edges.get(rm.sel), g);
  if (rm.sel && rm.selKind === 'node' && g.nodes.has(rm.sel)) return rmNodeDetails(g.nodes.get(rm.sel), g, idx);
  const c = {}; g.edges.forEach(e => { c[e.status] = (c[e.status] || 0) + 1; });
  return `<div class="rm-kicker">${rm.mode === 'incident' ? 'Incident view' : 'Global view'}</div><h3 class="rm-title">${g.nodes.size} entities · ${g.edges.size} relationships</h3>
    <p class="muted" style="font-size:12.5px;margin:0">${Object.entries(REL_STATUS).map(([k, l]) => `${c[k] || 0} ${l.toLowerCase()}`).join(' · ')}</p>
    <ul class="rm-help"><li>Click an entity for details, or a line for the reason and evidence.</li><li>Double-click, or use <b>Expand</b>, to add more connections.</li><li><b>Path from here</b> on one entity, then <b>Path to here</b> on another, highlights how they connect.</li><li>Drag entities to tidy the layout; scroll or pinch to zoom; drag the background to pan.</li></ul>
    ${rm.mode === 'global' ? `<p class="muted" style="font-size:12px">The global view shows incidents in the time range and only the entities that two or more of them share, plus suggested and confirmed links between incidents.${rm.typesBy.global.includes('host') ? '' : ' Hosts are hidden here at first because most servers appear in several incidents; turn them on with the Host filter.'}</p>` : ''}
    ${(g.capped || []).length ? `<p class="muted" style="font-size:12px">Limited: ${g.capped.map(esc).join('; ')}</p>` : ''}`;
}
function rmList(g){
  return `<div class="tbl-wrap rm-list"><table class="tbl"><thead><tr><th>From</th><th>Relationship</th><th>To</th><th>Status</th><th>Since</th></tr></thead><tbody>${[...g.edges.values()].sort((a, b) => a.t - b.t).map(e => { const A = g.nodes.get(e.a), B = g.nodes.get(e.b);
    return `<tr><td><button class="link-btn" data-rm-node="${esc(A.id)}">${esc(RM_SHAPE[A.type])} · ${esc(rmName(A))}</button></td><td><button class="link-btn" data-rm-edge="${esc(e.id)}">${esc(REL_KIND[e.rel])}</button></td><td><button class="link-btn" data-rm-node="${esc(B.id)}">${esc(RM_SHAPE[B.type])} · ${esc(rmName(B))}</button></td><td><span class="rm-st st-${e.status}">${REL_STATUS[e.status]}</span></td><td class="mono" style="white-space:nowrap">${whenTxt(e.t)}</td></tr>`; }).join('') || '<tr><td colspan="5"><div class="empty">No relationships with these filters.</div></td></tr>'}</tbody></table></div>`;
}

/* ---------- Page */
function renderRelMap(){
  const {idx, g} = rmGraph();
  const fresh = [...g.nodes.keys()].some(id => !rm.pos.has(id));
  rmLayout(g, rm.pos.size ? (fresh ? 160 : 0) : 340);
  if (rm.autoFit && fresh) rmFit(g);
  const v = $('#view-relmap'), incOpts = incidents.slice().sort((a, b) => b.created - a.created);
  const relOpts = [...new Set([...g.edges.values()].map(e => e.rel))];
  v.innerHTML = `
    <div class="perm-note">${ICON.lock}<span><b style="color:var(--fg)">Built from sample data.</b> Every line comes from a record: an incident, an alert, the asset inventory or the logs. <b>Confirmed</b> = recorded; <b>inferred</b> = derived from reference data or logs; <b>suspected</b> = suggested by Watchfloor and waiting for an analyst.</span></div>
    <div class="rm-bar">
      <div class="seg" role="group" aria-label="View"><button data-rm-mode="incident" aria-pressed="${rm.mode === 'incident'}">Incident view</button><button data-rm-mode="global" aria-pressed="${rm.mode === 'global'}">Global view</button></div>
      ${rm.mode === 'incident' ? `<select class="select" id="rmInc" aria-label="Incident">${incOpts.map(i => `<option value="${esc(i.id)}" ${i.id === rm.inc ? 'selected' : ''}>${esc(i.id)} · ${esc(rmShort(i.title))}${isOpen(i) ? '' : ' (closed)'}</option>`).join('')}</select>` : ''}
      <div class="seg" role="group" aria-label="Time range">${Object.entries(RM_RANGES).map(([k, [l]]) => `<button data-rm-range="${k}" aria-pressed="${rm.range === k}">${l}</button>`).join('')}</div>
      <div class="rm-search"><label class="search" for="rmQ" style="margin:0;max-width:none"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="rmQ" placeholder="Find an entity" autocomplete="off" value="${esc(rm.q)}"></label><div class="rm-results" id="rmResults" hidden></div></div>
    </div>
    <details class="rm-fd" ${rm.fOpen ?? (innerWidth > 760) ? 'open' : ''}><summary>Filters${rmActiveFilters() ? ` · ${rmActiveFilters()} active` : ''}</summary>
    <div class="rm-bar rm-filters">
      <div class="rm-chips" role="group" aria-label="Entity types">${Object.entries(REL_TYPES).map(([k, l]) => `<button class="chip rm-type" data-rm-type="${k}" aria-pressed="${rm.typesBy[rm.mode].includes(k)}" style="--c:${RM_C[k]}"><i>${RM_SHAPE[k]}</i>${l}</button>`).join('')}</div>
      <div class="rm-chips" role="group" aria-label="Relationship status">${Object.entries(REL_STATUS).map(([k, l]) => `<button class="chip" data-rm-status="${k}" aria-pressed="${rm.status.includes(k)}"><span class="rm-line st-${k}"></span>${l}</button>`).join('')}</div>
      <select class="select" id="rmRel" aria-label="Relationship type"><option value="all">All relationships</option>${Object.entries(REL_KIND).filter(([k]) => relOpts.includes(k) || rm.rel === k).map(([k, l]) => `<option value="${k}" ${rm.rel === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${rmActiveFilters() ? '<button class="btn sm" id="rmReset">Reset filters</button>' : ''}
      <select class="select" id="rmSev" aria-label="Incident severity"><option value="all">All severities</option>${Object.entries(SEV_LABEL).map(([k, l]) => `<option value="${k}" ${rm.sev === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div></details>
    <div class="rm-wrap">
      <div class="card rm-stage">
        <div class="rm-tools"><button class="icon-btn" data-rm-zoom="1.25" aria-label="Zoom in">${ICON.plus}</button><button class="icon-btn" data-rm-zoom="0.8" aria-label="Zoom out">${ICON.minus}</button><button class="icon-btn" data-rm-fit aria-label="Reset view" title="Reset view">${ICON.reset}</button>
          <button class="icon-btn" data-rm-relayout aria-label="Tidy layout" title="Tidy layout">${ICON.orbit}</button><button class="icon-btn" data-rm-labels aria-pressed="${rm.labels}" aria-label="Show every relationship label" title="Show every relationship label">${ICON.tag}</button><button class="icon-btn" data-rm-list aria-pressed="${rm.list}" aria-label="Show as a list" title="Show as a list">${ICON.plan}</button></div>
        ${rm.list ? rmList(g) : g.nodes.size ? rmSvg(g) : '<div class="empty" style="padding:60px 20px">Nothing to show with these filters. Widen the time range or turn entity types back on.</div>'}
        <div class="rm-legend">${Object.entries(REL_TYPES).map(([k, l]) => `<span><svg viewBox="-16 -16 32 32" width="18" height="18" aria-hidden="true">${rmShape({type:k, sev:'high'})}</svg>${l}</span>`).join('')}
          <span><span class="rm-line st-confirmed"></span>Confirmed</span><span><span class="rm-line st-inferred"></span>Inferred</span><span><span class="rm-line st-suspected"></span>Suspected</span></div>
      </div>
      <aside class="card rm-panel"><div class="card-b">${rmPanel(g, idx)}</div></aside>
    </div>`;
  rmBind(v, g, idx);
}
const rmActiveFilters = () => (rm.typesBy[rm.mode].length < Object.keys(REL_TYPES).length ? 1 : 0) + (rm.status.length < 3 ? 1 : 0) + (rm.rel !== 'all' ? 1 : 0) + (rm.sev !== 'all' ? 1 : 0);
function rmBind(v, g, idx){
  const fd = $('.rm-fd', v); if (fd) fd.addEventListener('toggle', () => { rm.fOpen = fd.open; });
  const rerender = () => renderRelMap();
  const on = (sel, ev, fn) => { const el = $(sel, v); if (el) el.addEventListener(ev, fn); };
  $$('[data-rm-mode]', v).forEach(b => b.addEventListener('click', () => { rm.mode = b.dataset.rmMode; rm.sel = null; rm.path = null; rm.pathA = null; rerender(); }));
  $$('[data-rm-range]', v).forEach(b => b.addEventListener('click', () => { rm.range = b.dataset.rmRange; rerender(); }));
  $$('[data-rm-type]', v).forEach(b => b.addEventListener('click', () => { const t = b.dataset.rmType; rm.typesBy[rm.mode] = rm.typesBy[rm.mode].includes(t) ? rm.typesBy[rm.mode].filter(x => x !== t) : rm.typesBy[rm.mode].concat(t); if (!rm.typesBy[rm.mode].length) rm.typesBy[rm.mode] = [t]; rerender(); }));
  $$('[data-rm-status]', v).forEach(b => b.addEventListener('click', () => { const t = b.dataset.rmStatus; rm.status = rm.status.includes(t) ? rm.status.filter(x => x !== t) : rm.status.concat(t); if (!rm.status.length) rm.status = [t]; rerender(); }));
  on('#rmInc', 'change', e => { rm.inc = e.target.value; rm.sel = relKey('incident', rm.inc); rm.selKind = 'node'; rm.path = null; rm.pathA = null; rerender(); });
  on('#rmRel', 'change', e => { rm.rel = e.target.value; rerender(); });
  on('#rmSev', 'change', e => { rm.sev = e.target.value; rerender(); });
  on('#rmReset', 'click', () => { rmResetFilters(); rerender(); });
  $$('[data-rm-zoom]', v).forEach(b => b.addEventListener('click', () => rmZoom(+b.dataset.rmZoom, RM_W / 2, RM_H / 2)));
  on('[data-rm-fit]', 'click', () => { rm.autoFit = true; rmFit(g); rmApplyView(); });
  on('[data-rm-relayout]', 'click', () => { g.nodes.forEach((n, id) => rm.pos.delete(id)); rm.autoFit = true; rerender(); });
  on('[data-rm-labels]', 'click', () => { rm.labels = !rm.labels; rerender(); });
  on('[data-rm-list]', 'click', () => { rm.list = !rm.list; rerender(); });
  // Panel actions
  const selNode = id => { rm.sel = id; rm.selKind = 'node'; rm.path = null; rerender(); };
  $$('[data-rm-node]', v).forEach(b => b.addEventListener('click', () => selNode(b.dataset.rmNode)));
  $$('[data-rm-edge]', v).forEach(b => b.addEventListener('click', () => { rm.sel = b.dataset.rmEdge; rm.selKind = 'edge'; rm.path = null; rerender(); }));
  $$('[data-rm-expand]', v).forEach(b => b.addEventListener('click', () => { const k = rm.key; rm.expanded[k] = [...new Set((rm.expanded[k] || []).concat(b.dataset.rmExpand))]; rerender(); }));
  $$('[data-rm-patha]', v).forEach(b => b.addEventListener('click', () => { rm.pathA = b.dataset.rmPatha; rm.pathB = null; rm.path = null; toast('Path start set', 'Select another entity and choose "Path to here".', 'var(--accent)'); rerender(); }));
  $$('[data-rm-pathb]', v).forEach(b => b.addEventListener('click', () => { rm.pathB = b.dataset.rmPathb; rm.path = relPath(g, rm.pathA, rm.pathB); if (!rm.path) toast('No path', 'These two are not connected in the current view. Try expanding or loosening the filters.', 'var(--med)'); rerender(); }));
  on('[data-rm-clearpath]', 'click', () => { rm.path = null; rm.pathA = null; rm.pathB = null; rerender(); });
  $$('[data-rm-case]', v).forEach(b => b.addEventListener('click', () => openCase(b.dataset.rmCase)));
  $$('[data-rm-focus]', v).forEach(b => b.addEventListener('click', () => { rm.mode = 'incident'; rm.inc = b.dataset.rmFocus; rm.sel = relKey('incident', rm.inc); rm.selKind = 'node'; rerender(); }));
  $$('[data-rm-hunt]', v).forEach(b => b.addEventListener('click', () => { huntQuery = cleanText(b.dataset.rmHunt, 300); huntRange = 24; go('hunt'); }));
  $$('[data-rm-intel]', v).forEach(b => b.addEventListener('click', () => { go('intel'); openIntel(b.dataset.rmIntel); }));
  const review = (pair, status, why) => { const [a, b] = pair.split('|'); const r = relReview(a, b, status, why); if (!r.ok){ toast('Not saved', r.error, 'var(--crit)'); return; } toast(status === 'confirmed' ? 'Incidents linked' : 'Link dismissed', `${a} and ${b}`, 'var(--st-available)'); rm.path = null; rm.sel = null; rerender(); };
  $$('[data-rm-confirm]', v).forEach(b => b.addEventListener('click', e => { e.preventDefault(); const t = $('#rmWhy', v) || $('#rmLinkWhy', v); review(b.dataset.rmConfirm, 'confirmed', t ? t.value : ''); }));
  $$('[data-rm-dismiss]', v).forEach(b => b.addEventListener('click', () => { const t = $('#rmWhy', v); review(b.dataset.rmDismiss, 'dismissed', t ? t.value : ''); }));
  ['#rmReview', '#rmLink'].forEach(id => on(id, 'submit', e => e.preventDefault()));
  // Search
  const q = $('#rmQ', v), res = $('#rmResults', v);
  if (q) q.addEventListener('input', () => {
    rm.q = q.value; const s = q.value.trim().toLowerCase(); if (!s){ res.hidden = true; return; }
    const inView = [...g.nodes.values()].filter(n => n.label.toLowerCase().includes(s) || n.key.toLowerCase().includes(s)).slice(0, 8);
    const other = [...idx.nodes.values()].filter(n => !g.nodes.has(n.id) && (n.label.toLowerCase().includes(s) || n.key.toLowerCase().includes(s))).slice(0, 4);
    res.innerHTML = inView.map(n => `<button data-rm-find="${esc(n.id)}"><i>${RM_SHAPE[n.type]}</i>${esc(rmShort(n.label))}</button>`).join('') + other.map(n => `<button data-rm-find="${esc(n.id)}" class="out"><i>${RM_SHAPE[n.type]}</i>${esc(rmShort(n.label))}<em>add to map</em></button>`).join('') || '<div class="muted" style="padding:8px 10px;font-size:12.5px">No match.</div>';
    res.hidden = false;
    $$('[data-rm-find]', res).forEach(b => b.addEventListener('click', () => { rm.q = ''; const id = b.dataset.rmFind; rm.sel = id; rm.selKind = 'node'; rm.path = null; const p = rm.pos.get(id); if (p) rm.view = {k:rm.view.k, x:RM_W / 2 - p.x * rm.view.k, y:RM_H / 2 - p.y * rm.view.k}; rerender(); }));
  });
  rmBindSvg(v, g, idx);
}
// Zoom, pan, drag, select, expand: updates the SVG in place where it can
function rmApplyView(){ const w = $('#view-relmap .rm-world'); if (w) w.setAttribute('transform', `translate(${rm.view.x},${rm.view.y}) scale(${rm.view.k})`); }
function rmZoom(f, cx, cy){ rm.autoFit = false; const v = rm.view, k = Math.max(.3, Math.min(4, v.k * f)); v.x = cx - (cx - v.x) * k / v.k; v.y = cy - (cy - v.y) * k / v.k; v.k = k; rmApplyView(); }
function rmBindSvg(root, g, idx){
  const svg = $('.rm-svg', root); if (!svg) return;
  const pt = e => { const r = svg.getBoundingClientRect(); return {x:(e.clientX - r.left) / r.width * RM_W, y:(e.clientY - r.top) / r.height * RM_H}; };
  const world = p => ({x:(p.x - rm.view.x) / rm.view.k, y:(p.y - rm.view.y) / rm.view.k});
  let drag = null; const pointers = new Map();
  svg.addEventListener('wheel', e => { e.preventDefault(); const p = pt(e); rmZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.x, p.y); }, {passive:false});
  svg.addEventListener('pointerdown', e => {
    pointers.set(e.pointerId, pt(e));
    if (pointers.size === 2){ const [a, b] = [...pointers.values()]; drag = {pinch:Math.hypot(a.x - b.x, a.y - b.y), k:rm.view.k}; return; }
    const nd = e.target.closest('[data-node]'), p = pt(e);
    const ed = e.target.closest('[data-edge]'); // read now: pointer capture retargets later events to the svg
    drag = nd ? {node:nd.dataset.node, el:nd, start:p, moved:false} : {pan:true, edge:ed ? ed.dataset.edge : null, start:p, v:{...rm.view}, moved:false};
    try { svg.setPointerCapture(e.pointerId); } catch(err){}
  });
  svg.addEventListener('pointermove', e => {
    if (!drag) return; const p = pt(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (drag.pinch && pointers.size === 2){ const [a, b] = [...pointers.values()]; rmZoom(drag.k * Math.hypot(a.x - b.x, a.y - b.y) / drag.pinch / rm.view.k, (a.x + b.x) / 2, (a.y + b.y) / 2); return; }
    if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.pan){ rm.autoFit = false; rm.view.x = drag.v.x + p.x - drag.start.x; rm.view.y = drag.v.y + p.y - drag.start.y; rmApplyView(); return; }
    const w = world(p), pos = rm.pos.get(drag.node); pos.x = w.x; pos.y = w.y; pos.fixed = true; pos.dragged = true;
    drag.el.setAttribute('transform', `translate(${w.x.toFixed(1)},${w.y.toFixed(1)})`);
    $$('[data-edge]', svg).forEach(ge => { const ed = g.edges.get(ge.dataset.edge); if (!ed || (ed.a !== drag.node && ed.b !== drag.node)) return; const a = rm.pos.get(ed.a), b = rm.pos.get(ed.b);
      ge.querySelectorAll('line').forEach(l => { l.setAttribute('x1', a.x); l.setAttribute('y1', a.y); l.setAttribute('x2', b.x); l.setAttribute('y2', b.y); }); const t = ge.querySelector('text'); if (t){ t.setAttribute('x', (a.x + b.x) / 2); t.setAttribute('y', (a.y + b.y) / 2 - 4); } });
  });
  const end = e => {
    pointers.delete(e.pointerId);
    if (!drag) return; const d = drag; drag = null;
    if (d.moved || d.pinch) return;
    if (d.node){ rm.sel = d.node; rm.selKind = 'node'; rm.path = null; renderRelMap(); }
    else if (d.edge){ rm.sel = d.edge; rm.selKind = 'edge'; rm.path = null; renderRelMap(); }
    else if (rm.sel){ rm.sel = null; renderRelMap(); }
  };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); drag = null; });
  svg.addEventListener('dblclick', e => { const nd = e.target.closest('[data-node]'); if (!nd) return; const k = rm.key; rm.expanded[k] = [...new Set((rm.expanded[k] || []).concat(nd.dataset.node))]; rm.sel = nd.dataset.node; rm.selKind = 'node'; renderRelMap(); });
  svg.addEventListener('keydown', e => { const nd = e.target.closest && e.target.closest('[data-node]'); if (nd && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); rm.sel = nd.dataset.node; rm.selKind = 'node'; renderRelMap(); const again = $(`#view-relmap [data-node="${CSS.escape(nd.dataset.node)}"]`); if (again) again.focus(); } });
}
