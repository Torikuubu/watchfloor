// Tests for saving and restoring the operational state. Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './harness.mjs';

const plain = x => JSON.parse(JSON.stringify(x));
// Copies a loaded app's storage into the shape load({storage}) expects
const carry = w => Object.fromEntries([...w.storage].map(([k, v]) => [k.replace(/^watchfloor:/, ''), v]));

test('investigation work survives a reload', () => {
  const w1 = load();
  const i = w1('incidents').find(y => w1('isOpen')(y) && y.actions.length);
  w1('assign')(i, 'a3');
  i.notes.push({t:Date.now(), text:'Checked the proxy logs', by:'You'});
  i.evidence.push({name:'proxy.log export', kind:'Log export', by:'You', t:Date.now()});
  w1('logActivity')(i, 'Evidence recorded: proxy.log export');
  w1('escalate')(i, 'a0');
  const x = i.actions[0]; x.state = 'done'; x.by = 'You'; x.t = Date.now();
  assert.equal(w1('saveWorldNow')(), true);

  const w2 = load({storage:carry(w1)});
  const j = w2('incidents').find(y => y.id === i.id);
  assert.ok(j, 'incident restored');
  assert.equal(j.assignee, 'a3');
  assert.equal(j.notes.at(-1).text, 'Checked the proxy logs');
  assert.equal(j.evidence.at(-1).name, 'proxy.log export');
  assert.equal(j.escalation, 'a0');
  assert.ok(j.escalatedAt);
  assert.equal(j.actions[0].state, 'done');
  assert.equal(j.userTouched, true);
  assert.equal(j.timeline.at(-1).text, i.timeline.at(-1).text);
  assert.equal(w2('incidents').length, w1('incidents').length);
  assert.equal(w2('storageState').restored > 0, true);
});

test('IDs keep counting up after a reload, so nothing collides', () => {
  const w1 = load();
  const before = Math.max(...w1('incidents').map(i => +i.id.slice(4)));
  w1('saveWorldNow')();
  const w2 = load({storage:carry(w1)});
  const inc = w2('makeIncident')(0, 'high', 'new', null, Date.now(), 'srv-web-01', '203.0.113.9');
  assert.ok(+inc.id.slice(4) > before);
  assert.ok(!w2('incidents').some(i => i.id === inc.id));
});

test('automation runs survive a reload; one that was running is recorded as interrupted', () => {
  const w1 = load();
  const r = w1('RUNS').find(x => x.state === 'pending');
  r.state = 'running';
  w1('saveWorldNow')();
  const w2 = load({storage:carry(w1)});
  const r2 = w2('RUNS').find(x => x.id === r.id);
  assert.equal(r2.state, 'failed');
  assert.match(r2.log.at(-1).text, /page was closed/);
  assert.equal(w2('RUNS').length, w1('RUNS').length);
});

test('a damaged save is set aside, not deleted, and the sample loads', () => {
  for (const bad of ['{not json', JSON.stringify({v:2, incidents:'x', alerts:[]}), JSON.stringify({v:2, incidents:[{id:'INC-1'}, {id:'INC-2'}], alerts:[]})]){
    const w = load({storage:{world:bad}});
    assert.equal(w('storageState').damaged, true, bad.slice(0, 30));
    assert.ok(w('incidents').length > 10, 'sample incidents loaded');
    assert.equal(w.storage.get('watchfloor:world.damaged'), bad, 'damaged copy kept');
    assert.equal(w.storage.has('watchfloor:world'), false);
  }
});

test('restored records are validated field by field', () => {
  const w1 = load();
  const i = w1('incidents')[0];
  i.title = '<img src=x onerror=alert(1)>';
  i.timeline.push({t:Date.now(), text:'x', c:'red;background:url(javascript:alert(1))', by:'A'});
  i.assignee = 'nobody';
  w1('saveWorldNow')();
  const w2 = load({storage:carry(w1)});
  const j = w2('incidents').find(y => y.id === i.id);
  assert.equal(j.assignee, null, 'unknown owner dropped');
  assert.equal(j.timeline.at(-1).c, 'var(--accent)', 'colour values are allow-listed');
  assert.equal(typeof j.title, 'string');
});

test('old saved data is migrated to the current schema', () => {
  const w = load({storage:{handoverDraft:'"old note"'}});
  assert.equal(w.storage.get('watchfloor:schema'), '2');
  assert.equal(w.storage.has('watchfloor:handoverDraft'), false);
});

test('saved data from a newer version is left alone', () => {
  const w = load({storage:{schema:99, world:'{"v":99}'}});
  assert.equal(w.storage.get('watchfloor:world'), '{"v":99}');
  assert.match(w('storageState').lastError, /newer version/);
});

test('a full storage is reported, not ignored', () => {
  const w = load();
  w(`localStorage.setItem = () => { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }`);
  assert.equal(w('saveWorldNow')(), false);
  assert.equal(w('storageState').ok, false);
  assert.match(w('storageState').lastError, /full/);
});

test('the simulation never changes an incident someone is working on', () => {
  const w = load();
  w(`Math.random = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })()`);
  const open = w('incidents').filter(i => w('isOpen')(i) && i.assignee);
  open.forEach(i => { i.userTouched = true; });
  const before = plain(open.map(i => [i.id, i.status, i.assignee, i.help]));
  for (let k = 0; k < 200; k++) w('simulate')();
  const after = plain(open.map(i => [i.id, i.status, i.assignee, i.help]));
  assert.deepEqual(after, before);
});

test('reset removes the sample data but keeps settings and users', () => {
  const w = load({storage:{prefs:{shiftName:'Night'}, world:'{}', huntSaved:[{name:'a', q:'b'}], access:{roles:[]}}});
  w('location.reload = () => {}');
  w('resetSampleData')(false);
  assert.equal(w.storage.has('watchfloor:world'), false);
  assert.equal(w.storage.has('watchfloor:huntSaved'), false);
  assert.ok(w.storage.has('watchfloor:prefs'));
  assert.ok(w.storage.has('watchfloor:access'));
});
