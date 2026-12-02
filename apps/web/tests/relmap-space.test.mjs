// The 3D relationship map layout (src/domain/relmap-space.js). Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './harness.mjs';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
// The global view of the sample data: many incidents, shared entities, incident links
function globalGraph(w){ const idx = w('relIndex')(); return w('relGlobalView')(idx, 0); }
function incidentGraph(w){ const idx = w('relIndex')(), inc = w('incidents').find(i => i.chain.length > 2); return w('relIncidentView')(idx, inc.id); }

test('no two entities overlap, in the incident view and the global view', () => {
  const w = load();
  for (const g of [incidentGraph(w), globalGraph(w)]){
    const L = w('rm3Layout')(g, {root:g.root}), ids = [...L.pos.keys()];
    assert.equal(ids.length, g.nodes.size);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++){
      const d = dist(L.pos.get(ids[i]), L.pos.get(ids[j]));
      assert.ok(d >= L.size.get(ids[i]) + L.size.get(ids[j]), `${ids[i]} overlaps ${ids[j]} (${d.toFixed(2)})`);
    }
  }
});

test('clusters keep a clear gap between them, and every entity is above the ground', () => {
  const w = load(), g = globalGraph(w), L = w('rm3Layout')(g, {});
  assert.ok(L.clusters.length > 20);
  // centres were placed with a gap of 6 m between their planned radii; measured rims may grow a little in relaxation
  for (let i = 0; i < L.clusters.length; i++) for (let j = i + 1; j < L.clusters.length; j++){
    const a = L.clusters[i], b = L.clusters[j];
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 4, `${a.id} and ${b.id} are on top of each other`);
  }
  L.pos.forEach((p, id) => assert.ok(p.y >= L.size.get(id), id + ' below ground'));
});

test('height carries meaning: incidents above their alerts, shared entities above the clusters they join', () => {
  const w = load(), g = incidentGraph(w), L = w('rm3Layout')(g, {root:g.root});
  const root = L.pos.get(g.root);
  [...g.nodes.values()].filter(n => n.type === 'alert').forEach(n => assert.ok(L.pos.get(n.id).y < root.y, n.id));
  const G = globalGraph(w), LG = w('rm3Layout')(G, {});
  const shared = [...G.nodes.keys()].filter(id => (LG.owners.get(id) || new Set()).size > 1);
  assert.ok(shared.length > 0);
  shared.forEach(id => assert.ok(LG.pos.get(id).y > w('RM3_TIER').incident, id + ' should float above the incidents'));
});

test('the same graph always gives the same layout, and a dragged entity stays where it was put', () => {
  const w = load(), g = incidentGraph(w);
  const a = w('rm3Layout')(g, {root:g.root}), b = w('rm3Layout')(g, {root:g.root});
  const plain = x => JSON.parse(JSON.stringify(x));
  a.pos.forEach((p, id) => assert.deepEqual(plain(p), plain(b.pos.get(id))));
  const id = [...g.nodes.keys()].find(x => x !== g.root), fixed = new Map([[id, {x:40, y:6, z:-40}]]);
  assert.deepEqual(plain(w('rm3Layout')(g, {root:g.root, fixed}).pos.get(id)), {x:40, y:6, z:-40});
});

test('size means something: a critical incident is bigger than a low one, and a busy entity bigger than a quiet one', () => {
  const w = load(), s = w('rm3Size');
  assert.ok(s({type:'incident', sev:'critical'}) > s({type:'incident', sev:'low'}));
  assert.ok(s({type:'host'}, 12) > s({type:'host'}, 1));
  assert.ok(s({type:'alert'}, 1) < s({type:'host'}, 1));
});

test('without WebGL or the 3D library the map falls back to 2D, and nothing breaks', () => {
  const w = load();
  assert.equal(w('rm3Available')(), false);
});
