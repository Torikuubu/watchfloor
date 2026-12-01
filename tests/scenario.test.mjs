// End-to-end scenario: suspicious logins → correlation → incident → assignment → investigation
// in the workspace and terminal → notes and evidence → escalation and simulated response with
// approval → closure → notifications, analytics, handover and a reload all agree.
// Drives the real application functions in one loaded instance. Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './harness.mjs';

const plain = x => JSON.parse(JSON.stringify(x));
const text = blocks => plain(blocks).map(b => b.s || (b.rows ? b.rows.map(r => r.join(' | ')).join('\n') : '')).join('\n');
const HR = 3600000;

test('a brute-force-then-sudo story flows through every part of Watchfloor', () => {
  const w = load();
  w(`Math.random = (() => { let s = 11; return () => (s = (s * 16807) % 2147483647) / 2147483647; })()`);
  const session = {id:'e2e', ctx:null};
  const term = line => w('termExecute')(line, session);
  const notifKeys = () => plain(w('attentionItems')().map(a => a.key));
  const ov24 = () => { w("ovState.range = '24h'; ovState.sev = 'all'"); return w('ovStat')(w('ovBuckets')(), w('HIST_N') - 24, w('HIST_N')); };

  // 1–3. Failed logins, a success and sudo arrive; the correlator builds one incident and raises it to critical
  let inc = null;
  for (let k = 0; k < 40 && !(inc && inc.severity === 'critical'); k++){
    const batch = w('storyTick')();
    batch.forEach(a => w('alerts').unshift(a));
    w('correlate')(batch);
    inc = w('incidents').find(i => i.corrKey && i.corrKey.startsWith('acct:'));
  }
  assert.ok(inc, 'correlated incident created');
  assert.equal(inc.severity, 'critical', 'raised after privilege use');
  assert.ok(inc.chain.length >= 10, 'failures, success and sudo are all linked');
  assert.ok(inc.chain.every(c => w('alerts').find(a => a.id === c.id).promoted === inc.id), 'alerts point back at the incident');
  assert.match(inc.timeline.at(-1).text, /Severity raised to Critical/);
  assert.ok(notifKeys().includes('crit:' + inc.id) && notifKeys().includes('unassigned:' + inc.id), 'notification centre shows it once, as critical and unassigned');
  const before = ov24();

  // 4. An analyst is assigned from the terminal
  assert.match(text(term(`assign ${inc.id} lina --yes`)), /assigned to Lina Haddad/);
  assert.equal(inc.assignee, 'a3');
  assert.ok(!notifKeys().includes('unassigned:' + inc.id), 'unassigned notice cleared');

  // 5. Investigation in the terminal with the incident as context
  term(`context ${inc.id}`);
  assert.equal(session.ctx, inc.id);
  assert.match(text(term('incident')), new RegExp(inc.id));
  assert.match(text(term('host')), new RegExp(inc.host));
  assert.match(text(term(`lookup ${inc.ip}`)), /Seen \d+ time|Malicious|Suspicious/);
  assert.match(text(term('incidents --severity high')), /Unknown option --severity/, 'a mistyped option is reported, not ignored');

  // 6. Notes and evidence
  term('note "Source address appears on the abuse feed; svc-deploy logged in after 13 failures" --yes');
  assert.match(inc.notes.at(-1).text, /abuse feed/);
  inc.evidence.push({name:'auth.log export 02:00–now', kind:'Log export', by:w('meName')(), t:Date.now()});
  w('logActivity')(inc, 'Evidence recorded: auth.log export 02:00–now');

  // 7. Escalation and simulated response: block (no approval) and disable account (needs a second person)
  w('escalate')(inc, 'a1');
  assert.equal(inc.escalation, 'a1'); assert.ok(inc.escalatedAt);
  const kBlock = inc.actions.findIndex(x => /^Block/.test(x.text)) + 1, kDisable = inc.actions.findIndex(x => /^Disable/.test(x.text)) + 1;
  term(`run ${kBlock} --yes`);
  const block = w('RUNS').find(r => r.inc === inc.id && r.kind === 'block');
  assert.equal(block.state, 'running');
  w('finishRun')(block);
  term(`run ${kDisable} --yes`);
  const disable = w('RUNS').find(r => r.inc === inc.id && r.kind === 'disable');
  assert.equal(disable.state, 'pending');
  w('approveRun')(disable, true);
  assert.equal(disable.state, 'pending', 'the requester cannot approve their own run');
  const manager = w('USERS').find(u => u.role === 'manager' && u.active);
  w(`meId = ${JSON.stringify(manager.id)}`);
  assert.ok(notifKeys().includes('approval:' + disable.id), 'the approver sees it in the notification centre');
  w('approveRun')(disable, true);
  w('finishRun')(disable);
  w('meId = REAL_USER');
  assert.ok(['succeeded', 'failed'].includes(disable.state));
  assert.ok(inc.respondAt, 'containment time recorded');

  // 8. Closure
  w('closeIncident')(inc, 'tp_contained', 'Blocked the source address and disabled svc-deploy; moving SSH to keys only.');
  assert.equal(inc.status, 'resolved');
  assert.ok(!notifKeys().some(k => k.endsWith(':' + inc.id)), 'no notices left for a closed incident');

  // 9. Every view's data agrees
  const after = ov24();
  assert.equal(after.opened, before.opened, 'overview: same incident, not counted twice');
  assert.equal(after.closed, before.closed + 1, 'overview: one more resolved');
  const rec = plain(w('anRecords')().find(r => r.id === inc.id));
  assert.equal(rec.owner, 'a3'); assert.equal(rec.esc.to, 'a1'); assert.ok(rec.resolvedAt && rec.respondAt && rec.ackAt);
  const win = {a:Date.now() - 24 * HR, b:Date.now() + 1};
  const lina = w('anPerson')(w('rosterById').a3, w('anRecords')(), win);
  assert.ok(lina.resolved >= 1 && lina.assigned >= 1, 'analytics credits the owner');
  const linaAct = plain(w('anActivity')(w('rosterById').a3, win.a, win.b));
  assert.ok(linaAct.some(e => e.kind === 'assignment' && e.inc === inc.id), 'owner timeline shows the assignment');
  const amaAct = plain(w('anActivity')(w('rosterById').a1, win.a, win.b));
  assert.ok(amaAct.some(e => e.kind === 'escalation' && e.inc === inc.id), 'escalation owner timeline shows it');
  const ho = w('handoverData')();
  assert.ok(ho.closed.some(i => i.id === inc.id), 'handover lists it as closed this shift');
  assert.ok(ho.events.some(e => e.inc.id === inc.id && /Closed/.test(e.text)), 'handover activity includes the closure');
  assert.ok(plain(w('audit')).some(e => e.kind === 'terminal' && e.text.includes(`assign ${inc.id}`)), 'terminal use is audited');
  assert.match(text(term('incidents --status closed --limit 200')), new RegExp(inc.id), 'terminal lists it as closed');

  // 10. A reload keeps all of it
  assert.ok(w('saveWorldNow')());
  const w2 = load({storage:Object.fromEntries([...w.storage].map(([k, v]) => [k.replace(/^watchfloor:/, ''), v]))});
  const j = w2('incidents').find(i => i.id === inc.id);
  assert.equal(j.status, 'resolved'); assert.equal(j.assignee, 'a3'); assert.equal(j.escalation, 'a1');
  assert.equal(j.notes.length, inc.notes.length); assert.equal(j.evidence.length, inc.evidence.length);
  assert.equal(j.closure.lessons, inc.closure.lessons);
  assert.deepEqual(plain(w2('RUNS').filter(r => r.inc === inc.id).map(r => r.state)).sort(), plain(w('RUNS').filter(r => r.inc === inc.id).map(r => r.state)).sort());
});

test('notification centre: one notice per situation, read state kept, permissions respected', () => {
  const w = load();
  w('notify')('New critical incident', 'INC-1 · x', 'var(--crit)', null);
  w('notify')('New critical incident', 'INC-1 · x again', 'var(--crit)', null);
  assert.equal(plain(w('notes')).filter(n => n.title === 'New critical incident').length, 1, 'repeated event within 10 minutes is merged');
  const key = w('attentionItems')()[0].key;
  w('notifRead').add(key); w('saveNotif')();
  const w2 = load({storage:Object.fromEntries([...w.storage].map(([k, v]) => [k.replace(/^watchfloor:/, ''), v]))});
  assert.ok(w2('notifRead').has(key), 'read state survives a reload');
  const viewer = w('USERS').find(u => u.role === 'viewer' && u.active);
  w(`meId = ${JSON.stringify(viewer.id)}`);
  assert.ok(!plain(w('attentionItems')()).some(a => a.cat === 'approval' || a.cat === 'handover'), 'viewers do not get approval or handover notices');
});

test('terminal: options are checked, context fills in IDs, snippets run through the same checks', () => {
  const w = load(), s = {id:'t', ctx:null}, run = l => text(w('termExecute')(l, s));
  assert.match(run('incidents --sevrity high'), /Unknown option --sevrity[\s\S]*--sev/);
  assert.match(run('whoami --all'), /takes no options/);
  const id = w('incidents').find(w('isOpen')).id;
  run(`context ${id}`);
  assert.ok(run('actions').includes(`run ${id} <#> --yes`), 'actions uses the context');
  assert.match(run('context'), new RegExp(id));
  run('context clear'); assert.equal(s.ctx, null);
  assert.match(run('snippets save mine "incidents --owner none; agents"'), /Saved "mine"/);
  assert.match(run('snippets run mine'), /Running "mine"/);
  assert.match(run('snippets save bad "rm -rf /"'), /not a terminal command/);
  assert.match(run('snippets save loop "snippets run mine"'), /cannot run other snippets/);
  const l1 = w('USERS').find(u => u.role === 'l1' && u.active);
  w(`meId = ${JSON.stringify(l1.id)}`);
  w('termSnippets').push({name:'sneaky', cmds:[`assign ${id} lina --yes`]});
  assert.match(run('snippets run sneaky'), /Permission denied/, 'a snippet cannot do what the role cannot');
});

test('capacity outlook and bottlenecks come from the records', () => {
  const w = load(), recs = w('anRecords')();
  for (const f of plain(w('anForecast')(recs))){
    assert.ok(f.avg >= f.min && f.avg <= f.max, `${f.k} average within its range`);
    assert.ok(['good', 'warning', 'critical'].includes(f.status));
  }
  const bn = plain(w('anBottlenecks')(recs, w('anWindow')('7d')));
  assert.ok(bn.rows[0].n > 0 && bn.rows[0].owner > 0 && bn.rows[0].contain > 0 && bn.rows[0].resolve > 0);
});
