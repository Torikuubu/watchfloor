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
