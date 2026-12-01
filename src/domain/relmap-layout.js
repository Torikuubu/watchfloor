/* =========================================================
   Relationship map: layout engine (no DOM; unit-tested)
   1. Ownership: which incident(s) each entity belongs to, found by walking
      out from every incident through non-incident entities.
   2. Cluster layout: each incident is a cluster centre; its alerts sit on an
      inner ring, other entities on an outer ring grouped by type. Entities
      owned by several incidents are placed between those clusters.
   3. Collision relaxation so nothing overlaps; dragged nodes stay put.
   4. Curved edge geometry and collision-free label placement.
   ========================================================= */
export const RM_R = {incident:22, alert:8, user:13, host:13, ip:13, domain:13, hash:12, other:10};
export const RM_TYPE_ORDER = ['alert', 'host', 'user', 'ip', 'domain', 'hash', 'other'];
export function rmOwners(g){
  const own = new Map(), adj = new Map();
  g.nodes.forEach((n, id) => { own.set(id, new Set(n.type === 'incident' ? [id] : [])); adj.set(id, []); });
  g.edges.forEach(e => { if (adj.has(e.a) && adj.has(e.b)){ adj.get(e.a).push(e.b); adj.get(e.b).push(e.a); } });
  // breadth-first from all incidents at once: an entity takes the owners of the nearest incident(s)
  let frontier = [...g.nodes.values()].filter(n => n.type === 'incident').map(n => n.id), depth = new Map(frontier.map(id => [id, 0]));
  for (let d = 1; frontier.length && d <= 4; d++){
    const next = [];
    frontier.forEach(id => adj.get(id).forEach(nb => {
      if (g.nodes.get(nb).type === 'incident') return;
      if (!depth.has(nb)){ depth.set(nb, d); next.push(nb); }
      if (depth.get(nb) === d) own.get(id).forEach(o => own.get(nb).add(o));
    }));
    frontier = [...new Set(next)];
  }
  return own;
}
export const rmSevRank = s => ({critical:0, high:1, medium:2, low:3})[s] ?? 4;
// Returns {pos: Map id→{x,y}, clusters: [{id, cx, cy, r, members}]}
export function rmClusterLayout(g, opts){
  const o = Object.assign({root:null, fixed:new Map()}, opts || {});
  const own = rmOwners(g), pos = new Map(), target = new Map();
  const incs = [...g.nodes.values()].filter(n => n.type === 'incident').sort((a, b) => (a.id === o.root ? -1 : b.id === o.root ? 1 : 0) || rmSevRank(a.sev) - rmSevRank(b.sev) || (b.t || 0) - (a.t || 0));
  const members = new Map(incs.map(n => [n.id, []])), shared = [], loose = [];
  g.nodes.forEach((n, id) => { if (n.type === 'incident') return; const s = own.get(id); if (s.size === 1) members.get([...s][0]).push(n); else if (s.size > 1) shared.push(n); else loose.push(n); });
  // ring geometry per cluster
  const ring = list => {
    const al = list.filter(n => n.type === 'alert'), ot = list.filter(n => n.type !== 'alert').sort((a, b) => RM_TYPE_ORDER.indexOf(a.type) - RM_TYPE_ORDER.indexOf(b.type) || a.label.localeCompare(b.label));
    const r1 = al.length ? Math.max(62, al.length * 24 / (2 * Math.PI)) : 0;
    const r2 = ot.length ? Math.max(r1 + 64, 92, ot.length * 46 / (2 * Math.PI)) : 0;
    return {al, ot, r1, r2, R:Math.max(r1, r2, 30) + 42};
  };
  const geo = new Map(incs.map(n => [n.id, ring(members.get(n.id))]));
  // cluster centres
  const centre = new Map(), placed = [];
  const fits = (x, y, R) => placed.every(p => Math.hypot(p.x - x, p.y - y) >= p.R + R + 70);
  const partners = id => shared.filter(n => own.get(n.id).has(id)).flatMap(n => [...own.get(n.id)]).filter(x => x !== id && centre.has(x));
  incs.forEach((n, k) => {
    const R = geo.get(n.id).R;
    let x = 0, y = 0;
    if (k > 0){
      const ps = partners(n.id), aim = ps.length ? {x:ps.reduce((s, p) => s + centre.get(p).x, 0) / ps.length, y:ps.reduce((s, p) => s + centre.get(p).y, 0) / ps.length} : {x:0, y:0};
      // walk a spiral outward from the aim point and take the first free spot
      for (let s = 0; s < 4000; s++){ const a = s * 0.55, d = 12 * Math.sqrt(s) * 6; x = aim.x + Math.cos(a) * d; y = aim.y + Math.sin(a) * d * 0.8; if (fits(x, y, R)) break; }
    }
    centre.set(n.id, {x, y}); placed.push({x, y, R});
  });
  // targets: centres, rings, shared midpoints, loose entities on their own ring
  incs.forEach(n => {
    const c = centre.get(n.id), gm = geo.get(n.id);
    target.set(n.id, {x:c.x, y:c.y});
    const put = (list, r, off) => list.forEach((m, k) => { const a = off + (k / list.length) * Math.PI * 2; target.set(m.id, {x:c.x + Math.cos(a) * r, y:c.y + Math.sin(a) * r}); });
    put(gm.al, gm.r1, -Math.PI / 2); put(gm.ot, gm.r2, -Math.PI / 2 + 0.3);
  });
  shared.forEach(n => { const cs = [...own.get(n.id)].map(id => centre.get(id)).filter(Boolean); const x = cs.reduce((s, c) => s + c.x, 0) / cs.length, y = cs.reduce((s, c) => s + c.y, 0) / cs.length; target.set(n.id, {x:x + (rmHash01(n.id) - .5) * 60, y:y + (rmHash01(n.id + 'y') - .5) * 60}); });
  if (loose.length){
    const maxX = Math.max(0, ...placed.map(p => p.x + p.R)), r = Math.max(80, loose.length * 40 / (2 * Math.PI));
    loose.forEach((n, k) => { const a = (k / loose.length) * Math.PI * 2; target.set(n.id, {x:maxX + r + 120 + Math.cos(a) * r, y:Math.sin(a) * r}); });
  }
  target.forEach((t, id) => { const f = o.fixed.get(id); pos.set(id, f ? {x:f.x, y:f.y} : {x:t.x, y:t.y}); });
  // relax: push overlapping entities apart, pull gently back to their targets
  const ids = [...pos.keys()];
  for (let it = 0; it < 90; it++){
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++){
      const a = pos.get(ids[i]), b = pos.get(ids[j]), na = g.nodes.get(ids[i]), nb = g.nodes.get(ids[j]);
      const min = RM_R[na.type] + RM_R[nb.type] + 22; let dx = b.x - a.x, dy = b.y - a.y; const d = Math.hypot(dx, dy) || .01;
      if (d >= min) continue;
      const push = (min - d) / 2; dx /= d; dy /= d;
      if (!o.fixed.has(ids[i])){ a.x -= dx * push; a.y -= dy * push; }
      if (!o.fixed.has(ids[j])){ b.x += dx * push; b.y += dy * push; }
    }
    ids.forEach(id => { if (o.fixed.has(id)) return; const p = pos.get(id), t = target.get(id); p.x += (t.x - p.x) * .06; p.y += (t.y - p.y) * .06; });
  }
  const clusters = incs.map(n => {
    const c = pos.get(n.id), ms = members.get(n.id);
    const r = Math.max(48, ...ms.map(m => { const p = pos.get(m.id); return Math.hypot(p.x - c.x, p.y - c.y) + RM_R[m.type] + 26; }));
    return {id:n.id, cx:c.x, cy:c.y, r, members:ms.map(m => m.id)};
  });
  return {pos, clusters, owners:own};
}
export const rmHash01 = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
// Quadratic curve between two entities, shortened so it starts and ends at their edges
export function rmCurve(a, b, ra, rb, id, directed){
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(60, Math.max(12, len * .16)) * (rmHash01(id) < .5 ? -1 : 1);
  const cx = (a.x + b.x) / 2 - dy / len * bend, cy = (a.y + b.y) / 2 + dx / len * bend;
  const toward = (p, q, r) => { const ex = q.x - p.x, ey = q.y - p.y, l = Math.hypot(ex, ey) || 1; return {x:p.x + ex / l * r, y:p.y + ey / l * r}; };
  const s = toward(a, {x:cx, y:cy}, ra + 2), e = toward(b, {x:cx, y:cy}, rb + (directed ? 7 : 2));
  const mx = .25 * s.x + .5 * cx + .25 * e.x, my = .25 * s.y + .5 * cy + .25 * e.y;
  return {d:`M${s.x.toFixed(1)},${s.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${e.x.toFixed(1)},${e.y.toFixed(1)}`, mx, my};
}
// Chooses which labels to draw: highest priority first, skipping any that would overlap one already placed
export function rmLabelPlan(items){
  const placed = [], show = new Set();
  items.slice().sort((a, b) => b.pri - a.pri).forEach(it => {
    const box = {x0:it.x - it.w / 2, x1:it.x + it.w / 2, y0:it.y - it.h / 2, y1:it.y + it.h / 2};
    if (it.pri < 100 && placed.some(p => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) return;
    placed.push(box); show.add(it.id);
  });
  return show;
}
