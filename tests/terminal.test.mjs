// Tests for the analyst terminal's interpreter. Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './harness.mjs';

const plain = x => JSON.parse(JSON.stringify(x));
// Runs a command and returns its output blocks as plain text lines
const runner = w => line => plain(w('termExecute')(line, {id:'t'}));
const text = blocks => blocks.map(b => b.s || (b.rows ? b.rows.map(r => r.join(' | ')).join('\n') : '') || (b.items ? b.items.map(i => i.label).join(' ') : '')).join('\n');
const asRole = (w, role) => { const u = w('USERS').find(x => x.role === role && x.active); w(`meId = ${JSON.stringify(u.id)}`); return u; };

test('parser handles quotes, long and short flags', () => {
  const w = load();
  assert.deepEqual(plain(w('termParse')('note INC-1 "two words" --yes --limit=5 -h --sev high')), {name:'note', args:['INC-1', 'two words'], flags:{yes:true, limit:'5', h:true, sev:'high'}});
  assert.deepEqual(plain(w('termParse')('   ')), {name:'', args:[], flags:{}});
});

test('operating-system and unknown commands are refused with guidance', () => {
  const w = load(), run = runner(w);
  for (const c of ['rm -rf /', 'sudo cat /etc/shadow', 'bash -c "id"', 'curl http://x', 'powershell Get-Process']){
    const out = run(c);
    assert.equal(out[0].tone, 'err', c);
    assert.match(out[0].s, /operating-system command/, c);
  }
  assert.match(text(run('isolate wks-fin-12')), /restricted/i);
  const typo = run('incidnets');
  assert.match(typo[0].s, /Command not found/);
  assert.match(typo[1].s, /incidents/);
});

test('read commands return the sample data', () => {
  const w = load(), run = runner(w), incidents = w('incidents');
  const open = incidents.filter(w('isOpen'));
  const list = run('incidents --limit 200');
  assert.equal(list.find(b => b.k === 'table').rows.length, open.length);
  const crit = run('incidents --sev critical --status all').find(b => b.k === 'table');
  assert.ok(crit.rows.every(r => r[1] === 'Critical'));
  const inc = incidents[0];
  assert.match(text(run(`incident ${inc.id}`)), new RegExp(inc.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(text(run(`incident ${inc.id.replace('INC-', '')}`)), new RegExp(inc.id), 'bare number works');
  assert.match(text(run(`host ${inc.host}`)), new RegExp(inc.host));
  assert.match(text(run('lookup 203.0.113.45')), /Malicious/);
  assert.match(text(run('lookup 5e0a1c7f9d24b8e63a17c0f4d92b6e85a3c1f07d64e9b2a8c5f13e70d9a46b21')), /SHA-256/);
  assert.match(text(run('lookup not_an_ioc')), /not an IP address/);
  assert.match(text(run('user a.osei')), /Akosua Osei/);
  const logs = run('logs type:auth action:login_failure').find(b => b.k === 'table');
  assert.ok(logs.rows.every(r => r[3] === 'auth'));
  assert.ok(run('analysts').find(b => b.k === 'table').rows.length > 10);
  assert.ok(run('playbooks').find(b => b.k === 'table').rows.length > 3);
  assert.match(text(run('incident INC-9')), /No incident/);
  assert.match(text(run('alerts --since banana')), /duration/);
});

test('commands respect the role: a viewer cannot use the terminal', () => {
  const w = load(), run = runner(w);
  asRole(w, 'viewer');
  assert.match(run('incidents')[0].s, /Permission denied/);
  assert.equal(w('audit')[0].kind, 'terminal');
  assert.match(w('audit')[0].text, /denied/);
});

test('commands respect the role: an L1 analyst cannot assign', () => {
  const w = load(), run = runner(w);
  asRole(w, 'l1');
  const inc = w('incidents').find(w('isOpen'));
  assert.match(run(`assign ${inc.id} lina --yes`)[0].s, /Permission denied/);
  assert.ok(run('incidents').some(b => b.k === 'table'), 'but can still read');
});

test('changing data needs --yes, then really changes the incident', () => {
  const w = load(), run = runner(w);
  const inc = w('incidents').find(i => w('isOpen')(i) && !i.assignee) || w('incidents').find(w('isOpen'));
  const before = inc.assignee;
  const preview = run(`assign ${inc.id} lina`);
  assert.equal(inc.assignee, before, 'nothing changes without --yes');
  assert.match(text(preview), /--yes/);
  run(`assign ${inc.id} lina --yes`);
  assert.equal(w('analystById')[inc.assignee].name, 'Lina Haddad');
  const notes = inc.notes.length;
  run(`note ${inc.id} "Checked the proxy logs" --yes`);
  assert.equal(inc.notes.length, notes + 1);
  assert.equal(inc.notes.at(-1).text, 'Checked the proxy logs');
});

test('run requests a simulated automation through the approval flow', () => {
  const w = load(), run = runner(w);
  const inc = w('incidents').find(i => w('isOpen')(i) && i.actions.some(x => /^Isolate/.test(x.text) && x.state === 'planned' && !w('RUNS').some(r => r.act === x.id)));
  const k = inc.actions.findIndex(x => /^Isolate/.test(x.text) && x.state === 'planned') + 1;
  const runs = w('RUNS').length;
  assert.match(text(run(`run ${inc.id} ${k}`)), /Restricted operation/);
  assert.equal(w('RUNS').length, runs);
  run(`run ${inc.id} ${k} --yes`);
  assert.equal(w('RUNS').length, runs + 1);
  assert.equal(w('RUNS')[0].state, 'pending', 'isolation waits for a second person');
  assert.match(text(run(`run ${inc.id} ${k} --yes`)), /already waiting/);
});

test('commands are written to the audit log, with secrets masked', () => {
  const w = load(), run = runner(w);
  run('lookup 203.0.113.45');
  assert.equal(w('audit')[0].kind, 'terminal');
  assert.equal(w('audit')[0].text, 'Terminal: lookup 203.0.113.45');
  run('logs password=hunter2 token: abc123');
  assert.ok(!w('audit')[0].text.includes('hunter2') && !w('audit')[0].text.includes('abc123'));
  assert.ok(!plain(w('termHistory')).some(h => h.includes('hunter2')));
  const n = w('audit').length;
  run('assign INC-4120 lina');
  assert.equal(w('audit').length, n, 'an unconfirmed change is not logged as done');
});

test('help covers every command and marks ones the role cannot use', () => {
  const w = load(), run = runner(w);
  const names = Object.keys(w('TERM_COMMANDS'));
  const h = text(run('help'));
  for (const n of names) assert.ok(h.includes(n), n);
  asRole(w, 'l1');
  assert.match(text(run('help assign')), /not available to your role/);
});
