// Unit tests for Watchfloor's pure logic. Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './harness.mjs';

const wf = load();
const get = n => wf(n);
// Objects made inside the VM have different prototypes; compare their JSON form
const plain = x => JSON.parse(JSON.stringify(x));

test('esc neutralises HTML and attribute breakouts', () => {
  const esc = get('esc');
  assert.equal(esc('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(esc(`" onmouseover='x'`), '&quot; onmouseover=&#39;x&#39;');
  assert.equal(esc(null), '');
  assert.equal(esc(5), '5');
});

test('cleanText strips control, zero-width and bidi characters and limits length', () => {
  const cleanText = get('cleanText');
  assert.equal(cleanText('  a\u0000b​c‮d  '), 'abcd');
  assert.equal(cleanText('line1\nline2'), 'line1 line2');
  assert.equal(cleanText('line1\r\nline2', 50, true), 'line1\nline2');
  assert.equal(cleanText('x'.repeat(500), 10).length, 10);
  assert.equal(cleanText({toString(){ return '<b>'; }}), '');
  assert.equal(cleanText(undefined), '');
});

test('isTime, clampInt and httpUrl validate formats', () => {
  const isTime = get('isTime'), clampInt = get('clampInt'), httpUrl = get('httpUrl');
  assert.ok(isTime('00:00') && isTime('23:59'));
  assert.ok(!isTime('24:00') && !isTime('9:00') && !isTime('12:60') && !isTime(1200));
  assert.equal(clampInt('7.6', 1, 10, 3), 8);
  assert.equal(clampInt('abc', 1, 10, 3), 3);
  assert.equal(clampInt('', 1, 10, 3), 3);
  assert.equal(clampInt(500, 1, 10, 3), 10);
  assert.equal(clampInt(true, 1, 10, 3), 3);
  assert.equal(httpUrl('javascript:alert(1)'), null);
  assert.equal(httpUrl('data:text/html,x'), null);
  assert.equal(httpUrl('https://wazuh.lab.local:55000/'), 'https://wazuh.lab.local:55000');
});

test('tampered preferences fall back to safe defaults', () => {
  const w = load({storage:{prefs:{theme:'<script>', capacity:'9999', shiftStart:'25:99', shiftName:'  Night‮  ', sla:{critical:'oops', high:-5}, wazuhApi:'javascript:alert(1)', live:'yes', channels:[{provider:'evil', name:'<b>x</b>', events:['critical', 'nope']}, 'junk']}}});
  const p = w('prefs'), d = w('DEFAULT_PREFS');
  assert.equal(p.theme, d.theme);
  assert.equal(p.capacity, 20);
  assert.equal(p.shiftStart, d.shiftStart);
  assert.equal(p.shiftName, 'Night');
  assert.equal(p.sla.critical, d.sla.critical);
  assert.equal(p.sla.high, 5);
  assert.equal(p.wazuhApi, d.wazuhApi);
  assert.equal(p.live, d.live);
  assert.equal(p.channels.length, 1);
  assert.equal(p.channels[0].provider, 'teams');
  assert.deepEqual(plain(p.channels[0].events), ['critical']);
});

test('garbage in storage never stops the app from loading', () => {
  for (const bad of ['not json', '[]', '42', 'null', '{"roles":"x","users":7}']){
    assert.doesNotThrow(() => load({storage:{prefs:bad, access:bad, playbooks:bad, handovers:bad, huntSaved:bad, huntFindings:bad, intelState:bad, ovFilter:bad}}), `value ${bad}`);
  }
});

test('tampered roles are cleaned and the administrator keeps every permission', () => {
  const w = load({storage:{access:{roles:[{id:'admin', name:'Administrator', perms:[]}, {id:'l1', name:'L1', perms:['incidents.view', 'root.everything', 7]}, {id:'<x>', name:'bad'}, 'junk'], users:[{id:'u-new', name:'<img>', role:'l1', active:'yes'}, {nope:1}], audit:[{t:'x'}, {t:1, who:'A', text:'ok'}], knownPerms:plain(wf('ALL_PERMS'))}}}); // knownPerms: saved by this version, so no migration
  const ROLES = w('ROLES'), ALL = w('ALL_PERMS');
  assert.deepEqual(plain(ROLES.find(r => r.id === 'admin').perms).sort(), plain(ALL).sort());
  assert.deepEqual(plain(ROLES.find(r => r.id === 'l1').perms), ['incidents.view']);
  assert.ok(!ROLES.some(r => r.id === '<x>'));
  assert.ok(ROLES.some(r => r.id === 'viewer'), 'viewer role is restored');
  const u = w('USERS').find(x => x.id === 'u-new');
  assert.equal(u.active, false, 'non-boolean active is not trusted');
  assert.equal(w('audit').length, 1);
});

test('permission checks follow the current user and role', () => {
  const w = load();
  assert.equal(w('can')('admin.users'), true);
  const viewer = w('USERS').find(u => u.role === 'viewer' && u.active);
  w(`meId = ${JSON.stringify(viewer.id)}`);
  assert.equal(w('can')('incidents.update'), false);
  assert.equal(w('can')('reports.view'), true);
});

test('priority combines severity with asset criticality', () => {
  const priorityOf = get('priorityOf');
  assert.equal(priorityOf('critical', 'wks-fin-12'), 'P1');
  assert.equal(priorityOf('high', 'dc-01'), 'P1', 'critical asset raises priority');
  assert.equal(priorityOf('high', 'wks-fin-12'), 'P2');
  assert.equal(priorityOf('low', 'db-pg-02'), 'P3');
  assert.equal(priorityOf('low', 'wks-hr-04'), 'P4');
});

test('SLA breach only applies to open incidents past their target', () => {
  const slaBreached = get('slaBreached'), prefs = get('prefs');
  const t = Date.now();
  assert.equal(slaBreached({status:'new', severity:'critical', created:t - (prefs.sla.critical + 1) * 60000}), true);
  assert.equal(slaBreached({status:'new', severity:'critical', created:t - (prefs.sla.critical - 1) * 60000}), false);
  assert.equal(slaBreached({status:'resolved', severity:'critical', created:t - 1e9}), false);
});

test('hunt query parser handles fields, negation and quoted phrases', () => {
  const parseHunt = get('parseHunt');
  assert.deepEqual(plain(parseHunt('host:wks-1 -github "two words" PROCESS:sudo bogus:x')), [
    {neg:false, field:'host', val:'wks-1'}, {neg:true, field:null, val:'github'}, {neg:false, field:null, val:'two words'},
    {neg:false, field:'process', val:'sudo'}, {neg:false, field:null, val:'x'},
  ]);
  assert.deepEqual(plain(parseHunt('   ')), []);
});

test('hunt results honour every term and the time range', () => {
  const runHunt = get('runHunt'), EVENTS = get('EVENTS');
  const all = runHunt('', 24);
  assert.equal(all.length, EVENTS.filter(e => e.t >= Date.now() - 24 * 3600000).length);
  const auth = runHunt('type:auth', 24);
  assert.ok(auth.length > 0 && auth.every(e => e.type === 'auth'));
  const notAuth = runHunt('-type:auth', 24);
  assert.equal(auth.length + notAuth.length, all.length);
  assert.ok(runHunt('', 1).length <= all.length);
  assert.equal(runHunt('host:no-such-host', 24).length, 0);
});

test('coverage status thresholds and percentages follow the filtered rows', () => {
  const covStatus = get('covStatus'), COV_ROWS = get('COV_ROWS');
  assert.equal(covStatus(0), 'uncovered'); assert.equal(covStatus(1), 'partial'); assert.equal(covStatus(2), 'covered'); assert.equal(covStatus(9), 'covered');
  const tactic = COV_ROWS[0].tactic;
  wf(`covTactic = ${JSON.stringify(tactic)}; covFilter = 'all'; covQ = ''; covWindow = 'all'`);
  const rows = wf('covRowsFiltered')();
  assert.ok(rows.length > 0 && rows.every(r => r.tactic === tactic));
  wf(`covTactic = 'all'`);
});

test('CSV export quotes cells and blocks spreadsheet formulas', () => {
  const reportCSV = get('reportCSV');
  const csv = reportCSV({title:'T', period:'P', kpis:[['=HYPERLINK("http://x")', '-5'], ['a,b', 'say "hi"']], tables:[{title:'t', head:['h'], rows:[['@SUM(A1)'], ['+1+1']]}]});
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`));
  assert.ok(csv.includes(',-5'), 'plain negative numbers stay numbers');
  assert.ok(csv.includes('"a,b","say ""hi"""'));
  assert.ok(csv.includes(`'@SUM(A1)`) && csv.includes(`'+1+1`));
});

test('every report type builds for every period', () => {
  for (const type of Object.keys(get('REPORT_TYPES'))) for (const period of ['shift', '24h', '7d']){
    wf(`repType = ${JSON.stringify(type)}; repPeriod = ${JSON.stringify(period)}`);
    const r = wf('buildReport')();
    assert.ok(r.kpis.length > 0, `${type}/${period} has KPIs`);
    for (const t of r.tables) for (const row of t.rows) assert.equal(row.length, t.head.length, `${type}/${period} ${t.title} row width`);
  }
});

test('automation: matching, four-eyes approval and outcomes', () => {
  const w = load();
  const autoFor = w('autoFor');
  assert.equal(autoFor({state:'planned', text:'Block 1.2.3.4 at the firewall'}).id, 'block');
  assert.equal(autoFor({state:'planned', text:'Isolate wks-1'}).approval, true);
  assert.equal(autoFor({state:'planned', text:'Disable the task'}), null);
  assert.equal(autoFor({state:'skipped', text:'Isolate wks-1'}), null);
  const RUNS = w('RUNS'), pending = RUNS.find(r => r.state === 'pending');
  assert.ok(pending, 'a seeded run waits for approval');
  // The requester cannot approve their own run
  const requester = w('USERS').find(u => u.name === pending.requestedBy);
  if (requester){ w(`meId = ${JSON.stringify(requester.id)}`); w('approveRun')(pending, true); assert.equal(pending.state, 'pending'); }
  // Someone without the permission cannot approve
  const viewer = w('USERS').find(u => u.role === 'viewer' && u.active);
  w(`meId = ${JSON.stringify(viewer.id)}`); w('approveRun')(pending, true); assert.equal(pending.state, 'pending');
  // An administrator can
  w(`meId = REAL_USER`); w('approveRun')(pending, true); assert.equal(pending.state, 'running');
  w('finishRun')(pending);
  assert.ok(['succeeded', 'failed'].includes(pending.state));
  assert.ok(pending.log.at(-1).text.startsWith('Simulated result'));
});

test('every incident is internally consistent', () => {
  const incidents = get('incidents'), analystById = get('analystById'), SEV = get('SEV_LABEL'), STATUS = get('STATUS');
  const ids = new Set();
  for (const i of incidents){
    assert.ok(!ids.has(i.id), `duplicate ${i.id}`); ids.add(i.id);
    assert.ok(SEV[i.severity] && STATUS[i.status], i.id);
    assert.ok(!i.assignee || analystById[i.assignee], `${i.id} assignee exists`);
    assert.ok(!i.resolvedAt || i.resolvedAt >= i.created, `${i.id} resolved after created`);
    assert.ok(Array.isArray(i.actions) && Array.isArray(i.timeline), i.id);
  }
});

test('roles saved by an older version gain newly added default permissions', () => {
  const w = load({storage:{access:{roles:[{id:'l1', name:'L1', perms:['incidents.view']}]}}});
  const perms = plain(w('ROLES').find(r => r.id === 'l1').perms);
  assert.ok(perms.includes('agents.view'), 'agents.view was added after the first version');
  assert.ok(!perms.includes('incidents.assign'), 'nothing beyond the defaults is granted');
});

test('stored playbooks, handovers, findings and intel state are cleaned', () => {
  const w = load({storage:{
    playbooks:[{id:'x"><img>', name:'bad', steps:[]}, {id:'ok', name:'OK', steps:[{id:'s1', phase:'Contain', text:'Do it'}, {id:'s2', phase:'Nope', text:'drop'}, null]}],
    handovers:[{t:1, counts:{opened:'<b>'}, incidents:[{id:'INC-1', priority:'"><x>'}], observations:7}, {t:'bad'}],
    huntFindings:[{title:'Hit', t:1, count:'9e9', inc:'"><img>'}, {title:'', t:1}],
    huntSaved:[{name:'A', q:'type:dns'}, {name:'', q:'x'}, 'junk'],
    intelState:{'1.2.3.4':{status:'false_positive', by:'A', t:1}, 'x':{status:'pwned'}, 'y':null},
  }});
  const pb = plain(w('PLAYBOOKS'));
  assert.deepEqual(pb.map(p => p.id), ['ok']);
  assert.deepEqual(pb[0].steps.map(s => s.id), ['s1']);
  const ho = plain(w('handovers'));
  assert.equal(ho.length, 1);
  assert.equal(ho[0].counts.opened, 0);
  assert.equal(ho[0].incidents[0].priority, 'P3');
  assert.equal(ho[0].observations, '7');
  const f = plain(w('huntFindings'));
  assert.equal(f.length, 1);
  assert.equal(f[0].inc, undefined);
  assert.equal(f[0].count, 1000000);
  assert.deepEqual(plain(w('huntSaved')), [{name:'A', q:'type:dns'}]);
  assert.deepEqual(Object.keys(plain(w('intelState'))), ['1.2.3.4']);
});

test('preference rules reject bad form input', () => {
  const R = get('PREF_RULES');
  assert.equal(R.shiftStart('9am'), undefined);
  assert.equal(R.shiftStart('09:00'), '09:00');
  assert.equal(R.liveInterval('3000000'), 120, 'huge intervals are capped (no timer overflow)');
  assert.equal(R.capacity('0'), 1);
  assert.equal(R.wazuhApi('javascript:alert(1)'), undefined);
  assert.equal(R.apiUser('admin; DROP TABLE'), undefined);
  assert.equal(R.shiftName('   '), undefined);
  assert.equal(R.theme('neon'), undefined);
});

test('source check: $() returns one element, so it is never followed by .forEach (use $$)', async () => {
  const fs = await import('node:fs'), path = await import('node:path'), url = await import('node:url');
  const dir = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..', 'src', 'js');
  const bad = [];
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js')))
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((l, k) => { if (/(^|[^$\w])\$\('[^']*'(,[^)]*)?\)\.forEach/.test(l)) bad.push(`${f}:${k + 1}`); });
  assert.deepEqual(bad, []);
});

/* ---------- Approvals queue (21c-approvals.js) */
test('the approvals queue lists every waiting action, oldest first', () => {
  const w = load();
  const runs = w('RUNS'), t = Date.now();
  runs.unshift({id:'RUN-9001', inc:w('incidents')[0].id, act:'a', kind:'isolate', text:'Isolate wks-1', state:'pending', requestedBy:'Ama Owusu', requestedAt:t - 5 * 60e3, log:[]});
  runs.unshift({id:'RUN-9002', inc:w('incidents')[0].id, act:'b', kind:'disable', text:'Disable svc-deploy', state:'pending', requestedBy:'Chen Wei', requestedAt:t - 60 * 60e3, log:[]});
  const q = w('approvalQueue')().map(r => r.id);
  assert.ok(q.indexOf('RUN-9002') < q.indexOf('RUN-9001'), 'the longest wait comes first');
  assert.equal(q.length, w('pendingRuns')().length, 'nothing waiting is left out');
  assert.equal(w('VIEWS').approvals.title, 'Approvals');
  assert.match(w('VIEWS').approvals.sub(), /waiting for your approval/);
});

test('your own requests are kept apart from what waits for you, and a simulated shift lead decides them', () => {
  const w = load();
  const runs = w('RUNS'), t = Date.now(), me = w('meName')(), inc = w('incidents')[0].id;
  runs.length = 0;
  runs.push({id:'RUN-9101', inc, act:'a', kind:'isolate', text:'Isolate wks-1', state:'pending', requestedBy:'Chen Wei', requestedAt:t - 120e3, log:[]});
  runs.push({id:'RUN-9102', inc, act:'b', kind:'disable', text:'Disable svc-x', state:'pending', requestedBy:me, requestedAt:t - 5e3, log:[]});
  assert.deepEqual([...w('approvalsForMe')().map(r => r.id)], ['RUN-9101'], 'only what someone else asked for');
  assert.deepEqual([...w('myRequests')().map(r => r.id)], ['RUN-9102']);
  w('decideRun')(runs[1], true, w('SIM_APPROVER'));
  assert.equal(runs[1].approvedBy, 'Shift lead (simulated)');
  assert.notEqual(runs[1].state, 'pending');
  assert.ok(runs[1].log.some(l => l.text === 'Approved by Shift lead (simulated)'), 'the approval is in the run log');
});
