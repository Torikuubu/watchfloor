/* =========================================================
   Floor: 3D room (three.js r128)
   A 30 x 20 m SOC: tiered operations floor facing a video wall, raised
   command desk, threat intelligence pod, incident response room,
   briefing room and equipment room. Walls hide when the camera is
   behind them (dollhouse view). Falls back to the 2D plan without WebGL.
   ========================================================= */
const F3 = {ready:false, running:false, desks:{}, failed:false, leds:[], zoneHits:[]};
function isDark(){
  const t = document.documentElement.getAttribute('data-theme');
  if (t === 'dark') return true; if (t === 'light') return false;
  return !matchMedia('(prefers-color-scheme: light)').matches;
}
function canvasTex(w, h, draw){
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
  return t;
}
function liveCanvas(w, h){
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
  return {c, t, g:c.getContext('2d')};
}
function init3D(){
  if (F3.ready) return true;
  const host = $('#floor3d');
  if (F3.failed) return false;
  const fallback = msg => { F3.failed = true; floorMode = '2d'; setTimeout(() => { if (current === 'floor') renderFloor(); toast('Showing the 2D plan', '3D is not available in this browser.', 'var(--med)'); }, 0); host.innerHTML = `<div class="fallback"><div>${msg}<br><button class="btn sm" style="margin-top:10px" data-fallback2d>Switch to the 2D plan</button></div></div>`; $('[data-fallback2d]', host).addEventListener('click', () => { floorMode = '2d'; renderFloor(); }); return false; };
  if (!window.THREE || !THREE.OrbitControls) return fallback('<b>The 3D view could not load.</b><br>Your network blocked the 3D library.');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({antialias:true, powerPreference:'high-performance'}); }
  catch(e){ return fallback('<b>3D is not available in this browser.</b><br>WebGL is turned off or unsupported.'); }
  F3.renderer = renderer;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = prefs.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.appendChild(renderer.domElement);

  const scene = F3.scene = new THREE.Scene();
  const camera = F3.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 260);
  F3.home = {pos:new THREE.Vector3(0, 17, 24), target:new THREE.Vector3(0, 0.4, -0.5)};
  camera.position.copy(F3.home.pos);
  const controls = F3.controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.target.copy(F3.home.target);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 3; controls.maxDistance = 55;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.autoRotateSpeed = 0.5;
  controls.addEventListener('start', () => { F3.fly = null; });
  controls.addEventListener('change', () => {
    const tg = controls.target;
    tg.x = Math.max(ROOM.x1, Math.min(ROOM.x2, tg.x)); tg.z = Math.max(ROOM.z1, Math.min(ROOM.z2, tg.z)); tg.y = Math.max(0, Math.min(3, tg.y));
    F3.dirty = true;
  });
  if (typeof controls.listenToKeyEvents === 'function'){ renderer.domElement.tabIndex = 0; renderer.domElement.setAttribute('aria-label', '3D floor. Arrow keys pan the view.'); controls.listenToKeyEvents(renderer.domElement); }
  // The shadow map is static: redraw it only when the scene changes
  renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
  // If the graphics context is lost (GPU reset, sleep), fall back to the 2D plan instead of a blank canvas
  renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); stop3D(true); F3.ready = false; F3.failed = true; floorMode = '2d'; toast('3D view stopped', 'The graphics context was lost, so the floor switched to the 2D plan.', 'var(--med)'); if (current === 'floor') renderFloor(); });

  // Lights: soft sky fill, one shadow-casting key light, cool video-wall spill, zone accents
  scene.add(new THREE.HemisphereLight(0xdfe7ff, 0x2a2f3a, 0.55));
  const sun = F3.sun = new THREE.DirectionalLight(0xfff4e6, 0.8);
  sun.position.set(9, 20, 12); sun.castShadow = prefs.shadows;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {left:-20, right:20, top:14, bottom:-14, near:1, far:60});
  sun.shadow.bias = -0.0004; sun.shadow.radius = 3;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9fb7ff, 0.22); fill.position.set(-10, 12, -8); scene.add(fill);
  const wallSpill = new THREE.PointLight(0x7aa2ff, 0.9, 16, 2); wallSpill.position.set(0, 2.4, -8.4); scene.add(wallSpill);
  const rackGlow = new THREE.PointLight(0x5aa0ff, 0.7, 7, 2); rackGlow.position.set(12.3, 2.6, 6.2); scene.add(rackGlow);
  const irGlow = new THREE.PointLight(0xffd2a0, 0.45, 7, 2); irGlow.position.set(12.3, 2.6, -6.6); scene.add(irGlow);

  buildRoom();
  rebuildFloor3D();
  applySceneTheme();

  // Picking: desks first, then zone floors
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  let down = null;
  const pickAt = (cx, cy) => {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const d = ray.intersectObjects(F3.hitboxes, false)[0];
    if (d) return {desk:d.object.userData.desk};
    const z = ray.intersectObjects(F3.zoneHits, false)[0];
    return z ? {zone:z.object.userData.zone} : null;
  };
  renderer.domElement.addEventListener('pointerdown', e => { down = {x:e.clientX, y:e.clientY}; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!down) return; const moved = Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y); down = null;
    if (moved >= 6 || e.button !== 0) return;
    const p = pickAt(e.clientX, e.clientY);
    if (p && p.desk) selectDesk(p.desk, true);
    else if (p && p.zone) selectZone(p.zone, false);
    else selectDesk(null);
  });
  renderer.domElement.addEventListener('pointermove', e => {
    if (down) return;
    const p = pickAt(e.clientX, e.clientY), d = p && p.desk;
    if (d !== F3.hover){ F3.hover = d; updateLabelsClass(); }
    renderer.domElement.style.cursor = p ? 'pointer' : 'grab';
    if (d) showTipAt(e.clientX, e.clientY, deskTip(d));
    else if (p && p.zone) showTipAt(e.clientX, e.clientY, `${zoneById[p.zone].name}\nClick to inspect this zone`);
    else if (!tipFor) hideTip();
  });
  renderer.domElement.addEventListener('pointerleave', () => { F3.hover = null; hideTip(); updateLabelsClass(); });

  const ro = new ResizeObserver(() => resize3D()); ro.observe(host);
  resize3D();
  F3.ready = true;
  updateFloor3D();
  updateSelection3D();
  if (F3.pendingFly){ flyToDesk(F3.pendingFly, true); F3.pendingFly = null; }
  if (F3.pendingZone){ flyToZone(F3.pendingZone, true); F3.pendingZone = null; }
  return true;
}
function resize3D(){
  const host = $('#floor3d'); const w = host.clientWidth, h = host.clientHeight;
  if (!w || !h) return;
  F3.renderer.setSize(w, h, false);
  F3.renderer.domElement.style.width = '100%'; F3.renderer.domElement.style.height = '100%';
  F3.camera.aspect = w / h; F3.camera.updateProjectionMatrix();
  F3.dirty = true;
}
function applySceneTheme(){
  // the relationship map draws its own scene and chrome per theme
  if (typeof current !== 'undefined' && current === 'relmap' && typeof renderRelMap === 'function') renderRelMap();
  if (!F3.scene) return;
  const bg = isDark() ? 0x0A0E15 : 0xDDE3EC;
  F3.scene.background = new THREE.Color(bg);
  F3.scene.fog = new THREE.Fog(bg, 50, 100);
}
function applyShadows(){
  if (!F3.renderer) return;
  F3.renderer.shadowMap.enabled = prefs.shadows; F3.sun.castShadow = prefs.shadows; F3.renderer.shadowMap.needsUpdate = true; F3.dirty = true;
  F3.scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.needsUpdate = true); });
}
function mesh(geo, mat, x, y, z, opt){
  const m = new THREE.Mesh(geo, mat); m.position.set(x || 0, y || 0, z || 0);
  if (!opt || opt.cast !== false) m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/* ---------- materials and textures */
const MAT = {};
function screenTex(draw){ return new THREE.MeshBasicMaterial({map:canvasTex(256, 150, draw), toneMapped:false}); }
function mats(){
  if (MAT.ready) return MAT;
  const std = (color, rough, metal) => new THREE.MeshStandardMaterial({color, roughness:rough ?? .7, metalness:metal ?? 0});
  Object.assign(MAT, {
    ready:true,
    deskTop: std(0xD4CEC4, .5), deskFrame: std(0x2C3038, .45, .5), deskPanel: std(0x39404F, .92),
    monitor: std(0x14161B, .4, .25), keyboard: std(0x24272E, .6), chair: std(0x1D2027, .85), chairMesh: std(0x2C313B, .95),
    metal: std(0x9AA1AC, .3, .8), alu: std(0xB8BEC8, .35, .7), pants: std(0x262A33, .85),
    wall: std(0x1B2029, .92), wallTrim: std(0x11141A, .8), acoustic: std(0x2E3646, 1), acousticAlt: std(0x34405A, 1),
    riser: std(0x161A22, .8), platform: std(0x141820, .75),
    glass: new THREE.MeshStandardMaterial({color:0xA9C4F5, roughness:.05, metalness:.1, transparent:true, opacity:.13, depthWrite:false}),
    frosted: new THREE.MeshStandardMaterial({color:0xDCE6F7, roughness:.6, transparent:true, opacity:.35, depthWrite:false}),
    wood: std(0x8A6A4A, .55), woodFloor: std(0x6E5640, .7), sofa: std(0x44506A, .95), pot: std(0xE4DED3, .7),
    leaf: new THREE.MeshStandardMaterial({color:0x2F6B3A, roughness:.8, flatShading:true}), soil: std(0x3B2A1E, 1),
    whiteboard: std(0xF2F4F7, .3), rack: std(0x15181E, .5, .6), rackDoor: std(0x1E232C, .6, .5), tray: std(0x5A6170, .4, .7),
    offScreen: new THREE.MeshBasicMaterial({color:0x07090D}),
    strip: new THREE.MeshBasicMaterial({color:0x7AA2FF, toneMapped:false}), ceilingLight: new THREE.MeshBasicMaterial({color:0xF4F7FF, toneMapped:false}),
  });
  MAT.radial = canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w/2, h/2, 0, w/2, h/2, w/2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.35, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  // Active screens: a dashboard tinted by the analyst's work state
  MAT.screens = {};
  Object.keys(STATE).forEach(k => {
    const col = STATE[k].hex;
    MAT.screens[k] = screenTex((g, w, h) => {
      g.fillStyle = '#0B1220'; g.fillRect(0, 0, w, h);
      g.fillStyle = col; g.fillRect(0, 0, w, 12);
      g.globalAlpha = .9; g.fillStyle = '#1C2A44'; g.fillRect(10, 22, 70, h - 32);
      for (let r = 0; r < 8; r++){ g.fillStyle = r === 1 ? col : '#2A3B5C'; g.fillRect(92, 24 + r*14, 80 + ((r*37) % 70), 7); }
      g.fillStyle = col; g.globalAlpha = .55;
      for (let b = 0; b < 8; b++){ const bh = 10 + ((b*29) % 34); g.fillRect(14 + b*8, h - 14 - bh, 5, bh); }
    });
  });
  // Workstation-state screens
  MAT.ws = {
    idle: screenTex((g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#0A1424'); gr.addColorStop(1, '#14223A'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(122,162,255,.35)'; g.font = '600 18px sans-serif'; g.textAlign = 'center'; g.fillText('Watchfloor', w/2, h/2 + 6); }),
    locked: screenTex((g, w, h) => { g.fillStyle = '#121327'; g.fillRect(0, 0, w, h); g.strokeStyle = '#9085e9'; g.lineWidth = 5; g.beginPath(); g.arc(w/2, h/2 - 10, 14, Math.PI, 0); g.stroke(); g.fillStyle = '#9085e9'; g.fillRect(w/2 - 20, h/2 - 10, 40, 30); g.fillStyle = '#C9C6F5'; g.font = '600 13px sans-serif'; g.textAlign = 'center'; g.fillText('Locked', w/2, h - 18); }),
    disconnected: screenTex((g, w, h) => { g.fillStyle = '#050608'; g.fillRect(0, 0, w, h); g.fillStyle = '#FF4D5E'; g.font = '700 20px monospace'; g.textAlign = 'center'; g.fillText('NO SIGNAL', w/2, h/2 + 7); }),
  };
  // Rack front: 1U units with vents
  MAT.rackFront = new THREE.MeshStandardMaterial({roughness:.6, metalness:.4, map:canvasTex(128, 384, (g, w, h) => {
    g.fillStyle = '#12151B'; g.fillRect(0, 0, w, h);
    for (let u = 0; u < 42; u++){ const y = 6 + u * 9; if (u % 7 === 6) continue; g.fillStyle = u % 3 ? '#1F2530' : '#262D3A'; g.fillRect(8, y, w - 16, 7); g.fillStyle = '#0B0D11'; for (let v = 0; v < 10; v++) g.fillRect(14 + v * 9, y + 2, 5, 3); }
  })});
  return MAT;
}

/* ---------- room */
function floorTex(base, grout, tiles, noise){
  return canvasTex(512, 512, (g, w, h) => {
    const t = w / tiles;
    for (let i = 0; i < tiles; i++) for (let j = 0; j < tiles; j++){
      const v = base + Math.floor(Math.random() * 8);
      g.fillStyle = `rgb(${v - 4},${v},${v + 12})`; g.fillRect(i * t, j * t, t, t);
      if (noise){ g.globalAlpha = .08; g.fillStyle = '#000'; for (let s = 0; s < t; s += 4){ if ((i + j) % 2) g.fillRect(i * t + s, j * t, 2, t); else g.fillRect(i * t, j * t + s, t, 2); } g.globalAlpha = 1; }
    }
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let p = 0; p < d.length; p += 4){ const n = (Math.random() - .5) * (noise ? 18 : 6); d[p] += n; d[p+1] += n; d[p+2] += n; }
    g.putImageData(img, 0, 0);
    g.strokeStyle = grout; g.lineWidth = 2;
    for (let k = 0; k <= tiles; k++){ g.beginPath(); g.moveTo(k * t, 0); g.lineTo(k * t, h); g.stroke(); g.beginPath(); g.moveTo(0, k * t); g.lineTo(w, k * t); g.stroke(); }
  });
}
function plane(w, d, mat, x, y, z){ const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true; return m; }
// Glass partition from (x1,z1) to (x2,z2) with aluminium posts; door = [from, to] along the run, left open
function partition(x1, z1, x2, z2, door, solidBand){
  const M = mats(), g = new THREE.Group(), H = 2.9;
  const len = Math.hypot(x2 - x1, z2 - z1), ang = Math.atan2(z2 - z1, x2 - x1);
  g.position.set(x1, 0, z1); g.rotation.y = -ang;
  const segs = [];
  if (door){ if (door[0] > 0) segs.push([0, door[0]]); if (door[1] < len) segs.push([door[1], len]); } else segs.push([0, len]);
  segs.forEach(([a, b]) => {
    const w = b - a, cx = (a + b) / 2;
    if (solidBand){ g.add(mesh(new THREE.BoxGeometry(w, 1.0, .12), M.wall, cx, .5, 0, {cast:false})); }
    const glass = new THREE.Mesh(new THREE.BoxGeometry(w, solidBand ? H - 1.0 : H, .03), M.glass); glass.position.set(cx, solidBand ? 1.0 + (H - 1.0) / 2 : H / 2, 0); g.add(glass);
    if (!solidBand){ const band = new THREE.Mesh(new THREE.BoxGeometry(w, .12, .035), M.frosted); band.position.set(cx, 1.15, 0); g.add(band); }
    for (let p = a; p <= b + .01; p += Math.max(1.2, w / Math.ceil(w / 1.6))) g.add(mesh(new THREE.BoxGeometry(.05, H, .07), M.alu, Math.min(p, b), H / 2, 0, {cast:false}));
    g.add(mesh(new THREE.BoxGeometry(w, .06, .08), M.alu, cx, H, 0, {cast:false}));
  });
  if (door) g.add(mesh(new THREE.BoxGeometry(door[1] - door[0], .2, .08), M.alu, (door[0] + door[1]) / 2, H - .1, 0, {cast:false}));
  F3.scene.add(g);
  return g;
}
function buildRoom(){
  const M = mats(), scene = F3.scene, W = ROOM.x2 - ROOM.x1, D = ROOM.z2 - ROOM.z1, H = ROOM.h;
  // Floors: carpet tiles everywhere, raised-floor tiles in the equipment room, timber in the briefing room
  const carpet = floorTex(46, 'rgba(0,0,0,.35)', 4, true); carpet.wrapS = carpet.wrapT = THREE.RepeatWrapping; carpet.repeat.set(W / 2.4, D / 2.4);
  scene.add(plane(W, D, new THREE.MeshStandardMaterial({map:carpet, roughness:.97}), 0, 0, 0));
  const raised = floorTex(78, 'rgba(20,25,35,.8)', 4, false); raised.wrapS = raised.wrapT = THREE.RepeatWrapping; raised.repeat.set(5.4 / 2.4, 6.4 / 2.4);
  scene.add(plane(5.4, 6.4, new THREE.MeshStandardMaterial({map:raised, roughness:.6, metalness:.2}), 12.3, .006, 6.8));
  scene.add(plane(5.4, 6.4, M.woodFloor, -12.3, .006, 6.8));
  const ground = plane(120, 120, new THREE.MeshStandardMaterial({color:0x1A1F29, roughness:1}), 0, -0.02, 0); scene.add(ground); F3.ground = ground;

  // Outer walls (hidden when the camera is behind them)
  const wall = (w, d, x, z, h) => { const m = mesh(new THREE.BoxGeometry(w, h || H, d), M.wall, x, (h || H) / 2, z, {cast:false}); scene.add(m); return m; };
  F3.walls = {
    back:[wall(W + .4, .2, 0, ROOM.z1 - .1)],
    left:[wall(.2, D + .4, ROOM.x1 - .1, 0)],
    right:[wall(.2, D + .4, ROOM.x2 + .1, 0)],
    front:[wall(13.6, .2, -8.4, ROOM.z2 + .1), wall(13.6, .2, 8.4, ROOM.z2 + .1), (() => { const m = mesh(new THREE.BoxGeometry(3.2, .8, .2), M.wall, 0, H - .4, ROOM.z2 + .1, {cast:false}); scene.add(m); return m; })()],
  };
  [[W, 0, ROOM.z1 + .06], [W, 0, ROOM.z2 - .06]].forEach(([w, x, z]) => scene.add(mesh(new THREE.BoxGeometry(w, .12, .1), M.wallTrim, x, .06, z, {cast:false})));
  // Acoustic panels either side of the video wall
  [-1, 1].forEach(s => { for (let k = 0; k < 4; k++){ const p = mesh(new THREE.BoxGeometry(.9, 2.2, .06), k % 2 ? M.acousticAlt : M.acoustic, s * (8.9 + k * 1.0), 1.7, ROOM.z1 + .04, {cast:false}); scene.add(p); F3.walls.back.push(p); } });

  // Video wall: 4 x 2 panels with bezels, drawn live
  const vw = new THREE.Group(); vw.position.set(0, 2.05, ROOM.z1 + .05); scene.add(vw);
  vw.add(mesh(new THREE.BoxGeometry(14.4, 3.4, .1), M.monitor, 0, 0, 0, {cast:false}));
  const wallC = liveCanvas(2880, 640); F3.wallCanvas = wallC.c; F3.wallTex = wallC.t;
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(14, 3.1), new THREE.MeshBasicMaterial({map:F3.wallTex, toneMapped:false})); scr.position.z = .055; vw.add(scr);
  F3.walls.back.push(vw);

  // Ceiling light strips over the operations floor
  F3.ceiling = [-5.4, -1.8, 1.8].map(z => { const m = mesh(new THREE.BoxGeometry(15, .05, .14), M.ceilingLight, 0, 3.25, z, {cast:false}); scene.add(m); return m; });

  // Tiered risers for rows B and C, with lit front edges
  scene.add(mesh(new THREE.BoxGeometry(18.4, .2, 5.5), M.riser, 0, .1, .45));
  scene.add(mesh(new THREE.BoxGeometry(18.4, .2, 2.5), M.riser, 0, .3, 1.95));
  [[-2.3, .2], [.7, .4]].forEach(([z, y]) => scene.add(mesh(new THREE.BoxGeometry(18.4, .025, .03), M.strip, 0, y - .02, z - .005, {cast:false})));
  // Command platform
  scene.add(mesh(new THREE.BoxGeometry(6, .5, 3), M.platform, 0, .25, 5.9));
  scene.add(mesh(new THREE.BoxGeometry(6, .025, .03), M.strip, 0, .48, 4.395, {cast:false}));
  scene.add(mesh(new THREE.BoxGeometry(1.4, .25, .4), M.platform, 0, .125, 4.2));

  // Threat intelligence pod (north-west): partitions, two wall screens, whiteboard
  partition(-9.6, -10, -9.6, -3.2, null);
  partition(-15, -3.2, -9.6, -3.2, [2.2, 3.4]);
  F3.intelScreens = [-13.3, -11.1].map(x => {
    const c = liveCanvas(512, 288);
    const fr = mesh(new THREE.BoxGeometry(1.75, 1.0, .06), M.monitor, x, 1.95, ROOM.z1 + .05, {cast:false}); scene.add(fr); F3.walls.back.push(fr);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(1.65, .93), new THREE.MeshBasicMaterial({map:c.t, toneMapped:false})); s.position.set(x, 1.95, ROOM.z1 + .085); scene.add(s); F3.walls.back.push(s);
    return c;
  });
  const wb = mesh(new THREE.BoxGeometry(.05, 1.2, 2.6), M.whiteboard, ROOM.x1 + .04, 1.55, -6.6, {cast:false}); scene.add(wb); F3.walls.left.push(wb);

  // Incident response room (north-east): glass room, oval table, six chairs, wall screen
  partition(9.6, -10, 9.6, -3.2, [4.6, 5.8]);
  partition(9.6, -3.2, 15, -3.2, null);
  const ir = new THREE.Group(); ir.position.set(12.3, 0, -6.6); scene.add(ir);
  const tbl = mesh(new THREE.CylinderGeometry(1.5, 1.5, .05, 48), M.wood, 0, .74, 0); tbl.scale.z = .45; ir.add(tbl);
  ir.add(mesh(new THREE.CylinderGeometry(.1, .25, .72, 14), M.deskFrame, 0, .36, 0));
  [-0.9, 0, 0.9].forEach(x => [-.95, .95].forEach(z => { const c = buildChair(); c.position.set(x, 0, z); c.rotation.y = z > 0 ? 0 : Math.PI; ir.add(c); }));
  F3.irScreen = liveCanvas(512, 288);
  const irFrame = mesh(new THREE.BoxGeometry(.06, 1.1, 1.95), M.monitor, ROOM.x2 - .05, 1.8, -6.6, {cast:false}); scene.add(irFrame); F3.walls.right.push(irFrame);
  const irS = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 1.02), new THREE.MeshBasicMaterial({map:F3.irScreen.t, toneMapped:false})); irS.rotation.y = -Math.PI / 2; irS.position.set(ROOM.x2 - .09, 1.8, -6.6); scene.add(irS); F3.walls.right.push(irS);

  // Briefing room (south-west): long table, eight chairs, screen
  partition(-9.6, 3.6, -9.6, 10, [1.0, 2.2]);
  partition(-15, 3.6, -9.6, 3.6, null);
  const br = new THREE.Group(); br.position.set(-12.6, 0, 6.8); scene.add(br);
  br.add(mesh(new THREE.BoxGeometry(1.2, .05, 3.8), M.wood, 0, .74, 0));
  [-1.4, 1.4].forEach(z => br.add(mesh(new THREE.BoxGeometry(.5, .72, .1), M.deskFrame, 0, .36, z)));
  [-1.35, -.45, .45, 1.35].forEach(z => [-1, 1].forEach(s => { const c = buildChair(); c.position.set(s * .95, 0, z); c.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2; br.add(c); }));
  F3.briefScreen = liveCanvas(512, 288);
  const bFrame = mesh(new THREE.BoxGeometry(.06, 1.1, 1.95), M.monitor, ROOM.x1 + .05, 1.8, 6.8, {cast:false}); scene.add(bFrame); F3.walls.left.push(bFrame);
  const bS = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 1.02), new THREE.MeshBasicMaterial({map:F3.briefScreen.t, toneMapped:false})); bS.rotation.y = Math.PI / 2; bS.position.set(ROOM.x1 + .09, 1.8, 6.8); scene.add(bS); F3.walls.left.push(bS);

  // Equipment room (south-east): half-height wall with glass above, five racks, cooling unit, cable tray
  partition(9.6, 3.6, 9.6, 10, [1.0, 2.2], true);
  partition(9.6, 3.6, 15, 3.6, null, true);
  RACKS.forEach((rk, k) => scene.add(buildRack(10.75 + k * .72, 7.9, rk)));
  scene.add(mesh(new THREE.BoxGeometry(.8, 2.0, 1.0), M.alu, 14.4, 1.0, 7.9));
  scene.add(mesh(new THREE.BoxGeometry(4.2, .06, .4), M.tray, 12.2, 2.35, 7.9, {cast:false}));

  // Entrance: sign above the door, lockers, plants
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, .4), new THREE.MeshBasicMaterial({toneMapped:false, map:canvasTex(512, 80, (g, w, h) => { g.fillStyle = '#0E1420'; g.fillRect(0, 0, w, h); g.fillStyle = '#C8D3E8'; g.font = '600 30px sans-serif'; g.textAlign = 'center'; g.fillText('SECURITY OPERATIONS · AUTHORISED STAFF', w/2, 52); })}));
  sign.rotation.y = Math.PI; sign.position.set(0, 3.2, ROOM.z2 - .02); scene.add(sign); F3.walls.front.push(sign);
  for (let k = 0; k < 6; k++){ const l = mesh(new THREE.BoxGeometry(.5, 1.8, .45), M.deskPanel, -7.5 + k * .55, .9, ROOM.z2 - .3); scene.add(l); }
  [[-9.1, 9.3], [9.1, 9.3], [-9.1, -9.3], [9.1, -9.3], [-3.6, 9.3], [3.6, 9.3]].forEach(([x, z]) => scene.add(buildPlant(x, z)));

  // Zone floors you can click, and a highlight outline for the selected zone
  ZONES.forEach(zn => {
    const [x1, z1, x2, z2] = zn.rect;
    const hp = plane(x2 - x1, z2 - z1, new THREE.MeshBasicMaterial({visible:false}), (x1 + x2) / 2, .03, (z1 + z2) / 2);
    hp.userData.zone = zn.id; scene.add(hp); F3.zoneHits.push(hp);
  });
  F3.zoneLine = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({color:0x7AA2FF}));
  F3.zoneLine.visible = false; scene.add(F3.zoneLine);
  drawVideoWall();
}
function buildRack(x, z, rk){
  const M = mats(), g = new THREE.Group(); g.position.set(x, 0, z);
  g.add(mesh(new THREE.BoxGeometry(.62, 2.0, 1.0), M.rack, 0, 1.0, 0));
  const front = new THREE.Mesh(new THREE.PlaneGeometry(.56, 1.92), M.rackFront); front.position.set(0, 1.0, -.505); front.rotation.y = Math.PI; g.add(front);
  for (let k = 0; k < 8; k++){
    const warn = rk.status === 'Warning' && k === 3;
    const mat = new THREE.MeshBasicMaterial({color:0x34D399, toneMapped:false});
    const led = new THREE.Mesh(new THREE.BoxGeometry(.03, .015, .01), mat); led.position.set(-.18 + (k % 2) * .05, .35 + k * .2, -.512); g.add(led);
    F3.leds.push({mat, on:warn ? 0xF5B03C : (k % 3 ? 0x34D399 : 0x5AA0FF), off:0x0B2A1E, phase:Math.random() * 10, speed:warn ? 3 : 4 + Math.random() * 9, duty:warn ? -.2 : .2});
  }
  return g;
}
function buildPlant(x, z){
  const M = mats(), g = new THREE.Group(); g.position.set(x, 0, z);
  g.add(mesh(new THREE.CylinderGeometry(.24, .18, .46, 18), M.pot, 0, .23, 0));
  g.add(mesh(new THREE.CylinderGeometry(.22, .22, .02, 18), M.soil, 0, .45, 0));
  for (let k = 0; k < 7; k++){
    const l = mesh(new THREE.IcosahedronGeometry(.22 + Math.random()*.1, 0), M.leaf, (Math.random()-.5)*.35, .7 + Math.random()*.55, (Math.random()-.5)*.35);
    l.scale.y = 1.4; l.rotation.set(Math.random(), Math.random(), Math.random()); g.add(l);
  }
  return g;
}
// Office chair: five-star base, gas lift, padded seat, mesh back with lumbar curve, headrest, armrests
function buildChair(){
  const M = mats(), c = new THREE.Group();
  for (let k = 0; k < 5; k++){ const leg = mesh(new THREE.BoxGeometry(.3, .03, .045), M.metal, 0, .05, 0, {cast:false}); leg.geometry.translate(.15, 0, 0); leg.rotation.y = k * Math.PI * 2 / 5; c.add(leg); }
  c.add(mesh(new THREE.CylinderGeometry(.028, .028, .34, 10), M.metal, 0, .25, 0, {cast:false}));
  const seat = mesh(new THREE.BoxGeometry(.5, .08, .48), M.chair, 0, .46, 0); c.add(seat);
  c.add(mesh(new THREE.BoxGeometry(.48, .03, .46), M.chairMesh, 0, .51, 0, {cast:false}));
  const lower = mesh(new THREE.BoxGeometry(.46, .3, .05), M.chairMesh, 0, .68, .25); lower.rotation.x = .05; c.add(lower);
  const upper = mesh(new THREE.BoxGeometry(.44, .3, .05), M.chairMesh, 0, .96, .28); upper.rotation.x = .16; c.add(upper);
  c.add(mesh(new THREE.BoxGeometry(.26, .1, .05), M.chair, 0, 1.18, .31, {cast:false}));
  [-.26, .26].forEach(x => { c.add(mesh(new THREE.BoxGeometry(.03, .18, .03), M.chair, x, .58, .04, {cast:false})); c.add(mesh(new THREE.BoxGeometry(.06, .03, .26), M.chair, x, .67, .02, {cast:false})); });
  return c;
}
function limb(a, b, r, mat){
  const dir = new THREE.Vector3().subVectors(b, a), len = dir.length();
  const m = mesh(new THREE.CylinderGeometry(r, r * .9, len, 10), mat);
  m.position.copy(a).add(b).multiplyScalar(.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}
function buildPerson(a){
  const g = new THREE.Group();
  const shirt = new THREE.MeshStandardMaterial({color:a.shirt, roughness:.85});
  const skin = new THREE.MeshStandardMaterial({color:a.skin, roughness:.6});
  const hair = new THREE.MeshStandardMaterial({color:a.hair, roughness:.9});
  const M = mats();
  g.add(mesh(new THREE.BoxGeometry(.34, .14, .44), M.pants, 0, .56, -.02));
  g.add(mesh(new THREE.BoxGeometry(.3, .44, .12), M.pants, 0, .3, -.22));
  g.add(mesh(new THREE.BoxGeometry(.3, .07, .22), M.keyboard, 0, .035, -.28));
  const torso = mesh(new THREE.CylinderGeometry(.15, .17, .5, 18), shirt, 0, .88, .1); torso.rotation.x = -.08; torso.scale.z = .75; g.add(torso);
  const sh = mesh(new THREE.SphereGeometry(.17, 18, 12), shirt, 0, 1.08, .09); sh.scale.set(1.25, .5, .8); g.add(sh);
  g.add(mesh(new THREE.CylinderGeometry(.05, .055, .1, 10), skin, 0, 1.17, .07));
  const head = mesh(new THREE.SphereGeometry(.11, 22, 16), skin, 0, 1.3, .05); head.scale.set(.92, 1.05, 1); g.add(head);
  const hr = mesh(new THREE.SphereGeometry(.118, 22, 16, 0, Math.PI*2, 0, Math.PI*.55), hair, 0, 1.31, .065); hr.rotation.x = .45; g.add(hr);
  [-1, 1].forEach(s => {
    const shoulder = new THREE.Vector3(s*.19, 1.06, .1), elbow = new THREE.Vector3(s*.23, .84, -.04), hand = new THREE.Vector3(s*.13, .79, -.42);
    g.add(limb(shoulder, elbow, .05, shirt));
    g.add(limb(elbow, hand, .04, skin));
    g.add(mesh(new THREE.SphereGeometry(.045, 10, 8), skin, hand.x, hand.y, hand.z - .02));
  });
  if (/L3|Lead/.test(a.tier)){
    const band = mesh(new THREE.TorusGeometry(.125, .012, 8, 24, Math.PI), M.keyboard, 0, 1.31, .05); band.rotation.y = Math.PI/2; g.add(band);
    [-1,1].forEach(s => { const cup = mesh(new THREE.CylinderGeometry(.04, .04, .03, 14), M.keyboard, s*.12, 1.3, .05); cup.rotation.z = Math.PI/2; g.add(cup); });
  }
  return g;
}
// Workstation: desk with modesty and privacy panels, triple monitors on an arm, keyboard, mouse, mug, status light
function buildDesk(d){
  const M = mats(), g = new THREE.Group(), lift = d.lift || 0, w = d.w;
  g.position.set(d.x, lift, d.z);
  g.add(mesh(new THREE.BoxGeometry(w, .04, .84), M.deskTop, 0, .72, 0));
  [-1, 1].forEach(s => g.add(mesh(new THREE.BoxGeometry(.04, .7, .78), M.deskFrame, s*(w/2 - .04), .35, 0)));
  g.add(mesh(new THREE.BoxGeometry(w - .1, .38, .03), M.deskFrame, 0, .46, -.38));
  g.add(mesh(new THREE.BoxGeometry(w, .32, .035), M.deskPanel, 0, .9, -.44));
  // monitor arm: pole + crossbar, three screens angled toward the seat
  g.add(mesh(new THREE.CylinderGeometry(.02, .02, .5, 10), M.alu, 0, .97, -.3, {cast:false}));
  g.add(mesh(new THREE.BoxGeometry(d.lead ? 1.6 : 1.3, .03, .03), M.alu, 0, 1.12, -.3, {cast:false}));
  const screens = [];
  const xs = d.lead ? [-.72, 0, .72] : [-.62, 0, .62];
  xs.forEach((mx, k) => {
    const m = new THREE.Group(); m.position.set(mx, .74, -.24);
    m.rotation.y = k === 0 ? .32 : k === 2 ? -.32 : 0;
    m.add(mesh(new THREE.BoxGeometry(.6, .36, .025), M.monitor, 0, .43, -.02));
    const s = new THREE.Mesh(new THREE.PlaneGeometry(.56, .32), M.offScreen); s.position.set(0, .43, -.006); m.add(s);
    screens.push(s); g.add(m);
  });
  g.add(mesh(new THREE.BoxGeometry(.44, .02, .14), M.keyboard, 0, .75, .14, {cast:false}));
  g.add(mesh(new THREE.BoxGeometry(.06, .025, .1), M.keyboard, .34, .75, .15, {cast:false}));
  g.add(mesh(new THREE.CylinderGeometry(.04, .036, .1, 14), new THREE.MeshStandardMaterial({color:[0xE8E3DA,0xC0392B,0x2E86C1,0x1E8449][Math.floor(Math.random()*4)], roughness:.4}), -w/2 + .25, .79, -.05, {cast:false}));
  // status tower light
  const towerX = w/2 - .12;
  g.add(mesh(new THREE.CylinderGeometry(.012, .012, .44, 8), M.metal, towerX, .96, -.36, {cast:false}));
  const lampMat = new THREE.MeshBasicMaterial({color:0xffffff, toneMapped:false});
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, .12, 18), lampMat); lamp.position.set(towerX, 1.22, -.36); g.add(lamp);
  const haloMat = new THREE.SpriteMaterial({map:MAT.radial, color:0xffffff, transparent:true, blending:THREE.AdditiveBlending, depthWrite:false});
  const halo = new THREE.Sprite(haloMat); halo.position.copy(lamp.position); halo.scale.setScalar(.7); g.add(halo);
  const glowMat = new THREE.MeshBasicMaterial({map:MAT.radial, color:0xffffff, transparent:true, opacity:.45, blending:THREE.AdditiveBlending, depthWrite:false});
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(w + 1.2, 2.4), glowMat); glow.rotation.x = -Math.PI/2; glow.position.set(0, .012, .35); g.add(glow);
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.35, 1.45, 56), new THREE.MeshBasicMaterial({color:0x7AA2FF, transparent:true, opacity:.9, toneMapped:false}));
  ring.rotation.x = -Math.PI/2; ring.position.set(0, .02, .3); ring.scale.set(1 + (w - 2) * .35, 1, 1); ring.visible = false; g.add(ring);
  const chair = buildChair(); chair.position.set(0, 0, .66); g.add(chair);
  let person = null;
  const a = analystAtDesk(d.id);
  if (a){ person = buildPerson(a); person.position.set(0, 0, .62); g.add(person); }
  const hit = new THREE.Mesh(new THREE.BoxGeometry(w + .2, 1.6, 2), new THREE.MeshBasicMaterial({visible:false}));
  hit.position.set(0, .8, .35); hit.userData.desk = d.id; g.add(hit);
  F3.scene.add(g);
  return {group:g, screens, lampMat, haloMat, glowMat, halo, glow, ring, chair, person, hit, phase:Math.random()*Math.PI*2};
}
function rebuildFloor3D(){
  if (!F3.scene) return;
  Object.values(F3.desks).forEach(o => {
    F3.scene.remove(o.group);
    o.group.traverse(m => { if (m.geometry) m.geometry.dispose(); if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach(x => { if (x.map && x.map.isCanvasTexture) x.map.dispose(); x.dispose(); }); });
  });
  F3.desks = {}; F3.hitboxes = [];
  DESKS.forEach(d => { const o = buildDesk(d); F3.desks[d.id] = o; F3.hitboxes.push(o.hit); });
  buildLabels();
  if (F3.ready){ updateFloor3D(); updateSelection3D(); }
}
// The desk light shows either the analyst's work state or the workstation state (Colour by)
function deskColour(d){
  const ws = wsState(d), st = deskState(d);
  return floorColorBy === 'ws' ? {key:'ws:' + ws, hex:WS[ws].hex, css:WS[ws].color, off:ws === 'unassigned', urgent:ws === 'disconnected'}
    : {key:st, hex:STATE[st].hex, css:STATE[st].color, off:st === 'empty', urgent:st === 'critical' || st === 'help'};
}
function updateFloor3D(){
  if (F3.renderer){ F3.renderer.shadowMap.needsUpdate = true; F3.dirty = true; }
  DESKS.forEach(d => {
    const o = F3.desks[d.id]; if (!o) return;
    const a = analystAtDesk(d.id), st = deskState(d), ws = wsState(d), col = deskColour(d);
    const dim = floorFilter !== 'all' && floorFilter !== col.key;
    o.state = st; o.urgent = col.urgent;
    o.lampMat.color.set(col.off ? 0x2A303A : col.hex);
    o.haloMat.color.set(col.hex); o.glowMat.color.set(col.hex);
    o.halo.visible = !col.off && !dim;
    o.glow.visible = !col.off && !dim;
    o.baseGlow = ['available', 'away', 'ws:idle', 'ws:locked'].includes(col.key) ? .28 : .5;
    const scr = ws === 'active' ? MAT.screens[st] : ws === 'idle' ? MAT.ws.idle : ws === 'locked' ? MAT.ws.locked : ws === 'disconnected' ? MAT.ws.disconnected : MAT.offScreen;
    o.screens.forEach(s => s.material = scr);
    if (a && a.presence === 'away'){ o.chair.position.set(.25, 0, .95); o.chair.rotation.y = .7; }
    else if (!a){ o.chair.position.set(0, 0, .5); o.chair.rotation.y = 0; }
    else { o.chair.position.set(0, 0, .66); o.chair.rotation.y = 0; }
    if (o.person) o.person.visible = !!(a && a.presence === 'online');
  });
  updateLabels(true);
  drawVideoWall();
}
function updateSelection3D(){
  Object.entries(F3.desks).forEach(([id, o]) => o.ring.visible = id === selDesk);
  if (F3.zoneLine){
    const z = selZone && zoneById[selZone];
    F3.zoneLine.visible = !!z;
    if (z){ const [x1, z1, x2, z2] = z.rect, y = z.id === 'command' ? .53 : .05; F3.zoneLine.geometry.dispose(); F3.zoneLine.geometry = new THREE.BufferGeometry().setFromPoints([[x1, z1], [x2, z1], [x2, z2], [x1, z2]].map(([x, zz]) => new THREE.Vector3(x, y, zz))); }
  }
  updateLabelsClass();
}
function buildLabels(){
  const host = $('#labels'); if (!host) return;
  host.innerHTML = DESKS.map(d => `<button class="flabel" data-desk="${d.id}"></button>`).join('');
  F3.labelEls = {};
  $$('.flabel', host).forEach(el => F3.labelEls[el.dataset.desk] = el);
  updateLabels(true);
}
function updateLabels(content){
  if (!F3.labelEls) return;
  DESKS.forEach(d => {
    const el = F3.labelEls[d.id]; if (!el) return;
    const a = analystAtDesk(d.id), col = deskColour(d), n = a ? openFor(a.id).length : 0, ws = wsState(d);
    if (content){
      el.style.setProperty('--c', col.css);
      el.innerHTML = `<i></i>${a ? esc(a.name.split(' ')[0]) : d.id}${floorColorBy === 'ws' ? ` <span class="ws">${WS[ws].label}</span>` : n ? `<b>${n}</b>` : ''}`;
      el.setAttribute('aria-label', a ? `${a.name}, desk ${d.id}, ${STATE[deskState(d)].label}, workstation ${WS[ws].label.toLowerCase()}` : `Desk ${d.id}, ${WS[ws].label.toLowerCase()}`);
      el.hidden = !prefs.labels || (!a && selDesk !== d.id && ws !== 'disconnected');
    }
  });
  updateLabelsClass();
}
function updateLabelsClass(){
  if (!F3.labelEls) return;
  DESKS.forEach(d => {
    const el = F3.labelEls[d.id]; if (!el) return;
    el.classList.toggle('sel', d.id === selDesk || d.id === F3.hover);
    el.classList.toggle('dim', floorFilter !== 'all' && floorFilter !== deskColour(d).key);
  });
}
const _v = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
function positionLabels(){
  if (!F3.labelEls || !prefs.labels) return;
  const host = $('#floor3d'); const w = host.clientWidth, h = host.clientHeight;
  DESKS.forEach(d => {
    const el = F3.labelEls[d.id]; if (!el || el.hidden) return;
    _v.set(d.x + d.w/2 - .12, 1.55 + (d.lift || 0), d.z - .36).project(F3.camera);
    if (_v.z > 1){ el.style.visibility = 'hidden'; return; }
    el.style.visibility = '';
    el.style.transform = `translate(${((_v.x + 1) / 2 * w).toFixed(1)}px, ${((1 - _v.y) / 2 * h).toFixed(1)}px) translate(-50%, -100%)`;
  });
}

/* ---------- screens drawn from live (simulated) data */
function drawVideoWall(){
  if (!F3.wallCanvas) return;
  const g = F3.wallCanvas.getContext('2d'), W = F3.wallCanvas.width, H = F3.wallCanvas.height, P = W / 4;
  const open = incidents.filter(isOpen);
  g.fillStyle = '#060A12'; g.fillRect(0, 0, W, H);
  // panel 1: headline counts
  g.fillStyle = '#7AA2FF'; g.font = '600 28px "Space Grotesk", sans-serif'; g.fillText('WATCHFLOOR · ' + prefs.shiftName.toUpperCase() + ' · SIMULATED DATA', 40, 60);
  g.fillStyle = '#5F6B82'; g.font = '500 22px "JetBrains Mono", monospace'; g.fillText(new Date().toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', hour12:!prefs.h24}), 40, 96);
  [['OPEN', open.length, '#E6EBF4'], ['CRITICAL', open.filter(i => i.severity === 'critical').length, '#FF4D5E'], ['PAST SLA', open.filter(slaBreached).length, '#FF8A3D'], ['UNASSIGNED', open.filter(i => !i.assignee).length, '#F2C14E']].forEach(([l, v, c], k) => {
    const x = 40 + (k % 2) * 320, y = 140 + Math.floor(k / 2) * 230;
    g.fillStyle = '#0E1626'; g.fillRect(x, y, 300, 200);
    g.fillStyle = c; g.font = '700 110px "Space Grotesk", sans-serif'; g.fillText(String(v), x + 24, y + 128);
    g.fillStyle = '#8C97AC'; g.font = '600 22px "Inter", sans-serif'; g.fillText(l, x + 26, y + 172);
  });
  // panel 2: sample map of alert sources
  const mx = P;
  g.fillStyle = '#8C97AC'; g.font = '600 22px "Inter", sans-serif'; g.fillText('ALERT SOURCES (SAMPLE)', mx + 30, 60);
  for (let yy = 0; yy < 24; yy++) for (let xx = 0; xx < 46; xx++){
    const nx = xx / 46, ny = yy / 24;
    if (Math.sin(nx * 9.2 + Math.cos(ny * 5.1) * 2) + Math.cos(ny * 7.3 - nx * 3.1) > .55 && ny > .12 && ny < .9){ g.fillStyle = '#1E2C47'; g.beginPath(); g.arc(mx + 40 + xx * 13.8, 110 + yy * 20, 3.6, 0, 7); g.fill(); }
  }
  [[.22,.35,'#FF4D5E'],[.55,.28,'#FF8A3D'],[.71,.55,'#FF4D5E'],[.38,.62,'#F2C14E'],[.83,.4,'#F2C14E']].forEach(([px, py, c]) => {
    const x = mx + 40 + px * 630, y = 110 + py * 480;
    g.fillStyle = c; g.globalAlpha = .25; g.beginPath(); g.arc(x, y, 26, 0, 7); g.fill();
    g.globalAlpha = 1; g.beginPath(); g.arc(x, y, 8, 0, 7); g.fill();
  });
  // panel 3: alerts per hour + latest incidents
  const bx = P * 2;
  g.fillStyle = '#8C97AC'; g.font = '600 22px "Inter", sans-serif'; g.fillText('ALERTS PER HOUR', bx + 30, 60);
  const mxv = Math.max(...hourly);
  hourly.forEach((v, k) => { const bh = v / mxv * 170; g.fillStyle = k === 23 ? '#7AA2FF' : '#2A3B5C'; g.fillRect(bx + 30 + k * 27, 260 - bh, 19, bh); });
  g.fillStyle = '#8C97AC'; g.fillText('LATEST INCIDENTS', bx + 30, 330);
  open.slice().sort((p, q) => q.created - p.created).slice(0, 5).forEach((i, k) => {
    g.fillStyle = {critical:'#FF4D5E', high:'#FF8A3D', medium:'#F2C14E', low:'#62C6EE'}[i.severity]; g.fillRect(bx + 30, 356 + k * 52, 8, 34);
    g.fillStyle = '#E6EBF4'; g.font = '500 22px "Inter", sans-serif'; g.fillText((i.priority + ' ' + i.title).slice(0, 44), bx + 50, 380 + k * 52);
  });
  // panel 4: the floor itself
  const fx = P * 3, sc = stateCounts(), wc = wsCounts();
  g.fillStyle = '#8C97AC'; g.font = '600 22px "Inter", sans-serif'; g.fillText('THE FLOOR', fx + 30, 60);
  STATE_ORDER.filter(s => s !== 'empty').forEach((s, k) => { g.fillStyle = STATE[s].hex; g.beginPath(); g.arc(fx + 44, 112 + k * 46, 10, 0, 7); g.fill(); g.fillStyle = '#E6EBF4'; g.font = '500 24px "Inter", sans-serif'; g.fillText(`${STATE[s].label}`, fx + 66, 120 + k * 46); g.fillText(String(sc[s]), fx + 560, 120 + k * 46); });
  g.fillStyle = '#8C97AC'; g.font = '600 22px "Inter", sans-serif'; g.fillText('WORKSTATIONS', fx + 30, 380);
  WS_ORDER.slice(0, 4).forEach((k, n) => { g.fillStyle = WS[k].hex; g.fillRect(fx + 34, 402 + n * 46, 20, 20); g.fillStyle = '#E6EBF4'; g.font = '500 24px "Inter", sans-serif'; g.fillText(WS[k].label, fx + 66, 420 + n * 46); g.fillText(String(wc[k]), fx + 560, 420 + n * 46); });
  g.fillStyle = '#000'; [P, P * 2, P * 3].forEach(x => g.fillRect(x - 3, 0, 6, H)); g.fillRect(0, H / 2 - 3, W, 6);
  if (F3.wallTex) F3.wallTex.needsUpdate = true;
  drawRoomScreens();
}
function drawRoomScreens(){
  const head = (g, w, title, color) => { g.fillStyle = '#081019'; g.fillRect(0, 0, w, 288); g.fillStyle = color; g.fillRect(0, 0, w, 6); g.fillStyle = '#8C97AC'; g.font = '600 18px "Inter", sans-serif'; g.fillText(title, 20, 38); };
  if (F3.irScreen){
    const {g, t} = F3.irScreen, use = irRoomUse();
    head(g, 512, 'INCIDENT RESPONSE ROOM', use ? '#FF4D5E' : '#34D399');
    g.fillStyle = '#E6EBF4'; g.font = '700 30px "Space Grotesk", sans-serif';
    if (use){ g.fillText(`BRIDGE · ${use.id} · ${use.priority}`, 20, 90); g.font = '500 20px "Inter", sans-serif'; g.fillText(use.title.slice(0, 40), 20, 128); g.fillStyle = '#8C97AC'; g.fillText(`Owner: ${use.assignee ? analystById[use.assignee].name : 'unassigned'}`, 20, 170); g.fillText(`Status: ${STATUS[use.status]} · open ${fmtDur(now() - use.created)}`, 20, 204); }
    else { g.fillText('AVAILABLE', 20, 100); g.font = '500 20px "Inter", sans-serif'; g.fillStyle = '#8C97AC'; g.fillText('No P1 incident needs a bridge', 20, 140); }
    g.fillStyle = '#5F6B82'; g.font = '500 15px "Inter", sans-serif'; g.fillText('Simulated room booking', 20, 268);
    t.needsUpdate = true;
  }
  if (F3.briefScreen){
    const {g, t} = F3.briefScreen;
    head(g, 512, 'BRIEFING ROOM', '#7AA2FF');
    g.fillStyle = '#E6EBF4'; g.font = '700 28px "Space Grotesk", sans-serif'; g.fillText(`Next: ${prefs.shiftName} handover`, 20, 92);
    g.font = '500 22px "Inter", sans-serif'; g.fillText(`at ${shiftWindow('B').slice(-5)}`, 20, 130);
    g.fillStyle = '#8C97AC'; g.font = '500 18px "Inter", sans-serif'; g.fillText(`${incidents.filter(isOpen).length} open incidents to hand over`, 20, 180);
    t.needsUpdate = true;
  }
  (F3.intelScreens || []).forEach((sc, k) => {
    const {g, t} = sc;
    head(g, 512, k ? 'DETECTION GAPS (ILLUSTRATIVE)' : 'THREAT INTEL (SAMPLE)', '#C084FC');
    g.font = '500 19px "Inter", sans-serif';
    if (k === 0){
      const tac = {}; incidents.filter(isOpen).forEach(i => tac[i.tactic] = (tac[i.tactic] || 0) + 1);
      Object.entries(tac).sort((a, b) => b[1] - a[1]).slice(0, 5).forEach(([n, v], r) => { g.fillStyle = '#E6EBF4'; g.fillText(n, 20, 84 + r * 38); g.fillStyle = '#C084FC'; g.fillRect(300, 70 + r * 38, v * 34, 16); });
    } else {
      ATTACK.flatMap(([tc, techs]) => techs.filter(x => !x[2]).map(x => `${x[0]} ${x[1]}`)).slice(0, 5).forEach((s, r) => { g.fillStyle = '#E6EBF4'; g.fillText(s.slice(0, 40), 20, 84 + r * 38); });
    }
    t.needsUpdate = true;
  });
}

/* ---------- camera */
function dolly(f){
  const c = F3.camera, t = F3.controls.target;
  const off = c.position.clone().sub(t);
  const len = Math.min(F3.controls.maxDistance, Math.max(F3.controls.minDistance, off.length() * f));
  flyTo(t.clone().add(off.setLength(len)), t.clone(), .35);
}
function flyTo(pos, target, dur){
  F3.fly = {p0:F3.camera.position.clone(), t0:F3.controls.target.clone(), p1:pos.clone(), t1:target.clone(), start:performance.now(), dur:(dur || .9) * 1000};
}
function flyToDesk(id, instant){
  const d = deskById[id]; if (!d || !F3.camera) return;
  const target = new THREE.Vector3(d.x, .9 + (d.lift || 0), d.z + .2);
  const dir = F3.camera.position.clone().sub(F3.controls.target); dir.y = Math.max(dir.y, 2); dir.setLength(6.5);
  if (dir.z < 1.5) dir.z = 3; // view from behind the analyst so the screens are visible
  dir.setLength(6.5);
  flyTo(target.clone().add(dir), target, instant ? .01 : .9);
}
function flyToZone(id, instant){
  const z = zoneById[id]; if (!z || !F3.camera) return;
  const [cx, cz] = zoneCenter(z), target = new THREE.Vector3(cx, id === 'wall' ? 2 : .6, cz);
  flyTo(target.clone().add(new THREE.Vector3(...z.cam)), target, instant ? .01 : 1.1);
}
function start3D(){
  if (!F3.ready || F3.running) return;
  F3.running = true; F3.dirty = true;
  if (F3.stale){ F3.stale = false; updateFloor3D(); } // data changed while the view was hidden
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const tick = t => {
    if (!F3.running) return;
    F3.raf = requestAnimationFrame(tick);
    if (F3.fly){
      const k = Math.min(1, (performance.now() - F3.fly.start) / F3.fly.dur), e = 1 - Math.pow(1 - k, 3);
      F3.camera.position.lerpVectors(F3.fly.p0, F3.fly.p1, e);
      F3.controls.target.lerpVectors(F3.fly.t0, F3.fly.t1, e);
      if (k >= 1) F3.fly = null;
    }
    F3.controls.autoRotate = (!!prefs.autoRotate || wallOn) && !F3.fly && !reduce.matches;
    const moved = F3.controls.update() || F3.controls.autoRotate;
    // Pulsing desks and rack LEDs only need about 12 frames a second
    const animate = !reduce.matches && t - (F3.lastAnim || 0) > 83;
    if (!moved && !F3.dirty && !animate) return;
    if (animate) F3.lastAnim = t;
    F3.dirty = false;
    const s = t / 1000;
    Object.values(F3.desks).forEach(o => {
      const urgent = prefs.pulse && o.urgent;
      const w = urgent ? (Math.sin(s * 4 + o.phase) + 1) / 2 : .6;
      o.halo.scale.setScalar(urgent ? .55 + w * .55 : .55);
      o.glowMat.opacity = urgent ? .3 + w * .45 : o.baseGlow;
    });
    if (!reduce.matches) F3.leds.forEach(l => l.mat.color.setHex(Math.sin(s * l.speed + l.phase) > l.duty ? l.on : l.off));
    const cp = F3.camera.position;
    F3.walls.back.forEach(m => m.visible = cp.z > ROOM.z1);
    F3.walls.front.forEach(m => m.visible = cp.z < ROOM.z2 && cp.y < 12);
    F3.walls.left.forEach(m => m.visible = cp.x > ROOM.x1);
    F3.walls.right.forEach(m => m.visible = cp.x < ROOM.x2);
    (F3.ceiling || []).forEach(m => m.visible = cp.y < 6); // ceiling lights only make sense from eye level
    F3.renderer.render(F3.scene, F3.camera);
    positionLabels();
  };
  F3.raf = requestAnimationFrame(tick);
}
function stop3D(force){ if (wallOn && !force) return; F3.running = false; if (F3.raf) cancelAnimationFrame(F3.raf); }
document.addEventListener('visibilitychange', () => { if (document.hidden) stop3D(true); else if (wallOn || (current === 'floor' && floorMode === '3d')) start3D(); });
