// Tests for the analytics data model and metrics. Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './harness.mjs';

const plain = x => JSON.parse(JSON.stringify(x));
const HR = 3600000, MIN = 60000;

test('history records are well-formed and closed before the live sample starts', () => {
  const w = load(), R = w('HIST_INC'), LIVE_START = w('LIVE_START');
  assert.ok(R.length > 200);
  for (const r of R){
    assert.ok(r.created < r.ackAt && r.ackAt < r.respondAt && r.respondAt < r.resolvedAt, r.id + ' times in order');
    assert.ok(r.created < LIVE_START && r.resolvedAt < LIVE_START, r.id + ' before the live sample');
    assert.ok(w('rosterById')[r.owner], r.id + ' owner exists');
    assert.equal(w('shiftOf')(r.created), r.shift, r.id + ' shift matches the calendar');
    if (r.esc) assert.ok(w('rosterById')[r.esc.to] && r.esc.t >= r.ackAt && r.esc.t <= r.respondAt, r.id + ' escalation');
  }
});

test('the Overview totals are derived from the same records', () => {
  const w = load(), H = w('HIST'), R = w('HIST_INC');
  assert.equal(H.reduce((s, h) => s + h.opens.length, 0), R.length);
  assert.equal(H.reduce((s, h) => s + h.closes.length, 0), R.length);
});

test('Overview and Analytics report the same 7-day volume', () => {
  const w = load();
  w("ovState.range = '7d'; ovState.sev = 'all'");
  const ov = w('ovStat')(w('ovBuckets')(), w('HIST_N') - 168, w('HIST_N'));
  const an = w('anStats')(w('anRecords')(), Date.now() - 168 * HR, Date.now() + 1);
  assert.ok(Math.abs(ov.opened - an.opened) <= 2, `opened: overview ${ov.opened}, analytics ${an.opened}`);
});

test('the shift running now is B and its crew is the analysts on the floor', () => {
  const w = load();
  assert.equal(w('shiftOf')(Date.now()), 'B');
  assert.equal(w('shiftOf')(Date.now() + 8 * HR), 'C');
  assert.equal(w('shiftOf')(Date.now() - 8 * HR), 'A');
  assert.deepEqual(plain(w('crewOf')('B').map(p => p.id)).sort(), plain(w('ANALYSTS').map(a => a.id)).sort());
  assert.match(w('shiftWindow')('B'), /^\d\d:\d\d–\d\d:\d\d$/);
});

test('filters narrow the records they should', () => {
  const w = load(), recs = w('anRecords')(), F = plain(w('AN_DEFAULT'));
  const m = f => recs.filter(r => w('anMatch')(r, Object.assign({}, F, f)));
  assert.ok(m({sev:'critical'}).every(r => r.sev === 'critical'));
  assert.ok(m({shift:'C'}).every(r => r.shift === 'C'));
  assert.ok(m({status:'open'}).every(r => r.live && !r.resolvedAt));
  assert.equal(m({status:'open'}).length, w('incidents').filter(w('isOpen')).length);
  assert.ok(m({team:'respond'}).every(r => w('rosterById')[r.owner].team === 'respond'));
  assert.ok(m({analyst:'a4'}).every(r => r.owner === 'a4' || r.closedBy === 'a4' || (r.esc && r.esc.to === 'a4')));
});

test('per-analyst totals add up to the team total', () => {
  const w = load(), recs = w('anRecords')(), win = w('anWindow')('7d');
  const people = w('ROSTER').map(p => w('anPerson')(p, recs, win));
  const assigned = people.reduce((s, x) => s + x.assigned, 0);
  const withOwner = recs.filter(r => r.owner && r.created >= win.a && r.created < win.b).length;
  assert.equal(assigned, withOwner);
  const open = people.reduce((s, x) => s + x.open, 0);
  assert.equal(open, w('incidents').filter(i => w('isOpen')(i) && i.assignee).length);
});

test('workload points weigh severity and complexity', () => {
  const w = load(), lp = w('loadPts');
  assert.equal(lp({sev:'critical', cx:2}), 8);
  assert.equal(lp({sev:'low', cx:0}), 1);
  assert.ok(lp({sev:'critical', cx:2}) > 5 * lp({sev:'low', cx:0}), 'one complex critical outweighs five simple low ones');
  for (const i of w('incidents')) assert.ok([0, 1, 2].includes(w('liveComplexity')(i)));
});

test('handover carry-over counts come from the incidents open at the shift change', () => {
  const w = load(), R = w('HIST_INC');
  for (const h of w('HIST_HANDOVERS')) assert.equal(h.carried, R.filter(x => x.created < h.t && x.resolvedAt >= h.t).length);
});

test('named performance needs analytics.people', () => {
  const w = load(), F = plain(w('AN_DEFAULT'));
  assert.ok(w('anVisiblePeople')(F).length > 20, 'admin sees everyone');
  const l2 = w('USERS').find(u => u.role === 'l2' && u.active && u.analyst);
  w(`meId = ${JSON.stringify(l2.id)}`);
  assert.equal(w('can')('analytics.view'), true);
  assert.equal(w('can')('analytics.people'), false);
  assert.deepEqual(plain(w('anVisiblePeople')(F).map(p => p.id)), [l2.analyst], 'an L2 analyst sees only their own record');
  const viewer = w('USERS').find(u => u.role === 'viewer' && u.active);
  w(`meId = ${JSON.stringify(viewer.id)}`);
  assert.equal(w('anVisiblePeople')(F).length, 0, 'a viewer with no analyst record sees no one');
});

test('every analytics tab builds an exportable report for every range', () => {
  const w = load();
  for (const range of ['shift', '24h', '7d', '14d']) for (const tab of ['ops', 'team', 'workload', 'shifts']){
    w(`anFilter.range = '${range}'; anTab = '${tab}'; anReport = null`);
    const recs = w('anRecords')().filter(r => w('anMatch')(r, w('anFilter'))), win = w('anWindow')(range);
    const html = w({ops:'anOps', team:'anTeam', workload:'anWorkload', shifts:'anShifts'}[tab])(recs, win);
    assert.ok(html.length > 200, `${tab}/${range} renders`);
    const rep = w('anReport');
    assert.ok(rep && rep.tables.length, `${tab}/${range} has an export`);
    for (const t of rep.tables) for (const row of t.rows) assert.equal(row.length, t.head.length, `${tab}/${range} ${t.title}`);
  }
});
