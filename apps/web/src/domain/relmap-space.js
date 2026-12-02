/* =========================================================
   Relationship map in 3D: spatial layout (no DOM, no WebGL; unit-tested)
   - Every incident is an anchor raised above the ground. Its own entities sit
     around it at heights by kind, so the layers mean something: alerts low,
     hosts and users in the middle, indicators (IPs, domains, files) higher.
   - Within a layer, entities sit on rings; the ring grows with the count so
     nothing crowds. Types take their own sector of the ring.
   - Clusters are placed on a spiral with a guaranteed gap between them; an
     incident sharing entities or a link with one already placed is put next to it.
   - Entities shared by several incidents float above the clusters they join
     (bridges), so shared infrastructure stands out.
   - A relaxation pass keeps a minimum distance between all entities. Entities
     the analyst dragged keep their position.
   Units are metres in the scene. The same input always gives the same layout.
   ========================================================= */
import {rmOwners, rmSevRank, rmHash01} from './relmap-layout.js';

// Height of each kind of entity above the cluster floor
export const RM3_TIER = {incident:7.5, alert:1.6, host:3.4, user:4.8, other:6.2, ip:9.4, domain:10.6, hash:8.2};
const BRIDGE_Y = 15;
const SECTOR = ['host', 'user', 'ip', 'domain', 'hash', 'other'];

// Size (radius in metres) carries meaning: incidents by severity and alert count, others by how connected they are
export function rm3Size(n, degree){
  if (n.type === 'incident') return 1.25 + ({critical:.75, high:.5, medium:.25, low:.1}[n.sev] || 0);
  const base = {alert:.36, host:.58, user:.56, ip:.52, domain:.52, hash:.5, other:.42}[n.type] || .45;
  return base + Math.min(.55, .16 * Math.log2(1 + Math.max(0, (degree || 1) - 1)));
}

// Returns {pos: Map id→{x,y,z}, size: Map id→r, clusters: [{id, x, z, r, members}], owners, degree}
export function rm3Layout(g, opts){
  const o = Object.assign({root:null, fixed:new Map()}, opts || {});
  const own = rmOwners(g), degree = new Map(), size = new Map(), pos = new Map(), target = new Map();
  g.nodes.forEach((_, id) => degree.set(id, 0));
  g.edges.forEach(e => { if (degree.has(e.a)) degree.set(e.a, degree.get(e.a) + 1); if (degree.has(e.b)) degree.set(e.b, degree.get(e.b) + 1); });
  g.nodes.forEach((n, id) => size.set(id, rm3Size(n, degree.get(id))));
  const incs = [...g.nodes.values()].filter(n => n.type === 'incident')
    .sort((a, b) => (a.id === o.root ? -1 : b.id === o.root ? 1 : 0) || rmSevRank(a.sev) - rmSevRank(b.sev) || (b.t || 0) - (a.t || 0) || a.id.localeCompare(b.id));
  const members = new Map(incs.map(n => [n.id, []])), shared = [], loose = [];
  g.nodes.forEach((n, id) => { if (n.type === 'incident') return; const s = own.get(id) || new Set(); if (s.size === 1) members.get([...s][0]).push(n); else if (s.size > 1) shared.push(n); else loose.push(n); });
  // Rings per cluster: alerts on an inner ring, the rest on an outer ring in type sectors
  const geo = new Map(incs.map(n => {
    const ms = members.get(n.id), al = ms.filter(m => m.type === 'alert').sort((a, b) => (a.t || 0) - (b.t || 0) || a.id.localeCompare(b.id));
    const ot = ms.filter(m => m.type !== 'alert').sort((a, b) => SECTOR.indexOf(a.type) - SECTOR.indexOf(b.type) || a.label.localeCompare(b.label));
    const r1 = al.length ? Math.max(3.2, al.length * 1.5 / (2 * Math.PI)) : 0;
    const r2 = ot.length ? Math.max(r1 + 3.2, 5.2, ot.length * 2.5 / (2 * Math.PI)) : 0;
    return [n.id, {al, ot, r1, r2, R:Math.max(r1, r2, 2.5) + 2.6}];
  }));
  // Cluster centres on the ground plane (x, z)
  const centre = new Map(), placed = [], GAP = 6;
  const linked = id => {
    const out = new Set();
    shared.forEach(n => { if (own.get(n.id).has(id)) own.get(n.id).forEach(x => out.add(x)); });
    g.edges.forEach(e => { if (e.rel === 'related'){ if (e.a === id) out.add(e.b); if (e.b === id) out.add(e.a); } });
    out.delete(id); return [...out].filter(x => centre.has(x));
  };
  const fits = (x, z, R) => placed.every(p => Math.hypot(p.x - x, p.z - z) >= p.R + R + GAP);
  incs.forEach((n, k) => {
    const R = geo.get(n.id).R; let x = 0, z = 0;
    if (k > 0){
      const ps = linked(n.id), aim = ps.length ? {x:ps.reduce((s, p) => s + centre.get(p).x, 0) / ps.length, z:ps.reduce((s, p) => s + centre.get(p).z, 0) / ps.length} : {x:0, z:0};
      for (let s = 1; s < 6000; s++){ const a = s * 2.39996, d = 1.9 * Math.sqrt(s); x = aim.x + Math.cos(a) * d; z = aim.z + Math.sin(a) * d; if (fits(x, z, R)) break; }
    }
    centre.set(n.id, {x, z}); placed.push({x, z, R});
  });
  // Targets
  incs.forEach(n => {
    const c = centre.get(n.id), gm = geo.get(n.id), turn = rmHash01(n.id) * Math.PI * 2;
    target.set(n.id, {x:c.x, y:RM3_TIER.incident, z:c.z});
    gm.al.forEach((m, k) => { const a = turn + (k / gm.al.length) * Math.PI * 2; target.set(m.id, {x:c.x + Math.cos(a) * gm.r1, y:RM3_TIER.alert + (k % 2) * .5, z:c.z + Math.sin(a) * gm.r1}); });
    gm.ot.forEach((m, k) => { const a = turn + .35 + (k / gm.ot.length) * Math.PI * 2; target.set(m.id, {x:c.x + Math.cos(a) * gm.r2, y:RM3_TIER[m.type] ?? 5, z:c.z + Math.sin(a) * gm.r2}); });
  });
  shared.forEach(n => {
    const cs = [...own.get(n.id)].map(id => centre.get(id)).filter(Boolean), j = rmHash01(n.id) * Math.PI * 2;
    target.set(n.id, {x:cs.reduce((s, c) => s + c.x, 0) / cs.length + Math.cos(j) * 1.2, y:BRIDGE_Y + (RM3_TIER[n.type] || 5) * .25, z:cs.reduce((s, c) => s + c.z, 0) / cs.length + Math.sin(j) * 1.2});
  });
  if (loose.length){
    const maxX = Math.max(0, ...placed.map(p => p.x + p.R)), r = Math.max(4, loose.length * 2.4 / (2 * Math.PI));
    loose.forEach((n, k) => { const a = (k / loose.length) * Math.PI * 2; target.set(n.id, {x:maxX + r + GAP + Math.cos(a) * r, y:RM3_TIER[n.type] ?? 5, z:Math.sin(a) * r}); });
  }
  target.forEach((t, id) => { const f = o.fixed.get(id); pos.set(id, f ? {x:f.x, y:f.y, z:f.z} : {...t}); });
  // Relaxation: nothing closer than the two sizes plus a margin; gently back towards the target
  const ids = [...pos.keys()];
  for (let it = 0; it < 70; it++){
    let moved = false;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++){
      const a = pos.get(ids[i]), b = pos.get(ids[j]), min = size.get(ids[i]) + size.get(ids[j]) + 1.1;
      let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz);
      if (d >= min) continue;
      moved = true;
      if (d < 1e-6){ const t = rmHash01(ids[i] + ids[j]) * Math.PI * 2; dx = Math.cos(t); dy = 0; dz = Math.sin(t); } else { dx /= d; dy /= d; dz /= d; }
      const fa = o.fixed.has(ids[i]), fb = o.fixed.has(ids[j]), push = (min - d) / (fa || fb ? 1 : 2);
      if (!fa){ a.x -= dx * push; a.y -= dy * push * .4; a.z -= dz * push; }
      if (!fb){ b.x += dx * push; b.y += dy * push * .4; b.z += dz * push; }
    }
    ids.forEach(id => { if (o.fixed.has(id)) return; const p = pos.get(id), t = target.get(id); p.x += (t.x - p.x) * .04; p.y += (t.y - p.y) * .08; p.z += (t.z - p.z) * .04; });
    if (!moved && it > 4) break;
  }
  ids.forEach(id => { const p = pos.get(id); p.y = Math.max(size.get(id) + .2, p.y); });
  const clusters = incs.map(n => {
    const c = pos.get(n.id), ms = members.get(n.id);
    const r = Math.max(3, ...ms.map(m => { const p = pos.get(m.id); return Math.hypot(p.x - c.x, p.z - c.z) + size.get(m.id) + 1.4; }));
    return {id:n.id, x:c.x, z:c.z, r, members:ms.map(m => m.id)};
  });
  return {pos, size, clusters, owners:own, degree};
}

// A curved connection between two points: the control point is lifted and bent sideways (deterministic per link)
export function rm3Curve(a, b, id){
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, b.y - a.y, dz) || 1, side = rmHash01(id) < .5 ? -1 : 1, flat = Math.hypot(dx, dz) || 1;
  const bend = Math.min(3.5, Math.max(.6, len * .14)) * side;
  return {x:(a.x + b.x) / 2 - dz / flat * bend, y:(a.y + b.y) / 2 + Math.min(4, len * .12), z:(a.z + b.z) / 2 + dx / flat * bend};
}
// The point at t (0..1) on the quadratic curve a → c → b
export const rm3At = (a, c, b, t) => { const u = 1 - t; return {x:u * u * a.x + 2 * u * t * c.x + t * t * b.x, y:u * u * a.y + 2 * u * t * c.y + t * t * b.y, z:u * u * a.z + 2 * u * t * c.z + t * t * b.z}; };
