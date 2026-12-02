/* =========================================================
   Relationship map: 3D investigation space (three.js r128, already loaded for the floor)
   The data, rules and panel come from 34-relations.js and 34b-relmap-view.js; the
   positions from domain/relmap-space.js. This file only draws and handles the canvas:
   - one renderer, kept between clicks (the camera never jumps on a selection),
   - entities with their own shapes, sized by meaning, shadows on a ground plane,
   - curved links styled by status (solid / dashed / dotted amber), arrowheads only
     where the data has a direction, slow pulses only on active or selected links,
   - HTML labels placed without overlaps, hover / select / drag / double-click to expand,
   - light and dark themes; falls back to the 2D map without WebGL.
   ========================================================= */
const R3 = {ready:false, failed:false, ok:null, sig:null, theme:null, g:null, idx:null, L:null, objs:null, raf:0, dirty:true, hover:null, drag:null, fly:null, panelW:0, lastFit:null};
const RM3_COL = {
  dark:{type:{incident:'#f0566a', alert:'#8f9fbd', user:'#3fc795', host:'#5b93ea', ip:'#ea944f', domain:'#9d86f0', hash:'#e66aa9', other:'#94a3b8'},
    sev:{critical:'#f0566a', high:'#f2894a', medium:'#e6bd4c', low:'#5fbde6'}, st:{confirmed:'#93acd4', inferred:'#2fcfbb', suspected:'#f5a524'},
    bg:'#0a111f', ground:'#0d1626', grid:['#1a2740', '#121c30'], shadow:.32, hemi:['#c8d6f0', '#0a111f', .55], key:1.05, fill:.35, ink:'#e3eaf6'},
  light:{type:{incident:'#d93a4c', alert:'#6f7f9c', user:'#13946a', host:'#2f6fd0', ip:'#cf6a1d', domain:'#7656d4', hash:'#c43d8a', other:'#6b7280'},
    sev:{critical:'#d5283c', high:'#d6641a', medium:'#b8860b', low:'#2a8cc0'}, st:{confirmed:'#5a6f94', inferred:'#0d8f82', suspected:'#c27a06'},
    bg:'#eef2f8', ground:'#f6f8fc', grid:['#d3dbe8', '#e3e9f2'], shadow:.16, hemi:['#ffffff', '#c9d3e3', .8], key:.95, fill:.45, ink:'#1c2636'},
};
const rm3Theme = () => isDark() ? 'dark' : 'light';
const rm3Col = n => { const p = RM3_COL[R3.theme || rm3Theme()]; return n.type === 'incident' ? p.sev[n.sev] || p.type.incident : p.type[n.type] || p.type.other; };
const rm3Reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// A design colour (sRGB hex) for the scene, which renders in linear light, so it shows as specified
const rm3C = hex => new THREE.Color(hex).convertSRGBToLinear();

// Whether this browser can show the 3D map (three.js loaded and WebGL available); checked once
function rm3Available(){
  if (R3.failed) return false;
  if (R3.ok === null){
    R3.ok = !!(window.THREE && THREE.OrbitControls) && (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch(e){ return false; } })();
  }
  return R3.ok;
}

function rm3Init(){
  if (R3.ready) return true;
  try {
    const host = R3.host = document.createElement('div'); host.className = 'rm-3d';
    host.setAttribute('role', 'application'); host.setAttribute('aria-label', 'Relationship map in 3D. Drag to rotate, right-drag to pan, scroll to zoom. The table view lists the same relationships.');
    const renderer = R3.renderer = new THREE.WebGLRenderer({antialias:true, powerPreference:'high-performance'});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(renderer.domElement); renderer.domElement.tabIndex = 0;
    R3.labels = document.createElement('div'); R3.labels.className = 'r3-labels'; host.appendChild(R3.labels);
    R3.tip = document.createElement('div'); R3.tip.className = 'r3-tip'; R3.tip.hidden = true; host.appendChild(R3.tip);
    const scene = R3.scene = new THREE.Scene();
    const camera = R3.camera = new THREE.PerspectiveCamera(42, 1, .3, 900);
    camera.position.set(34, 30, 42);
    const controls = R3.controls = new THREE.OrbitControls(camera, renderer.domElement);
    Object.assign(controls, {enableDamping:true, dampingFactor:.09, maxPolarAngle:Math.PI * .47, minDistance:5, maxDistance:420, screenSpacePanning:true, rotateSpeed:.7, zoomSpeed:.9});
    controls.addEventListener('change', () => { R3.dirty = true; });
    controls.addEventListener('start', () => { R3.fly = null; });
    R3.hemi = new THREE.HemisphereLight(); scene.add(R3.hemi);
    const key = R3.key = new THREE.DirectionalLight(0xffffff, 1); key.position.set(30, 60, 24); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -.0006; key.shadow.radius = 4; scene.add(key); scene.add(key.target);
    R3.fillLight = new THREE.DirectionalLight(0xffffff, .3); R3.fillLight.position.set(-40, 25, -30); scene.add(R3.fillLight);
    R3.world = new THREE.Group(); scene.add(R3.world);
    R3.ray = new THREE.Raycaster(); R3.ray.params.Line.threshold = .35;
    R3.geo = {
      incident:new THREE.IcosahedronGeometry(1, 0), alert:new THREE.TetrahedronGeometry(1, 0), host:new THREE.BoxGeometry(1.5, 1.1, 1.5),
      user:new THREE.SphereGeometry(1, 28, 18), ip:new THREE.DodecahedronGeometry(1, 0), domain:new THREE.OctahedronGeometry(1, 0),
      hash:new THREE.CylinderGeometry(.85, .85, .55, 6), other:new THREE.SphereGeometry(.8, 16, 10),
      arrow:new THREE.ConeGeometry(.16, .5, 12), pulse:new THREE.SphereGeometry(.13, 10, 8), ring:new THREE.TorusGeometry(1, .045, 8, 64),
    };
    new ResizeObserver(() => rm3Resize()).observe(host);
    rm3BindPointer();
    R3.ready = true;
    return true;
  } catch(e){
    console.error('Watchfloor: the 3D map could not start', e);
    R3.failed = true; R3.ok = false;
    return false;
  }
}

function rm3Resize(){
  const host = R3.host; if (!host || !host.isConnected) return;
  const W = host.clientWidth, H = host.clientHeight; if (!W || !H) return;
  R3.renderer.setSize(W, H, false);
  R3.camera.aspect = W / H;
  // the details panel covers the right side: shift the picture so its centre is the free area's centre
  if (R3.panelW) R3.camera.setViewOffset(W, H, R3.panelW / 2, 0, W, H); else R3.camera.clearViewOffset();
  R3.camera.updateProjectionMatrix(); R3.dirty = true;
}

/* ---------- Building the scene for a graph */
function rm3Dispose(){
  if (!R3.objs) return;
  R3.world.traverse(o => { if (o.geometry && !Object.values(R3.geo).includes(o.geometry)) o.geometry.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose()); });
  R3.world.clear(); R3.labels.textContent = ''; R3.objs = null;
}
function rm3Build(g){
  rm3Dispose();
  const T = RM3_COL[R3.theme], L = R3.L = rm3Layout(g, {root:g.root, fixed:rm.fixed3});
  const scene = R3.scene;
  scene.background = rm3C(T.bg); scene.fog = new THREE.Fog(rm3C(T.bg), 110, 380);
  R3.hemi.color.copy(rm3C(T.hemi[0])); R3.hemi.groundColor.copy(rm3C(T.hemi[1])); R3.hemi.intensity = T.hemi[2];
  R3.key.intensity = T.key; R3.fillLight.intensity = T.fill;
  const objs = R3.objs = {nodes:new Map(), edges:new Map(), pick:[], edgePick:[], pulses:[], hl:[]};
  // ground: a shadow catcher, a faint grid and a soft disc under each cluster
  const ps = [...L.pos.values()], minX = Math.min(...ps.map(p => p.x)), maxX = Math.max(...ps.map(p => p.x)), minZ = Math.min(...ps.map(p => p.z)), maxZ = Math.max(...ps.map(p => p.z));
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2, span = Math.max(40, maxX - minX, maxZ - minZ) + 40;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 4, span * 4), new THREE.ShadowMaterial({opacity:T.shadow}));
  ground.rotation.x = -Math.PI / 2; ground.position.set(cx, 0, cz); ground.receiveShadow = true; R3.world.add(ground);
  const grid = new THREE.GridHelper(span * 3, Math.round(span * 3 / 4), rm3C(T.grid[0]), rm3C(T.grid[1])); grid.position.set(cx, .01, cz);
  grid.material.transparent = true; grid.material.opacity = R3.theme === 'dark' ? .55 : .7; grid.material.depthWrite = false; R3.world.add(grid);
  const key = R3.key; key.position.set(cx + span * .35, span * .9 + 30, cz + span * .25); key.target.position.set(cx, 0, cz);
  const sc = key.shadow.camera, half = span * .75; Object.assign(sc, {left:-half, right:half, top:half, bottom:-half, near:1, far:span * 3 + 80}); sc.updateProjectionMatrix();
  L.clusters.forEach(c => {
    const n = g.nodes.get(c.id), col = rm3C(rm3Col(n));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(c.r, 72), new THREE.MeshBasicMaterial({color:col, transparent:true, opacity:R3.theme === 'dark' ? .07 : .08, depthWrite:false}));
    disc.rotation.x = -Math.PI / 2; disc.position.set(c.x, .02, c.z); R3.world.add(disc);
    const rim = new THREE.Mesh(new THREE.RingGeometry(c.r - .06, c.r, 96), new THREE.MeshBasicMaterial({color:col, transparent:true, opacity:R3.theme === 'dark' ? .4 : .5, depthWrite:false}));
    rim.rotation.x = -Math.PI / 2; rim.position.set(c.x, .03, c.z); R3.world.add(rim);
    objs.clusters = (objs.clusters || []).concat({id:c.id, disc, rim});
  });
  // entities
  g.nodes.forEach((n, id) => {
    const p = L.pos.get(id), r = L.size.get(id), col = rm3C(rm3Col(n));
    const mat = new THREE.MeshStandardMaterial({color:col, roughness:n.type === 'incident' ? .32 : .5, metalness:n.type === 'incident' ? .18 : .06, flatShading:!['user', 'other'].includes(n.type),
      emissive:col, emissiveIntensity:R3.theme === 'dark' ? .16 : .04, transparent:true, opacity:1});
    const mesh = new THREE.Mesh(R3.geo[n.type] || R3.geo.other, mat);
    mesh.scale.setScalar(r); mesh.position.set(p.x, p.y, p.z); mesh.castShadow = true; mesh.userData.id = id;
    if (n.type === 'alert') mesh.rotation.set(.6, rmHash01(id) * 3, .2);
    const grp = {mesh, mat, extra:[]};
    if (n.type === 'incident'){
      // anchor: a severity ring and a stem down to the cluster floor
      const ring = new THREE.Mesh(R3.geo.ring, new THREE.MeshBasicMaterial({color:col, transparent:true, opacity:.85}));
      ring.scale.setScalar(r * 1.55); ring.rotation.x = Math.PI / 2; ring.position.copy(mesh.position); grp.extra.push(ring);
      const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p.x, .03, p.z), new THREE.Vector3(p.x, p.y - r, p.z)]),
        new THREE.LineDashedMaterial({color:col, dashSize:.35, gapSize:.25, transparent:true, opacity:.55}));
      stem.computeLineDistances(); grp.extra.push(stem);
      grp.open = n.status !== 'resolved' && n.status !== 'false_positive';
    }
    grp.extra.forEach(x => R3.world.add(x)); R3.world.add(mesh);
    objs.nodes.set(id, grp); objs.pick.push(mesh);
    // label
    const el = document.createElement('div'); el.className = `r3-lbl t-${n.type}`; el.dataset.node = id; el.style.setProperty('--c', rm3Col(n));
    el.innerHTML = n.type === 'incident' ? `${rmIconSvg('incident')}<b>${esc(n.key)}</b><span>${esc(rmShort(n.label, 30))}</span>` : `${rmIconSvg(n.type)}<span>${esc(rmLabelText(n))}</span>`;
    R3.labels.appendChild(el); grp.label = el;
  });
  g.edges.forEach(e => rm3Edge(g, e));
  rm3Pulses(g);
}
// A link: curved line (style by status), arrowhead where the data has a direction, an invisible wider tube for picking
function rm3Edge(g, e){
  const L = R3.L, objs = R3.objs, T = RM3_COL[R3.theme];
  const old = objs.edges.get(e.id); if (old) [old.line, old.arrow, old.hit].forEach(x => { if (!x) return; R3.world.remove(x); if (x !== old.arrow) x.geometry.dispose(); x.material.dispose(); });
  const a = L.pos.get(e.a), b = L.pos.get(e.b); if (!a || !b) return;
  const c = rm3Curve(a, b, e.id), len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1, dir = RM_DIRECTED[e.rel];
  const t0 = Math.min(.45, (L.size.get(e.a) + .2) / len), t1 = Math.max(.55, 1 - (L.size.get(e.b) + (dir ? .55 : .2)) / len);
  const pts = []; for (let k = 0; k <= 36; k++){ const q = rm3At(a, c, b, t0 + (t1 - t0) * k / 36); pts.push(new THREE.Vector3(q.x, q.y, q.z)); }
  const col = rm3C(T.st[e.status]);
  const mat = e.status === 'confirmed' ? new THREE.LineBasicMaterial({color:col, transparent:true, opacity:.8})
    : new THREE.LineDashedMaterial({color:col, transparent:true, opacity:.9, dashSize:e.status === 'inferred' ? .55 : .14, gapSize:e.status === 'inferred' ? .35 : .26});
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat); if (e.status !== 'confirmed') line.computeLineDistances();
  line.userData.edge = e.id; R3.world.add(line);
  let arrow = null;
  if (dir){
    const tip = pts[pts.length - 1], prev = pts[pts.length - 3];
    arrow = new THREE.Mesh(R3.geo.arrow, new THREE.MeshBasicMaterial({color:col, transparent:true, opacity:.9}));
    arrow.position.copy(tip).addScaledVector(tip.clone().sub(prev).normalize(), -.2);
    arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tip.clone().sub(prev).normalize()); R3.world.add(arrow);
  }
  objs.edges.set(e.id, {line, mat, arrow, pts, status:e.status, col});
}
// Pulses: on links of open critical or high incidents (active), and on whatever is highlighted; none with reduced motion
function rm3Pulses(g){
  const objs = R3.objs; objs.pulses.forEach(p => { R3.world.remove(p.mesh); p.mesh.material.dispose(); }); objs.pulses = [];
  if (rm3Reduce()) return;
  const sel = rm3Highlight(g), want = [];
  g.edges.forEach(e => {
    const lit = sel && (sel.e1.has(e.id) || sel.pathE.has(e.id) || sel.edge === e.id);
    const active = [e.a, e.b].some(x => { const n = g.nodes.get(x); return n.type === 'incident' && R3.objs.nodes.get(x).open && (n.sev === 'critical' || n.sev === 'high'); }) && e.status === 'confirmed';
    if (lit || (!sel && active)) want.push(e.id);
  });
  want.slice(0, 48).forEach(id => {
    const o = objs.edges.get(id); if (!o) return;
    const mesh = new THREE.Mesh(R3.geo.pulse, new THREE.MeshBasicMaterial({color:o.col.clone().lerp(new THREE.Color(R3.theme === 'dark' ? '#ffffff' : '#000000'), .25), transparent:true, opacity:.95}));
    R3.world.add(mesh); objs.pulses.push({mesh, pts:o.pts, t:rmHash01(id), speed:.16 + rmHash01(id + 'v') * .08});
  });
}

/* ---------- Highlight: the same rules as the 2D map */
function rm3Highlight(g){
  const node = rm.sel && rm.selKind === 'node' && g.nodes.has(rm.sel) ? rm.sel : rm.focus && g.nodes.has(rm.focus) ? rm.focus : null;
  const edge = rm.sel && rm.selKind === 'edge' && g.edges.has(rm.sel) ? rm.sel : null;
  if (!node && !edge && !rm.path) return null;
  const nb = node ? rmNeighbourhood(g, node) : {n1:new Set(), e1:new Set(), n2:new Set(), e2:new Set()};
  const pathE = new Set(rm.path ? rm.path.edges : []), pathN = new Set(rm.path ? rm.path.nodes : []);
  if (edge){ const e = g.edges.get(edge); nb.n1.add(e.a); nb.n1.add(e.b); nb.e1.add(edge); }
  return {node, edge, ...nb, pathE, pathN};
}
function rm3Apply(g, hoverId){
  const objs = R3.objs; if (!objs) return;
  const hl = rm3Highlight(g), hv = hoverId && g.nodes.has(hoverId) ? rmNeighbourhood(g, hoverId) : null;
  const level = id => hl ? (hl.pathN.size ? (hl.pathN.has(id) ? 2 : hl.n1.has(id) ? 1.4 : .14) : hl.n1.has(id) ? 2 : hl.n2.has(id) ? .55 : .14) : hv ? (hv.n1.has(id) ? 2 : .35) : 1;
  objs.nodes.forEach((o, id) => {
    const lv = level(id), base = R3.theme === 'dark' ? .16 : .04;
    o.mat.opacity = Math.min(1, lv); o.mat.emissiveIntensity = lv >= 2 ? base + .22 : base;
    o.mat.depthWrite = lv >= .55; o.extra.forEach(x => { x.material.opacity = Math.min(.85, lv * .6); });
    const sel = hl && (hl.node === id); o.mesh.scale.setScalar(R3.L.size.get(id) * (sel ? 1.18 : 1));
    o.label.classList.toggle('dim', lv < .5); o.label.classList.toggle('lit', lv >= 2); o.label.classList.toggle('sel', !!sel);
  });
  objs.hl.forEach(m => { R3.world.remove(m); m.geometry.dispose(); m.material.dispose(); }); objs.hl = [];
  objs.edges.forEach((o, id) => {
    const lit = hl ? hl.e1.has(id) || hl.pathE.has(id) : hv ? hv.e1.has(id) : false, dim = hl ? !lit && !(hl.e2.has(id) && !hl.pathN.size) : hv ? !lit : false;
    o.mat.opacity = dim ? .07 : lit ? 1 : hl && hl.e2.has(id) ? .45 : .8;
    if (o.arrow) o.arrow.material.opacity = dim ? .08 : .95;
    // a highlighted link gets a solid tube so it reads clearly at any distance (the line keeps its status style)
    if (lit && hl){
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(o.pts), 40, hl.pathE.has(id) || hl.edge === id ? .085 : .05, 6, false),
        new THREE.MeshBasicMaterial({color:o.col, transparent:true, opacity:o.status === 'confirmed' ? .9 : .35}));
      R3.world.add(tube); objs.hl.push(tube);
    }
  });
  (objs.clusters || []).forEach(c => { const lv = level(c.id); c.disc.material.opacity = (R3.theme === 'dark' ? .07 : .08) * (lv < .5 ? .4 : 1); c.rim.material.opacity = (R3.theme === 'dark' ? .4 : .5) * (lv < .5 ? .3 : 1); });
  R3.dirty = true;
}

/* ---------- Called by renderRelMap: put the canvas in the slot and bring it up to date */
function rm3Mount(slot, g, idx, panelW){
  if (!rm3Init()) return false;
  slot.appendChild(R3.host);
  R3.g = g; R3.idx = idx;
  const theme = rm3Theme(), sig = [...g.nodes.keys()].sort().join('|') + '#' + [...g.edges.keys()].sort().join('|');
  const rebuilt = theme !== R3.theme || sig !== R3.sig || !R3.objs;
  if (rebuilt){ R3.theme = theme; R3.sig = sig; rm3Build(g); }
  else rm3Pulses(g);
  R3.panelW = panelW; rm3Resize();
  rm3Apply(g, null);
  if (rm.autoFit || rebuilt && !R3.lastFit){ rm3Frame([...g.nodes.keys()], true); rm.autoFit = false; }
  rm3Loop();
  return true;
}

/* ---------- Camera */
// Frames the given entities, keeping the current viewing direction (a three-quarter view the first time)
function rm3Frame(ids, snap){
  if (!R3.L) return;
  const pts = ids.map(id => R3.L.pos.get(id)).filter(Boolean); if (!pts.length) return;
  const c = new THREE.Vector3(pts.reduce((s, p) => s + p.x, 0) / pts.length, pts.reduce((s, p) => s + p.y, 0) / pts.length, pts.reduce((s, p) => s + p.z, 0) / pts.length);
  const rad = Math.max(6, ...pts.map(p => Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z))) + 3;
  const cam = R3.camera, fov = cam.fov * Math.PI / 180, aspect = Math.max(.5, cam.aspect * (1 - (R3.panelW || 0) / Math.max(1, R3.host.clientWidth)));
  const dist = rad / Math.sin(Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * aspect)) / 2) * (pts.length > 30 ? 1.12 : .86);
  const dirV = R3.lastFit ? cam.position.clone().sub(R3.controls.target).normalize() : new THREE.Vector3(.62, .58, .78).normalize();
  R3.lastFit = true;
  // depth haze in proportion to the picture: the far side recedes, nothing disappears
  if (R3.scene.fog){ R3.scene.fog.near = dist * .75; R3.scene.fog.far = dist * 3.2; }
  rm3FlyTo(c.clone().addScaledVector(dirV, dist), c, snap || rm3Reduce() ? 0 : 650);
}
function rm3FlyTo(pos, target, ms){
  const from = {p:R3.camera.position.clone(), t:R3.controls.target.clone()};
  if (!ms){ R3.camera.position.copy(pos); R3.controls.target.copy(target); R3.controls.update(); R3.dirty = true; R3.fly = null; return; }
  R3.fly = {from, pos, target, t0:performance.now(), ms}; R3.dirty = true; rm3Loop();
}
function rm3Zoom(f){ const c = R3.controls, off = R3.camera.position.clone().sub(c.target); rm3FlyTo(c.target.clone().add(off.multiplyScalar(1 / f)), c.target.clone(), rm3Reduce() ? 0 : 260); }

/* ---------- Frame loop: renders only when something changed, a camera move runs, or pulses are shown */
function rm3Loop(){
  if (R3.raf) return;
  const v = new THREE.Vector3();
  const tick = now => {
    R3.raf = 0;
    if (!R3.host || !R3.host.isConnected || current !== 'relmap' || document.hidden) return;
    if (R3.fly){ const f = R3.fly, k = Math.min(1, (now - f.t0) / f.ms), e = 1 - Math.pow(1 - k, 3);
      R3.camera.position.lerpVectors(f.from.p, f.pos, e); R3.controls.target.lerpVectors(f.from.t, f.target, e); if (k >= 1) R3.fly = null; R3.dirty = true; }
    const damping = R3.controls.update();
    const objs = R3.objs;
    if (objs && objs.pulses.length){ objs.pulses.forEach(p => { p.t = (p.t + p.speed / 60) % 1; const i = p.t * (p.pts.length - 1), k = Math.floor(i), a = p.pts[k], b = p.pts[Math.min(k + 1, p.pts.length - 1)]; p.mesh.position.lerpVectors(a, b, i - k); }); R3.dirty = true; }
    if (objs) objs.nodes.forEach((o, id) => { if (o.open && o.extra[0] && !rm3Reduce()){ o.extra[0].rotation.z += .004; R3.dirty = true; } });
    if (R3.dirty){ R3.dirty = false; R3.renderer.render(R3.scene, R3.camera); rm3Labels(v); }
    R3.raf = requestAnimationFrame(tick);
    void damping;
  };
  R3.raf = requestAnimationFrame(tick);
}
// HTML labels: projected each frame, highest priority first, skipped when they would overlap
function rm3Labels(v){
  const objs = R3.objs; if (!objs) return;
  const W = R3.host.clientWidth, H = R3.host.clientHeight, items = [], dist = R3.camera.position.distanceTo(R3.controls.target);
  objs.nodes.forEach((o, id) => {
    v.copy(o.mesh.position); v.y += R3.L.size.get(id) * 1.25; v.project(R3.camera);
    const x = (v.x + 1) / 2 * W, y = (1 - v.y) / 2 * H, el = o.label;
    if (v.z > 1 || x < -60 || x > W + 60 || y < -20 || y > H + 20){ el.classList.add('off'); return; }
    el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
    const n = R3.g.nodes.get(id), cl = el.classList;
    // how near this entity is to the camera decides how much it may say
    const near = R3.camera.position.distanceTo(o.mesh.position);
    let pri = cl.contains('sel') ? 220 : cl.contains('lit') ? 130 : cl.contains('dim') ? -1
      : n.type === 'incident' ? (o.open ? 95 + (n.sev === 'critical' ? 8 : n.sev === 'high' ? 4 : 0) : near < 70 ? 60 : -1)
      : near > 60 ? -1 : n.type === 'alert' ? 20 : 40;
    cl.toggle('compact', n.type === 'incident' && pri < 130 && (near > 75 || dist > 110));
    items.push({id, pri, near, x, y:y - 10, w:el.offsetWidth || 80, h:22, el});
  });
  // at most 24 labels that are not highlighted, nearest first among equals
  let quiet = 0;
  const show = rmLabelPlan(items.filter(i => i.pri >= 0).sort((a, b) => b.pri - a.pri || a.near - b.near).filter(i => i.pri >= 130 || quiet++ < 24));
  items.forEach(i => i.el.classList.toggle('off', !show.has(i.id)));
}

/* ---------- Pointer: hover, select, drag, double-click */
function rm3Pick(e, withEdges){
  const r = R3.renderer.domElement.getBoundingClientRect(), m = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  R3.ray.setFromCamera(m, R3.camera);
  const hit = R3.ray.intersectObjects(R3.objs ? R3.objs.pick : [], false).find(h => h.object.material.opacity > .3);
  if (hit) return {node:hit.object.userData.id, point:hit.point};
  if (!withEdges || !R3.objs) return null;
  const lines = [...R3.objs.edges.values()].filter(o => o.mat.opacity > .3).map(o => o.line);
  const eh = R3.ray.intersectObjects(lines, false)[0];
  return eh ? {edge:eh.object.userData.edge} : null;
}
function rm3BindPointer(){
  const el = R3.renderer.domElement;
  let down = null;
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !R3.objs) return;
    const h = rm3Pick(e, true); down = {x:e.clientX, y:e.clientY, h, moved:false};
    if (h && h.node){
      // dragging an entity: move it on the plane facing the camera
      R3.controls.enabled = false;
      const n = new THREE.Vector3(); R3.camera.getWorldDirection(n);
      down.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, R3.objs.nodes.get(h.node).mesh.position);
      try { el.setPointerCapture(e.pointerId); } catch(err){}
    }
  });
  el.addEventListener('pointermove', e => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
    if (down && down.plane && down.moved){
      const r = el.getBoundingClientRect(); R3.ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), R3.camera);
      const p = new THREE.Vector3(); if (!R3.ray.ray.intersectPlane(down.plane, p)) return;
      p.y = Math.max(R3.L.size.get(down.h.node) + .2, p.y);
      const id = down.h.node, o = R3.objs.nodes.get(id); o.mesh.position.copy(p); R3.L.pos.set(id, {x:p.x, y:p.y, z:p.z}); rm.fixed3.set(id, {x:p.x, y:p.y, z:p.z});
      if (o.extra[0]) o.extra[0].position.copy(p);
      if (o.extra[1]){ o.extra[1].geometry.setFromPoints([new THREE.Vector3(p.x, .03, p.z), new THREE.Vector3(p.x, p.y - R3.L.size.get(id), p.z)]); o.extra[1].computeLineDistances(); }
      R3.g.edges.forEach(ed => { if (ed.a === id || ed.b === id) rm3Edge(R3.g, ed); });
      R3.dirty = true; el.style.cursor = 'grabbing'; return;
    }
    if (down) return;
    // hover: light up direct connections and show a tooltip
    const h = rm3Pick(e, true), id = h && h.node || null, eid = h && h.edge || null;
    el.style.cursor = id || eid ? 'pointer' : 'grab';
    const tipKey = id || eid;
    if (tipKey !== R3.hover){ R3.hover = tipKey; rm3Apply(R3.g, id);
      if (tipKey){ const t = id ? rm3TipNode(R3.g.nodes.get(id)) : rm3TipEdge(R3.g.edges.get(eid)); R3.tip.innerHTML = t; R3.tip.hidden = false; } else R3.tip.hidden = true; }
    if (!R3.tip.hidden){ const r = R3.host.getBoundingClientRect(); R3.tip.style.transform = `translate(${Math.min(e.clientX - r.left + 14, r.width - 300)}px,${e.clientY - r.top + 16}px)`; }
  });
  const up = e => {
    const d = down; down = null; R3.controls.enabled = true; el.style.cursor = 'grab';
    if (!d) return;
    if (d.moved){ if (d.plane){ R3.g.edges.forEach(ed => { if (ed.a === d.h.node || ed.b === d.h.node) rm3Edge(R3.g, ed); }); rm3Pulses(R3.g); rm3Apply(R3.g, null); } return; }
    R3.tip.hidden = true; R3.hover = null;
    if (d.h && d.h.node){ rm.sel = d.h.node; rm.selKind = 'node'; rm.path = null; rm.panel = true; renderRelMap(); }
    else if (d.h && d.h.edge){ rm.sel = d.h.edge; rm.selKind = 'edge'; rm.path = null; rm.panel = true; renderRelMap(); }
    else if (rm.sel || rm.path){ rm.sel = null; rm.path = null; renderRelMap(); }
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', () => { down = null; R3.controls.enabled = true; });
  el.addEventListener('pointerleave', () => { if (down) return; R3.tip.hidden = true; if (R3.hover){ R3.hover = null; rm3Apply(R3.g, null); } });
  el.addEventListener('dblclick', e => { const h = rm3Pick(e, false); if (!h || !h.node) return; const k = rm.key; rm.expanded[k] = [...new Set((rm.expanded[k] || []).concat(h.node))]; rm.sel = h.node; rm.selKind = 'node'; renderRelMap(); });
  // labels are clickable too (they sit above the canvas)
  R3.labels.addEventListener('click', e => { const l = e.target.closest('.r3-lbl'); if (!l) return; rm.sel = l.dataset.node; rm.selKind = 'node'; rm.path = null; rm.panel = true; renderRelMap(); });
}
const rm3TipNode = n => `<div class="r3-tip-k">${esc(REL_TYPES[n.type])}${n.type === 'incident' ? ' · ' + esc(n.key) : ''}</div><b>${esc(rmShort(n.label, 60))}</b>${n.type === 'incident' ? `<div>${esc(SEV_LABEL[n.sev] || '')} · ${esc(STATUS[n.status] || '')}</div>` : ''}<div class="r3-tip-m">${R3.L.degree.get(n.id) || 0} connection${R3.L.degree.get(n.id) === 1 ? '' : 's'} · click for details</div>`;
const rm3TipEdge = e => `<div class="r3-tip-k">Relationship · ${esc(REL_STATUS[e.status])}</div><b>${esc(REL_KIND[e.rel])}</b><div>${esc(rmShort(e.reason, 140))}</div><div class="r3-tip-m">${whenTxt(e.t)} · click for evidence</div>`;
