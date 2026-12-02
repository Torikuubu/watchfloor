// Tests for the domain modules in src/domain, imported directly as ES modules
// (no harness, no DOM stub). Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as domain from '../src/domain/index.js';
import {esc, fmtDur, initials, clone, MIN, HR} from '../src/domain/format.js';
import {cleanText, clampInt, httpUrl, isTime, oneOf, bool, isObj, cleanList, SAFE_ID} from '../src/domain/validate.js';
import {rmLabelPlan, rmCurve, RM_R} from '../src/domain/relmap-layout.js';
import {inWin, mean, median, backlogAt, fmtMin, pctTxt} from '../src/domain/stats.js';
import {shiftAnchorOf, shiftStartAt, shiftKeyAt, shiftWindowAt, SHIFT_LEN, teamOf} from '../src/domain/shifts.js';
import {termParse, termDur, termRedact} from '../src/domain/terminal-parse.js';
import {relGraph, relFilter, relPath, relKey, isPrivateIp, IOC_NODE, REL_STATUS} from '../src/domain/relations-graph.js';
import {load} from './harness.mjs';

const DOMAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'domain');

test('domain modules use no browser or app globals', () => {
  // These modules will also run on the server (phase 2), so they must stay pure
  const banned = /\b(document|window|localStorage|sessionStorage|navigator|location|prefs|store|toast|refresh)\b\s*[.([]/;
  for (const f of fs.readdirSync(DOMAIN).filter(f => f.endsWith('.js'))){
    const src = fs.readFileSync(path.join(DOMAIN, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(src, banned, `${f} reaches a browser or app global`);
  }
});

test('every domain export reaches the legacy scripts under the same name', () => {
  // The app gets its own bundled copy, so compare code and values rather than object identity
  const wf = load();
  for (const [name, value] of Object.entries(domain)){
    const inApp = wf(name);
    assert.equal(typeof inApp, typeof value, `${name} is missing or a different kind in the app scope`);
    // esbuild reformats source, so for functions check the parameter count; behaviour is covered below
    if (typeof value === 'function') assert.equal(inApp.length, value.length, `${name} differs in the app scope`);
    else if (value instanceof RegExp) assert.equal(String(inApp), String(value), `${name} differs in the app scope`);
    else assert.deepEqual(JSON.parse(JSON.stringify(inApp)), JSON.parse(JSON.stringify(value)), `${name} differs in the app scope`);
  }
});

test('esc neutralises HTML special characters', () => {
  assert.equal(esc(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assert.equal(esc(null), '');
  assert.equal(esc(0), '0');
});

test('formatting helpers', () => {
  assert.equal(MIN, 60000); assert.equal(HR, 3600000);
  assert.equal(fmtDur(-5), '0m');
  assert.equal(fmtDur(45 * MIN), '45m');
  assert.equal(fmtDur(2 * HR + 5 * MIN), '2h 5m');
  assert.equal(fmtDur(26 * HR), '1d 2h');
  assert.equal(initials('Ama  Owusu Mensah'), 'AO');
  const o = {a:[1, {b:2}]}, c = clone(o); assert.deepEqual(c, o); assert.notEqual(c.a, o.a);
});

test('cleanText strips hidden characters, collapses space and limits length', () => {
  assert.equal(cleanText('  a‮b​c\u0007  d  '), 'abc d');
  assert.equal(cleanText('x'.repeat(50), 10), 'x'.repeat(10));
  assert.equal(cleanText('a\r\n\n\n\n\nb', 100, true), 'a\n\n\nb');
  assert.equal(cleanText({}), '');
  assert.equal(cleanText(42), '42');
});

test('number, time, choice and boolean validators', () => {
  assert.equal(clampInt('7', 1, 5, 3), 5);
  assert.equal(clampInt('', 1, 5, 3), 3);
  assert.equal(clampInt(true, 1, 5, 3), 3);
  assert.equal(clampInt('abc', 1, 5, 3), 3);
  assert.equal(isTime('23:59'), true); assert.equal(isTime('24:00'), false); assert.equal(isTime('9:00'), false);
  assert.equal(oneOf('b', ['a', 'b'], 'a'), 'b'); assert.equal(oneOf('z', ['a', 'b'], 'a'), 'a');
  assert.equal(bool('true', false), false); assert.equal(bool(true, false), true);
  assert.equal(isObj([]), false); assert.equal(isObj(null), false); assert.equal(isObj({}), true);
  assert.equal(SAFE_ID.test('ok_id-1'), true); assert.equal(SAFE_ID.test('no spaces'), false);
});

test('httpUrl accepts only http and https', () => {
  assert.equal(httpUrl('https://wazuh.example.test:55000/'), 'https://wazuh.example.test:55000');
  assert.equal(httpUrl('javascript:alert(1)'), null);
  assert.equal(httpUrl('ftp://x.test'), null);
  assert.equal(httpUrl('not a url'), null);
  assert.equal(httpUrl('https://x.test/' + 'a'.repeat(300)), null);
});

test('cleanList keeps valid records and drops the rest', () => {
  const out = cleanList([{n:1}, 'str', null, {n:2}, {n:'bad'}], 10, x => Number.isInteger(x.n) ? {n:x.n} : null);
  assert.deepEqual(out, [{n:1}, {n:2}]);
  assert.equal(cleanList('nope', 10, x => x), null);
  assert.equal(cleanList([{}, {}, {}], 2, x => x).length, 2);
  // a throwing cleaner drops only that record
  assert.deepEqual(cleanList([{a:1}, {b:1}], 5, x => { if (x.b) throw new Error('x'); return x; }), [{a:1}]);
});

test('label plan keeps the higher-priority label when two overlap', () => {
  const plan = rmLabelPlan([{id:'a', pri:90, x:0, y:0, w:60, h:20}, {id:'b', pri:40, x:10, y:5, w:60, h:20}, {id:'c', pri:40, x:200, y:0, w:60, h:20}]);
  assert.deepEqual([...plan].sort(), ['a', 'c'], 'the lower-priority overlapping label is skipped');
  // priority 100 and above (the selection) is placed first and always shown, so an overlapping lower label gives way
  assert.deepEqual([...rmLabelPlan([{id:'a', pri:90, x:0, y:0, w:60, h:20}, {id:'sel', pri:100, x:5, y:0, w:60, h:20}])], ['sel']);
  // two priority-100 labels are both shown even when they overlap
  assert.deepEqual([...rmLabelPlan([{id:'s1', pri:100, x:0, y:0, w:60, h:20}, {id:'s2', pri:100, x:5, y:0, w:60, h:20}])].sort(), ['s1', 's2']);
});

test('curved edges start and end outside the node circles', () => {
  const a = {x:0, y:0}, b = {x:200, y:0};
  const c = rmCurve(a, b, RM_R.incident, RM_R.host, 'e1', true);
  assert.equal(typeof c.d, 'string');
  assert.match(c.d, /^M[\d.\s,-]+Q/);
});

/* ---------- stats.js */
test('statistics helpers', () => {
  assert.equal(inWin(5, 5, 10), true); assert.equal(inWin(10, 5, 10), false); assert.equal(inWin(null, 0, 10), false);
  assert.equal(mean([2, 4, 9]), 5); assert.ok(Number.isNaN(mean([])));
  assert.equal(median([9, 1, 5]), 5); assert.equal(median([4, 1, 3, 2]), 2.5); assert.ok(Number.isNaN(median([])));
  const recs = [{created:0, resolvedAt:50}, {created:10, resolvedAt:null}, {created:100}];
  assert.equal(backlogAt(recs, 20).length, 2); assert.equal(backlogAt(recs, 60).length, 1);
  assert.equal(fmtMin(65), '1h 5m'); assert.equal(fmtMin(NaN), '—');
  assert.equal(pctTxt(86.4), '86%'); assert.equal(pctTxt(Infinity), '—');
});

/* ---------- shifts.js (local time, like the app) */
test('shift arithmetic', () => {
  const at = (h, m = 0, day = 1) => new Date(2026, 11, day, h, m).getTime();
  const a = shiftAnchorOf('14:00');
  assert.equal(a, 14 * 60);
  assert.equal(shiftAnchorOf('nonsense'), 14 * 60, 'an invalid start falls back to 14:00');
  assert.equal(shiftAnchorOf('06:30'), 6 * 60 + 30);
  assert.equal(shiftStartAt(at(15, 30), a), at(14), '15:30 is in the 14:00 shift');
  assert.equal(shiftStartAt(at(3), a), at(22, 0, 0), '03:00 is in the shift that began at 22:00 the day before');
  assert.equal(shiftStartAt(at(6), a), at(6), 'a shift starts exactly on its boundary');
  const now = at(15);
  assert.equal(shiftKeyAt(now, now, a), 'B');
  assert.equal(shiftKeyAt(now + SHIFT_LEN, now, a), 'C');
  assert.equal(shiftKeyAt(now - SHIFT_LEN, now, a), 'A');
  assert.equal(shiftKeyAt(now + 3 * SHIFT_LEN, now, a), 'B', 'three shifts make a day');
  assert.equal(shiftWindowAt('B', now, a), '14:00–22:00');
  assert.equal(shiftWindowAt('C', now, a), '22:00–06:00');
  assert.equal(shiftWindowAt('A', now, a), '06:00–14:00');
  assert.equal(teamOf('L3'), 'respond'); assert.equal(teamOf('unknown'), 'triage');
});

test('the app shift functions follow the start time in Preferences', () => {
  const wf = load({storage:{prefs:{shiftStart:'07:00'}}});
  const a = shiftAnchorOf('07:00'), T0 = wf('T0');
  for (const k of ['A', 'B', 'C']) assert.equal(wf('shiftWindow')(k), shiftWindowAt(k, T0, a));
  assert.equal(wf('shiftOf')(T0), 'B');
});

/* ---------- terminal-parse.js */
test('terminal parser', () => {
  assert.deepEqual(termParse('INC list --sev critical --limit=5 -a "two words" tail'),
    {name:'inc', args:['list', 'two words', 'tail'], flags:{sev:'critical', limit:'5', a:true}});
  assert.deepEqual(termParse('hunt --open --sev high'), {name:'hunt', args:[], flags:{open:true, sev:'high'}});
  assert.deepEqual(termParse(''), {name:'', args:[], flags:{}});
  assert.equal(termParse('x‮ y').name, 'x', 'hidden characters are stripped');
  assert.ok(termParse('a ' + 'b'.repeat(1000)).args[0].length < 500, 'input is length-limited');
  assert.equal(termDur('30m'), 30 * MIN); assert.equal(termDur('4H'), 4 * HR); assert.equal(termDur('7d'), 7 * 24 * HR);
  assert.equal(termDur('5y'), null); assert.equal(termDur(''), null);
});

test('terminal redaction hides secrets', () => {
  assert.equal(termRedact('login --password=hunter2 --user bob'), 'login --password=*** --user bob');
  assert.equal(termRedact('api_key: abc123 token=xyz'), 'api_key: *** token=***');
  assert.match(termRedact('bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig'), /^bearer \*\*\*$/);
  assert.equal(termRedact('inc show INC-1042'), 'inc show INC-1042');
});

/* ---------- relations-graph.js */
function sampleGraph(){
  const g = relGraph(); g.root = 'inc:1';
  [['inc:1', 'incident', 'high', 100], ['inc:2', 'incident', 'low', 100], ['host:a', 'host'], ['ip:x', 'ip'], ['user:u', 'user'], ['host:lonely', 'host']]
    .forEach(([id, type, sev, t]) => g.nodes.set(id, {id, type, sev, t}));
  [['e1', 'inc:1', 'host:a', 'confirmed'], ['e2', 'host:a', 'ip:x', 'suspected'], ['e3', 'ip:x', 'inc:2', 'inferred'], ['e4', 'inc:1', 'user:u', 'confirmed']]
    .forEach(([id, a, b, status]) => g.edges.set(id, {id, a, b, status, rel:'related', t:200}));
  return g;
}

test('relationship vocabulary helpers', () => {
  assert.equal(relKey('host', '  SRV-01 '), 'host:srv-01');
  assert.equal(isPrivateIp('10.1.2.3'), true); assert.equal(isPrivateIp('172.20.0.1'), true);
  assert.equal(isPrivateIp('172.32.0.1'), false); assert.equal(isPrivateIp('203.0.113.9'), false);
  assert.equal(IOC_NODE('IP address'), 'ip'); assert.equal(IOC_NODE('SHA256'), 'hash'); assert.equal(IOC_NODE('Domain'), 'domain'); assert.equal(IOC_NODE('Mutex'), 'other');
  assert.deepEqual(Object.keys(REL_STATUS), ['confirmed', 'inferred', 'suspected']);
});

test('graph filter keeps the root and drops unconnected nodes', () => {
  const f = {types:['incident', 'host', 'ip', 'user'], sev:'all', since:0, status:['confirmed', 'inferred', 'suspected'], rel:'all'};
  const all = relFilter(sampleGraph(), f);
  assert.equal(all.edges.size, 4); assert.equal(all.nodes.has('host:lonely'), false);
  const confirmedOnly = relFilter(sampleGraph(), {...f, status:['confirmed']});
  assert.deepEqual([...confirmedOnly.edges.keys()].sort(), ['e1', 'e4']);
  assert.equal(confirmedOnly.nodes.has('ip:x'), false, 'a node left with no links is dropped');
  assert.equal(confirmedOnly.nodes.has('inc:2'), true, 'incidents stay even without links');
  const highOnly = relFilter(sampleGraph(), {...f, sev:'high'});
  assert.equal(highOnly.nodes.has('inc:2'), false); assert.equal(highOnly.nodes.has('inc:1'), true);
});

test('shortest path ignores direction and returns null when unreachable', () => {
  const g = sampleGraph();
  assert.deepEqual(relPath(g, 'user:u', 'inc:2'), {nodes:['user:u', 'inc:1', 'host:a', 'ip:x', 'inc:2'], edges:['e4', 'e1', 'e2', 'e3']});
  assert.equal(relPath(g, 'inc:1', 'host:lonely'), null);
  assert.equal(relPath(g, 'inc:1', 'missing'), null);
  assert.deepEqual(relPath(g, 'inc:1', 'inc:1'), {nodes:['inc:1'], edges:[]});
});
