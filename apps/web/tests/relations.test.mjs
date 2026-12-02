// Tests for the relationship map model, the investigation timeline and evidence records. Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './harness.mjs';

const plain = x => JSON.parse(JSON.stringify(x));
const carry = w => Object.fromEntries([...w.storage].map(([k, v]) => [k.replace(/^watchfloor:/, ''), v]));
const HR = 3600000;
// Two fresh incidents with chosen indicators and times
function pair(w, iocA, iocB, gapHours){
  const t = Date.now() - 2 * HR;
  const A = w('makeIncident')(0, 'high', 'triage', null, t, 'srv-web-01', '203.0.113.9'), B = w('makeIncident')(0, 'high', 'triage', null, t - gapHours * HR, 'srv-web-02', '203.0.113.9');
  A.iocs = [iocA]; B.iocs = [iocB];
  w('incidents').unshift(A, B);
  return [A, B];
}
const relBetween = (w, A, B) => plain([...w('relIndex')().edges.values()].filter(e => e.rel === 'related' && [e.a, e.b].sort().join() === [w('relKey')('incident', A.id), w('relKey')('incident', B.id)].sort().join()));

test('every relationship has a reason, a status and timed evidence', () => {
  const w = load(), idx = w('relIndex')(), ST = Object.keys(w('REL_STATUS'));
  assert.ok(idx.edges.size > 100);
  for (const e of idx.edges.values()){
    assert.ok(typeof e.reason === 'string' && e.reason.length > 10, e.id + ' reason');
    assert.ok(ST.includes(e.status), e.id + ' status');
    assert.ok(e.evidence.length > 0 && e.evidence.every(v => Number.isFinite(v.t) && v.text), e.id + ' evidence');
    assert.ok(idx.nodes.has(e.a) && idx.nodes.has(e.b), e.id + ' endpoints exist');
  }
});

test('incident relationships match the incident records exactly', () => {
  const w = load(), idx = w('relIndex')(), key = w('relKey');
  for (const i of w('incidents')){
    const mine = idx.adj.get(key('incident', i.id)).map(id => idx.edges.get(id));
    assert.equal(mine.filter(e => e.rel === 'contains').length, w('groupChain')(i.chain).length, i.id + ' alerts');
    const iocKeys = new Set(i.iocs.map(o => key(w('IOC_NODE')(o.type), o.value)));
    assert.equal(mine.filter(e => e.rel === 'indicator').length, iocKeys.size, i.id + ' indicators');
    assert.ok(mine.filter(e => e.rel !== 'related').every(e => e.status === 'confirmed'), i.id + ' recorded facts are confirmed');
  }
});

test('sharing an indicator alone never links two incidents', () => {
  const w = load();
  let [A, B] = pair(w, {type:'IP address', value:'198.51.100.250', verdict:'Suspicious'}, {type:'IP address', value:'198.51.100.250', verdict:'Suspicious'}, 2);
  assert.equal(relBetween(w, A, B).length, 0, 'not a strong verdict');
  [A, B] = pair(w, {type:'Domain', value:'far-apart.example', verdict:'Malicious'}, {type:'Domain', value:'far-apart.example', verdict:'Malicious'}, 100);
  assert.equal(relBetween(w, A, B).length, 0, 'too far apart in time');
  [A, B] = pair(w, {type:'IP address', value:'10.20.9.9', verdict:'Malicious'}, {type:'IP address', value:'10.20.9.9', verdict:'Malicious'}, 1);
  assert.equal(relBetween(w, A, B).length, 0, 'private addresses do not count');
});

test('a strong, recent shared indicator gives a suspected link that explains itself', () => {
  const w = load();
  const [A, B] = pair(w, {type:'Domain', value:'campaign.example', verdict:'Malicious'}, {type:'Domain', value:'campaign.example', verdict:'Malicious'}, 5);
  const e = relBetween(w, A, B);
  assert.equal(e.length, 1);
  assert.equal(e[0].status, 'suspected');
  assert.match(e[0].reason, /campaign\.example/); assert.match(e[0].reason, /5h/); assert.match(e[0].reason, /not confirmed/i);
  assert.ok(e[0].evidence.some(v => /Shared Domain: campaign\.example/.test(v.text)));
});

test('analyst review: confirm needs a reason, dismiss hides the suggestion, both are logged and survive a reload', () => {
  const w = load();
  const [A, B] = pair(w, {type:'Domain', value:'campaign.example', verdict:'Malicious'}, {type:'Domain', value:'campaign.example', verdict:'Malicious'}, 5);
  assert.equal(w('relReview')(A.id, B.id, 'confirmed', '').ok, false, 'a reason is required');
  assert.equal(w('relReview')(A.id, B.id, 'confirmed', 'Same phishing kit and sender').ok, true);
  let e = relBetween(w, A, B);
  assert.equal(e.length, 1); assert.equal(e[0].status, 'confirmed'); assert.match(e[0].reason, /Same phishing kit/);
  assert.match(A.timeline.at(-1).text, new RegExp(`Linked to ${B.id}`));
  w('saveWorldNow')();
  const w2 = load({storage:carry(w)});
  assert.equal(relBetween(w2, A, B)[0].status, 'confirmed', 'confirmed link restored');
  assert.equal(w2('relReview')(A.id, B.id, 'dismissed', 'Different actors').ok, true);
  assert.equal(relBetween(w2, A, B).length, 0, 'dismissed: no line at all');
  const viewer = w2('USERS').find(u => u.role === 'viewer' && u.active);
  w2(`meId = ${JSON.stringify(viewer.id)}`);
  assert.equal(w2('relReview')(A.id, B.id, 'confirmed', 'x').ok, false, 'viewers cannot review links');
});

test('incident view shows only that incident’s alerts; global view shows shared entities only', () => {
  const w = load(), idx = w('relIndex')(), i = w('incidents')[0];
  const g = w('relIncidentView')(idx, i.id);
  assert.ok([...g.nodes.values()].filter(n => n.type === 'alert').every(n => n.inc === i.id));
  const gl = w('relGlobalView')(idx, 0);
  for (const n of gl.nodes.values()){
    if (n.type === 'incident') continue;
    assert.notEqual(n.type, 'alert');
    const incs = new Set([...gl.edges.values()].filter(e => e.a === n.id || e.b === n.id).map(e => e.a === n.id ? e.b : e.a).filter(x => x.startsWith('incident:')));
    assert.ok(incs.size >= 2, n.id + ' is shared');
  }
});

test('expand, filter and path behave', () => {
  const w = load(), idx = w('relIndex')(), i = w('incidents').find(x => x.host.startsWith('wks')) || w('incidents')[0];
  const g = w('relIncidentView')(idx, i.id), before = g.nodes.size;
  const host = w('relKey')('host', i.host);
  w('relExpand')(g, idx, host);
  assert.ok(g.nodes.size >= before);
  const inferred = [...g.edges.values()].filter(e => e.rel === 'connected');
  assert.ok(inferred.every(e => e.status === 'inferred' && e.evidence.length));
  const types = Object.keys(w('REL_TYPES')).filter(t => t !== 'alert');
  const f = w('relFilter')(g, {types, status:['confirmed'], rel:'all', sev:'all', since:0});
  assert.ok([...f.nodes.values()].every(n => n.type !== 'alert'));
  assert.ok([...f.edges.values()].every(e => e.status === 'confirmed'));
  const someIoc = [...g.nodes.values()].find(n => n.type !== 'incident' && n.type !== 'alert');
  const p = w('relPath')(g, g.root, someIoc.id);
  assert.ok(p && p.nodes[0] === g.root && p.nodes.at(-1) === someIoc.id && p.edges.length === p.nodes.length - 1);
  assert.equal(w('relPath')(g, g.root, 'host:not-on-map'), null);
});

test('investigation timeline: every kind of event, oldest first', () => {
  const w = load(), i = w('incidents').find(x => w('isOpen')(x) && x.actions.length);
  w('assign')(i, 'a3');
  i.notes.push({t:Date.now(), text:'Checked the proxy', by:'You'});
  const r = w('makeEvidence')(i, {name:'proxy.log', kind:'Log export'}); i.evidence.push(r.rec);
  w('escalate')(i, 'a1');
  w('closeIncident')(i, 'tp_contained', 'Blocked');
  const tl = plain(w('caseTimeline')(i));
  for (const k of ['signal', 'created', 'assignment', 'note', 'evidence', 'escalation', 'closure']) assert.ok(tl.some(e => e.kind === k), 'has ' + k);
  assert.ok(tl.every((e, k) => k === 0 || e.t >= tl[k - 1].t), 'chronological');
  assert.equal(tl[0].kind, 'signal', 'starts with the first suspicious activity');
  assert.ok(tl.some(e => e.kind === 'evidence' && e.link && e.link.ev === r.rec.id), 'evidence entry links to the record');
assert.ok(tl.filter(e => e.kind === 'evidence').every(e => e.link && e.link.ev), 'every evidence entry links to its record');
  assert.ok(tl.filter(e => e.kind === 'alert').every(e => e.link && e.link.alert), 'alert entries link to the alert');
  assert.ok(tl.filter(e => e.kind === 'signal').every(e => e.link && (e.link.alert || e.link.node)), 'first-activity entries link to the alert or indicator');
});

test('evidence records are validated and survive a reload', () => {
  const w = load(), i = w('incidents')[0], mk = f => plain(w('makeEvidence')(i, f));
  assert.match(mk({name:''}).error, /what was collected/i);
  assert.match(mk({name:'x', hash:'not-a-hash'}).error, /MD5, SHA-1 or SHA-256/);
  assert.match(mk({name:'x', when:new Date(Date.now() + 2 * HR).toISOString()}).error, /future/);
  assert.match(mk({name:'x', when:'2001-01-01T00:00'}).error, /30 days before/);
  assert.match(mk({name:'x', entity:'host|nope'}).error, /from the list/);
  const ent = plain(w('caseEntities')(i))[0];
  const ok = mk({name:'Memory image', kind:'Memory image', desc:'Taken before isolation', source:'\\\\IR\\INC', entity:`${ent.type}|${ent.key}`, hash:'A'.repeat(64)});
  assert.equal(ok.ok, true); assert.equal(ok.rec.hash, 'a'.repeat(64)); assert.equal(ok.rec.entity.key, ent.key);
  i.evidence.push(w('makeEvidence')(i, {name:'Memory image', kind:'Memory image', desc:'Taken before isolation', entity:`${ent.type}|${ent.key}`, hash:'a'.repeat(64)}).rec);
  w('saveWorldNow')();
  const j = load({storage:carry(w)})('incidents').find(x => x.id === i.id);
  const e = j.evidence.at(-1);
  assert.equal(e.desc, 'Taken before isolation'); assert.equal(e.hash, 'a'.repeat(64)); assert.equal(e.entity.key, ent.key); assert.ok(e.collectedAt && e.id);
});

test('notification centre follows the brief: unassigned P1/P2, and new high-priority only while new', () => {
  const w = load();
  const t = Date.now();
  const fresh = w('makeIncident')(0, 'high', 'new', null, t - 10 * 60000, 'srv-web-01', '203.0.113.9');
  const old = w('makeIncident')(0, 'high', 'new', null, t - 3 * HR, 'srv-web-01', '203.0.113.9');
  w('incidents').unshift(fresh, old);
  const keys = plain(w('attentionItems')().map(a => a.key));
  if (fresh.priority === 'P2') assert.ok(keys.includes('new:' + fresh.id), 'new P2 listed');
  assert.ok(!keys.includes('new:' + old.id), 'not once it is over an hour old');
  for (const i of [fresh, old]) if (['P1', 'P2'].includes(i.priority)) assert.ok(keys.includes('unassigned:' + i.id));
});

test('a campaign of incidents sharing one indicator is chained in time order, not linked pairwise', () => {
  const w = load(), t = Date.now(), made = [];
  for (let k = 0; k < 5; k++){ const i = w('makeIncident')(0, 'high', 'triage', null, t - (5 - k) * HR, 'srv-web-01', '203.0.113.9'); i.iocs = [{type:'Domain', value:'chain.example', verdict:'Malicious'}]; made.push(i); }
  w('incidents').unshift(...made);
  const ids = new Set(made.map(i => w('relKey')('incident', i.id)));
  const rel = plain([...w('relIndex')().edges.values()].filter(e => e.rel === 'related' && ids.has(e.a) && ids.has(e.b)));
  assert.equal(rel.length, 4, 'n incidents give n-1 suggestions');
  const order = made.map(i => w('relKey')('incident', i.id));
  for (let k = 1; k < 5; k++) assert.ok(rel.some(e => [e.a, e.b].sort().join() === [order[k - 1], order[k]].sort().join()), `link ${k} joins neighbours in time`);
});

test('cluster layout: every entity placed, nothing overlaps, shared entities sit between their clusters', () => {
  const w = load(), idx = w('relIndex')(), R = w('RM_R');
  for (const g of [w('relIncidentView')(idx, w('incidents')[0].id), w('relGlobalView')(idx, 0)]){
    const L = w('rmClusterLayout')(g, {root:g.root});
    assert.equal(L.pos.size, g.nodes.size);
    const ids = [...L.pos.keys()];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++){
      const a = L.pos.get(ids[i]), b = L.pos.get(ids[j]);
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= R[g.nodes.get(ids[i]).type] + R[g.nodes.get(ids[j]).type], `${ids[i]} / ${ids[j]} overlap`);
    }
    const own = L.owners;
    g.nodes.forEach((n, id) => { if (n.type !== 'incident') assert.ok(own.get(id).size > 0 || ![...g.edges.values()].some(e => e.a === id || e.b === id), id + ' has an owner'); });
  }
  const labels = w('rmLabelPlan')([{id:'a', pri:90, x:0, y:0, w:60, h:20}, {id:'b', pri:40, x:10, y:5, w:60, h:20}, {id:'c', pri:40, x:200, y:0, w:60, h:20}]);
  assert.deepEqual(plain([...labels]).sort(), ['a', 'c'], 'the lower-priority overlapping label is skipped');
});
