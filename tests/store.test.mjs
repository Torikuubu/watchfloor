// Tests for the incident store (src/js/07c-incident-store.js). Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {load} from './harness.mjs';

// Values from the app's sandbox have their own prototypes; compare them as plain data
const plain = x => JSON.parse(JSON.stringify(x));

const JS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'js');
// Who may change what. The sample-data builders and the snapshot loader may build the
// initial lists; after that, only the owning file changes them.
const SEED = ['04b-data-incidents-alerts.js', '04c-data-scenarios.js', '05c-world-store.js'];
const STORE = '07c-incident-store.js';
const FIELDS = 'assignee|ackAt|resolvedAt|respondAt|escalatedAt|escalation|escalatedBy|userTouched|closure|links|severity|priority|help|updated|done|alertCount';
const RULES = [
  [/(^|[^.\w$])incidents\s*\.\s*(push|unshift|splice|pop|shift)\s*\(/, 'adds or removes incidents directly; use addIncident()', [...SEED, STORE]],
  [/(^|[^.\w$])incidents\s*=[^=>]/, 'replaces the incident list', [...SEED, STORE]],
  [/\.(timeline|notes|iocs|evidence|actions|chain|links|done)\s*\.\s*(push|unshift|splice)\s*\(/, 'changes an incident list directly; use the store action', [...SEED, STORE]],
  [new RegExp(`\\.(${FIELDS})\\s*=[^=]`), 'sets an incident field directly; use the store action', [...SEED, STORE]],
  [/(^|[^.\w$])alerts\s*\.\s*(push|unshift|splice|pop|shift)\s*\(|(^|[^.\w$])alerts\.length\s*=/, 'changes the alert list directly; use ingestAlerts()', [...SEED, STORE]],
  [/\.promoted\s*=[^=]/, 'links an alert to an incident directly; use markAlertPromoted()', [...SEED, STORE]],
  [/(^|[^.\w$])RUNS\s*\.\s*(push|unshift|splice|pop|shift)\s*\(|(^|[^.\w$])RUNS\.length\s*=/, 'changes automation runs outside 21b-automation.js', ['21b-automation.js']],
  [/(^|[^.\w$])handovers\s*(\.\s*(push|unshift|splice|pop|shift)\s*\(|=[^=>])/, 'changes handovers outside 19-handover.js', ['19-handover.js']],
  [/localStorage\.(setItem|getItem|removeItem)\(\s*'watchfloor:world'/, 'reads or writes the snapshot directly; use the persistence adapter', ['05c-world-store.js']],
  [/(^|[^.\w$])refresh\(\)/, 'refreshes the screen directly; store changes refresh it, otherwise call scheduleRefresh()', ['30-refresh.js', '99-boot.js']],
];

test('only the owning file changes incidents, alerts, runs, handovers and the snapshot', () => {
  const problems = [];
  for (const f of fs.readdirSync(JS).filter(f => f.endsWith('.js'))){
    const text = fs.readFileSync(path.join(JS, f), 'utf8');
    // blank out /* block comments */ but keep their line breaks, so line numbers stay right
    const lines = text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).split(/\r?\n/);
    const original = text.split(/\r?\n/);
    lines.forEach((l0, k) => {
      const raw = original[k];
      if (/\/\/ not incident data\b/.test(raw)) return; // an explicit, reviewed exception
      const l = l0.replace(/\/\/.*$/, '');
      const code = l.replace(/'(?:\\.|[^'\\])*'/g, "''");
      for (const [re, why, owners] of RULES){
        if (owners.includes(f)) continue;
        // the snapshot rule looks for a key inside quotes, so it checks the line before strings are blanked
        if (re.test(re.source.includes('watchfloor:world') ? l : code)) problems.push(`${f}:${k + 1} ${why}\n    ${raw.trim().slice(0, 140)}`);
      }
    });
  }
  assert.deepEqual(problems, [], 'Data changed outside its owner:\n' + problems.join('\n'));
});

test('the snapshot is read and written only through the persistence adapter', () => {
  const w = load();
  const mem = {text:null, writes:0, name:'memory', read(){ return this.text; }, write(t){ this.text = t; this.writes++; }, quarantine(){}, clear(){ this.text = null; }};
  const was = w('useWorldAdapter')(mem);
  try {
    assert.equal(was.name, 'browser');
    w.storage.delete('watchfloor:world');
    assert.equal(w('saveWorldNow')(), true);
    assert.equal(mem.writes, 1);
    assert.equal(JSON.parse(mem.text).v, w('SCHEMA_VERSION'));
    assert.equal(w.storage.has('watchfloor:world'), false, 'nothing went to browser storage');
  } finally { w('useWorldAdapter')(was); }
});

test('a failing adapter shows "not saving" instead of losing the error', () => {
  const w = load();
  const was = w('useWorldAdapter')({name:'broken', read(){ return null; }, write(){ const e = new Error('storage full'); e.name = 'QuotaExceededError'; throw e; }, quarantine(){}, clear(){}});
  try {
    assert.equal(w('saveWorldNow')(), false);
    assert.equal(w('storageState').ok, false);
    assert.match(w('storageState').lastError, /full/);
  } finally { w('useWorldAdapter')(was); }
});

test('new alerts are kept newest first and capped', () => {
  const w = load();
  const list = w('alerts'), cap = w('ALERT_CAP'), t = Date.now();
  w('ingestAlerts')(Array.from({length:cap + 20}, (_, k) => ({id:1e6 + k, t:t - k * 1000, level:3, rule:1, desc:'x', agent:'a'})));
  assert.equal(list.length, cap);
  assert.equal(list[0].id, 1e6, 'newest first');
  assert.ok(list.every((a, k) => k === 0 || list[k - 1].t >= a.t));
  const al = list[0];
  w('markAlertPromoted')(al, 'INC-1');
  assert.equal(al.promoted, 'INC-1');
});

test('the guard recognises direct changes', () => {
  const flagged = s => RULES.some(([re]) => re.test(s));
  for (const bad of ['i.notes.push(n);', 'incidents.unshift(inc);', 'inc.assignee = who;', 'x.help = true;', 'i.updated = now();', 'i.chain.splice(0, 1);',
    'alerts.unshift(al);', 'alerts.length = 10;', 'al.promoted = inc.id;', 'RUNS.push(r);', 'handovers.unshift(h);', "localStorage.setItem('watchfloor:world', x);", 'refresh(); openDrawer(id);'])
    assert.ok(flagged(bad), `not caught: ${bad}`);
  for (const ok of ['if (i.help === true) x();', 'addNote(i, text);', 'x.incidents.push(id);', 'const help = 1;', 'assign(i, who);', 'scheduleRefresh();', 'floorRefresh();'])
    assert.ok(!flagged(ok), `wrongly caught: ${ok}`);
});

// A fresh app with one open incident nobody has touched yet
function setup(){
  const w = load();
  const i = w('incidents').find(x => w('isOpen')(x) && !x.userTouched);
  const seen = []; w('onIncidentChange')((inc, change) => seen.push([inc.id, change.kind]));
  return {w, i, seen};
}

test('a note by the user is saved, marks the incident as theirs and notifies listeners', () => {
  const {w, i, seen} = setup();
  const before = i.notes.length;
  assert.equal(w('addNote')(i, '   '), null, 'an empty note is refused');
  const n = w('addNote')(i, 'Checked the proxy logs\u202E');
  assert.equal(n.text, 'Checked the proxy logs', 'hidden characters are stripped');
  assert.equal(i.notes.length, before + 1);
  assert.equal(i.userTouched, true);
  assert.deepEqual(seen, [[i.id, 'note']]);
  assert.equal(w('saveWorldNow')(), true);
  const saved = JSON.parse(w.storage.get('watchfloor:world')).incidents.find(x => x.id === i.id);
  assert.equal(saved.notes.at(-1).text, 'Checked the proxy logs');
});

test('changes made by the simulation do not mark the incident as the user\'s', () => {
  const {w, i} = setup();
  w('setHelp')(i, true, 'Simulation');
  assert.equal(i.help, true); assert.notEqual(i.userTouched, true);
  w('setHelp')(i, false);
  assert.equal(i.help, false); assert.equal(i.userTouched, true, 'pressing the help button yourself makes it your work');
});

test('help, status and steps ignore changes that change nothing', () => {
  const {w, i, seen} = setup();
  const n = i.timeline.length;
  w('setHelp')(i, !!i.help); w('setStatus')(i, i.status); w('assign')(i, i.assignee);
  assert.equal(i.timeline.length, n); assert.deepEqual(seen, []);
  const step = {id:'s1', text:'Isolate the host'};
  w('setPlaybookStep')(i, step, true); w('setPlaybookStep')(i, step, true);
  assert.deepEqual(i.done.filter(x => x === 's1'), ['s1'], 'a step is recorded once');
  w('setPlaybookStep')(i, step, false);
  assert.equal(i.done.includes('s1'), false);
  assert.deepEqual(plain(i.timeline.slice(-2).map(e => e.text)), ['Playbook step done: Isolate the host', 'Playbook step reopened: Isolate the host']);
});

test('completing a containment action records the response time once', () => {
  const {w, i} = setup();
  i.respondAt = null;
  const x = w('addAction')(i, 'Containment', 'Block the source IP');
  assert.equal(x.state, 'planned');
  w('setActionState')(i, x, 'done');
  const first = i.respondAt; assert.ok(first > 0);
  w('setActionState')(i, x, 'done');
  assert.equal(i.respondAt, first);
  assert.match(i.timeline.at(-1).text, /Containment action "Block the source IP" marked done/);
  const quiet = i.timeline.length;
  w('setActionState')(i, x, 'in_progress', 'Automation (simulated)', false);
  assert.equal(i.timeline.length, quiet, 'automation writes its own timeline entry');
});

test('closing keeps a reason and reopening clears it', () => {
  const {w, i} = setup();
  w('closeIncident')(i, 'tp_contained', 'Patch the VPN gateway');
  assert.equal(w('isOpen')(i), false);
  assert.equal(i.closure.lessons, 'Patch the VPN gateway');
  assert.ok(i.resolvedAt > 0);
  w('reopenIncident')(i);
  assert.equal(i.status, 'triage'); assert.equal(i.closure, null); assert.equal(i.resolvedAt, null);
});

test('correlation changes: chain, alert count and severity', () => {
  const {w, i} = setup();
  i.chain = i.chain || [];
  const count = i.chain.reduce((s, c) => s + c.n, 0);
  w('appendChain')(i, [{id:1, t:Date.now(), rule:5710, level:5, desc:'x', n:3, agent:'a', why:'test'}], 'Correlation engine');
  assert.equal(i.alertCount, count + 3);
  assert.notEqual(i.userTouched, true);
  i.severity = 'medium';
  w('setSeverity')(i, 'critical', 'privilege escalation', 'Correlation engine');
  assert.equal(i.severity, 'critical'); assert.equal(i.priority, w('priorityOf')('critical', i.host));
  assert.match(i.timeline.at(-1).text, /^Severity raised to Critical: privilege escalation/);
  w('setSeverity')(i, 'low', 'false alarm', 'Correlation engine');
  assert.match(i.timeline.at(-1).text, /^Severity lowered to Low/);
});

test('a new incident is added once, at the top', () => {
  const {w, seen} = setup();
  const inc = w('makeIncident')(0, 'high', 'new', null, Date.now(), 'srv-web-01', '10.0.0.5');
  const list = w('incidents');
  w('addIncident')(inc); w('addIncident')(inc);
  assert.equal(list[0], inc);
  assert.equal(list.filter(x => x.id === inc.id).length, 1);
  assert.deepEqual(seen, [[inc.id, 'created']]);
});

test('reviewing a link twice keeps only the latest review on each incident', () => {
  const {w} = setup();
  const [A, B] = w('incidents').filter(w('isOpen')).slice(0, 2);
  assert.deepEqual(plain(w('relReview')(A.id, B.id, 'confirmed', 'Same attacker IP')), {ok:true});
  assert.deepEqual(plain(w('relReview')(A.id, B.id, 'dismissed', '')), {ok:true});
  assert.deepEqual(plain(A.links.filter(l => l.inc === B.id).map(l => l.status)), ['dismissed']);
  assert.deepEqual(plain(B.links.filter(l => l.inc === A.id).map(l => l.status)), ['dismissed']);
});

test('several store changes in one moment cause one screen refresh', async () => {
  const {w, i} = setup();
  w("refresh = () => { globalThis.__refreshes = (globalThis.__refreshes || 0) + 1; }");
  const count = () => w('globalThis.__refreshes || 0');
  const other = w('incidents').find(x => x !== i && w('isOpen')(x));
  w('addNote')(i, 'one'); w('setHelp')(i, !i.help); w('logActivity')(other, 'two');
  w('ingestAlerts')([{id:2e6, t:Date.now(), level:3, rule:1, desc:'x', agent:'a'}]);
  assert.equal(count(), 0, 'nothing refreshes in the middle of the handler');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(count(), 1);
  w('addNote')(i, 'later');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(count(), 2, 'a later change refreshes again');
});

test('store listeners hear incident and alert changes', () => {
  const {w, i} = setup();
  const kinds = []; const off = w('onStoreChange')(c => kinds.push(c.kind));
  w('addNote')(i, 'x');
  w('ingestAlerts')([{id:3e6, t:Date.now(), level:3, rule:1, desc:'x', agent:'a'}]);
  w('markAlertPromoted')(w('alerts')[0], i.id);
  off();
  w('addNote')(i, 'not heard');
  assert.deepEqual(plain(kinds), ['note', 'alerts', 'promoted']);
});

test('a failing listener does not stop the change', () => {
  const {w, i} = setup();
  const off = w('onIncidentChange')(() => { throw new Error('listener bug'); });
  const err = console.error; console.error = () => {};
  try { assert.ok(w('addNote')(i, 'still saved')); } finally { console.error = err; off(); }
  assert.equal(i.notes.at(-1).text, 'still saved');
});
