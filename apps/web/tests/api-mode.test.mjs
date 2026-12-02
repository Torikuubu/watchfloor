// The web app started from the API's workspace (API mode). Run with: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {worldFromWorkspace} from '../src/domain/workspace-map.js';
import {wrapBundle} from '../scripts/build.mjs';
import {load} from './harness.mjs';

const plain = x => JSON.parse(JSON.stringify(x));
const now = Date.now(), iso = t => new Date(t).toISOString();

// A small workspace in the shape of packages/contracts Workspace
function workspace(){
  const base = {
    title:'SSH brute force followed by successful login', severity:'high', status:'triage', priority:'P2', assignee:'Ama Owusu',
    host:'srv-web-01', tactic:'Credential Access', help:false, alertCount:3, created:iso(now - 3600e3), updated:iso(now - 60e3), resolvedAt:null, source:'sample',
    description:'Failed logins then a success', story:'', ip:'203.0.113.9', users:['svc-deploy'], systems:['srv-web-01'], escalation:null,
    incidentType:'SSH brute force followed by successful login', rule:40112, level:12, ruleGroups:'sshd', technique:'T1110', techniqueName:'Brute Force',
    ackAt:iso(now - 3000e3), respondAt:null, escalatedAt:null, escalatedBy:null, closure:null, completedSteps:['s1'],
    notes:[{t:iso(now - 120e3), text:'Checked the proxy logs', by:'Ama Owusu'}],
    timeline:[{t:iso(now - 3600e3), text:'Incident opened by correlation', by:'Correlation engine'}],
    indicators:[{type:'IP address', value:'203.0.113.9', verdict:'Malicious', note:'', firstSeen:iso(now - 3600e3)}],
    actions:[{id:'INC-90001-a0', kind:'Containment', text:'Block 203.0.113.9', state:'planned', by:null, changedAt:null}],
    evidence:[], links:[], correlatedAlerts:[{alert:990001, t:iso(now - 3600e3), rule:5710, level:5, description:'sshd: failed', count:42, reason:'same source', agent:'srv-web-01', ip:'203.0.113.9'}],
  };
  return {
    generatedAt:iso(now),
    incidents:[{...base, id:'INC-90001'}, {...base, id:'INC-90002', assignee:'Nobody We Know', incidentType:'Unknown type', status:'resolved', resolvedAt:iso(now - 30e3),
      closure:{reason:'tp_contained', lessons:'Patch it', by:'Ama Owusu', t:iso(now - 30e3)}}],
    alerts:[{id:990001, t:iso(now - 3600e3), level:5, rule:5710, description:'sshd: failed', agent:'srv-web-01', ip:'203.0.113.9', tactic:'Credential Access', incident:'INC-90001', source:'sample'},
      {id:990002, t:iso(now - 10e3), level:3, rule:5501, description:'PAM: session opened', agent:'vpn-gw-01', ip:'10.20.1.5', tactic:'', incident:null, source:'sample'}],
    // one run the signed-in person asked for, one someone else did (the same display name on purpose)
    runs:[
      {id:'RUN-2001', incident:'INC-90001', action:'INC-90001-a0', kind:'isolate', text:'Isolate wks-1', state:'pending', requestedBy:'Ada Admin', requestedAt:iso(now - 60e3),
        requestedByMe:true, approvedBy:null, decidedAt:null, finishedAt:null, log:[{t:iso(now - 60e3), text:'Requested by Ada Admin'}]},
      {id:'RUN-2002', incident:'INC-90001', action:'INC-90001-a0', kind:'disable', text:'Disable svc-x', state:'pending', requestedBy:'Ada Admin', requestedAt:iso(now - 120e3),
        requestedByMe:false, approvedBy:null, decidedAt:null, finishedAt:null, log:[]},
    ],
    handovers:[{id:7, t:iso(now - 7200e3), by:'Ama Owusu', shift:'Shift A', window:'06:00–14:00', to:'Shift B', shiftStart:iso(now - 9 * 3600e3),
      counts:{opened:3, closed:2, open:1, breached:0, help:0, down:1},
      incidents:[{id:'INC-90001', title:'SSH brute force followed by successful login', priority:'P2', owner:null, status:'in_progress', note:'Watch the VPN'}],
      observations:'Quiet', pending:'INC-90001: Block 203.0.113.9', nextSteps:'Check backups'}],
    settings:{targets:{sla:{critical:45, high:180, medium:720, low:2880}, ack:{critical:10, high:30, medium:120, low:480}}, updatedAt:iso(now - 3600e3), updatedBy:'Ada Admin'},
    // a1 and a2 have swapped desks on the server; a15 is back from being away (ADR-0010)
    people:[{id:'a1', name:'Ama Owusu', tier:'L3', role:'Incident responder', shift:'B', onFloor:true, desk:'A2', presence:'online'},
      {id:'a2', name:'Kwame Mensah', tier:'L1', role:'Triage analyst', shift:'B', onFloor:true, desk:'A1', presence:'away'},
      {id:'a15', name:'Marco Bianchi', tier:'L1', role:'Triage analyst', shift:'B', onFloor:true, desk:'C4', presence:'online'},
      {id:'xa1', name:'Adwoa Boakye', tier:'Lead', role:'', shift:'A', onFloor:false, desk:null, presence:'online'}],
    agents:[{id:'001', name:'srv-web-01', ip:'10.20.2.31', os:'Debian 12', group:'servers', version:'4.9.2', status:'disconnected',
      lastKeepAlive:iso(now - 7200e3), lastEvent:iso(now - 7300e3), eps:0, registered:iso(now - 90 * 864e5), source:'sample'}],
    alertHours:Array.from({length:336}, (_, i) => i % 24 === 0 ? 0 : 5 + (i % 3)),
    sources:[{name:'Sample data', kind:'sample', connected:true, description:'Generated demo data'}],
  };
}

test('the workspace maps to the snapshot shape', () => {
  const w = worldFromWorkspace(workspace(), {schemaVersion:2, analystId:n => (n === 'Ama Owusu' ? 'a1' : null), typeIndex:t => (t === 'Unknown type' ? 0 : 7)});
  const [a, b] = w.incidents;
  assert.equal(w.v, 2);
  assert.equal(a.assignee, 'a1'); assert.equal(b.assignee, null, 'an unknown name does not become someone else');
  assert.equal(a.tpl, 7); assert.equal(b.tpl, 0);
  assert.equal(a.created, now - 3600e3, 'times become milliseconds');
  assert.deepEqual(a.chain[0], {id:990001, t:now - 3600e3, rule:5710, level:5, desc:'sshd: failed', n:42, why:'same source', agent:'srv-web-01', ip:'203.0.113.9'});
  assert.equal(b.closure.lessons, 'Patch it');
  assert.equal(w.alerts[0].promoted, 'INC-90001'); assert.equal(w.alerts[1].promoted, false);
});

test('in API mode the app shows the API\'s incidents and alerts and saves nothing', () => {
  const wf = load({boot:{mode:'api', workspace:workspace()}});
  assert.equal(wf('API_MODE'), true);
  assert.deepEqual(plain(wf('incidents').map(i => i.id)), ['INC-90001', 'INC-90002']);
  const i = wf('incidents')[0];
  assert.equal(wf('analystById')[i.assignee].name, 'Ama Owusu');
  assert.equal(i.notes[0].text, 'Checked the proxy logs');
  assert.equal(wf('alerts').length, 2);
  // the server keeps the record: nothing goes to browser storage, and there is no "not saving" warning
  assert.equal(wf('storageState').ok, true);
  assert.equal(wf('saveWorldNow')(), true);
  assert.equal(wf.storage.has('watchfloor:world'), false);
});

/* ---------- API mode: store actions become commands (ADR-0003), against a fake server */
function withServer(respond){
  const wf = load({boot:{mode:'api', me:{username:'admin.dev', name:'Ada Admin', role:{id:'admin', name:'Administrator'}, permissions:['incidents.view', 'incidents.update', 'incidents.assign', 'incidents.close', 'automation.approve']},
    workspace:workspace()}});
  const sent = [], toasts = [];
  wf('globalThis').fetch = async (url, init) => { sent.push({url, method:init && init.method, body:init && init.body ? JSON.parse(init.body) : null}); return respond(url, init, sent.length); };
  wf("toast = (t, b) => { globalThis.__toasts.push(t + ': ' + b); }");
  wf('globalThis').__toasts = toasts;
  return {wf, sent, toasts};
}
const reply = (status, body) => ({ok:status < 300, status, json:async () => body});
// What the server would answer: the first workspace incident, with changes
const serverCopy = changes => ({...workspace().incidents[0], ...changes});

test('a change is sent as a command with the version it was based on, and nothing changes locally first', async () => {
  const {wf, sent} = withServer(() => reply(200, serverCopy({version:5, notes:[{t:iso(now), text:'Checked the proxy logs', by:'Ama Owusu'}, {t:iso(now), text:'From the server', by:'Ada Admin'}]})));
  const i = wf('incidents').find(x => x.id === 'INC-90001');
  i.version = 4;
  const p = wf('addNote')(i, '  From the server  ');
  assert.equal(i.notes.length, 1, 'not added locally before the server answers');
  assert.equal(await p, true);
  assert.deepEqual(plain(sent), [{url:'/api/v1/incidents/INC-90001/commands', method:'POST', body:{expectedVersion:4, command:{type:'addNote', text:'From the server'}}}]);
  assert.equal(i.version, 5, 'the same object now holds the server\'s copy');
  assert.equal(i.notes.at(-1).text, 'From the server');
});

test('assigning sends the analyst\'s name; closing sends the reason and lessons', async () => {
  const {wf, sent} = withServer(() => reply(200, serverCopy({version:2})));
  const i = wf('incidents').find(x => x.id === 'INC-90001');
  const lina = wf('ANALYSTS').find(a => a.name !== 'Ama Owusu');
  await wf('assign')(i, lina.id);
  await wf('closeIncident')(i, 'tp_contained', 'Patch the VPN');
  assert.deepEqual(plain(sent.map(s => s.body.command)), [{type:'assign', assignee:lina.name}, {type:'close', reason:'tp_contained', lessons:'Patch the VPN'}]);
});

test('a conflict shows the other person\'s change and says so', async () => {
  const {wf, toasts} = withServer(() => reply(409, {error:{code:'conflict', message:'stale'}, current:serverCopy({version:9, status:'contained'})}));
  const i = wf('incidents').find(x => x.id === 'INC-90001');
  assert.equal(await wf('setHelp')(i, true), false);
  assert.equal(i.version, 9);
  assert.equal(i.status, 'contained');
  assert.match(toasts[0], /Someone else changed this incident first/);
});

test('a refused change explains why; an unreachable server says so', async () => {
  const refused = withServer(() => reply(403, {error:{code:'forbidden', message:'Your role does not include "incidents.close".'}}));
  assert.equal(await refused.wf('reopenIncident')(refused.wf('incidents')[1]), false);
  assert.match(refused.toasts[0], /incidents\.close/);
  const down = withServer(() => { throw new TypeError('Failed to fetch'); });
  assert.equal(await down.wf('addNote')(down.wf('incidents')[0], 'x'), false);
  assert.match(down.toasts[0], /could not be reached/);
});

test('reviewing a link sends one command for both incidents', async () => {
  const {wf, sent} = withServer(() => reply(200, serverCopy({version:3})));
  const [a, b] = wf('incidents');
  assert.deepEqual(plain(wf('relReview')(a.id, b.id, 'confirmed', 'Same attacker IP')), {ok:true});
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(plain(sent.map(s => s.body.command)), [{type:'reviewLink', other:b.id, status:'confirmed', reason:'Same attacker IP'}]);
});

test('promoting an alert asks the server, then shows its incident and marks the alert', async () => {
  const made = serverCopy({id:'INC-90003', title:'PAM: session opened', severity:'low', status:'new', version:1});
  const {wf, sent, toasts} = withServer(() => reply(201, made));
  const al = wf('alerts').find(a => a.id === 990002);
  const inc = await wf('promoteAlert')(al);
  assert.deepEqual(plain(sent), [{url:'/api/v1/alerts/990002/promote', method:'POST', body:{}}]);
  assert.equal(inc.id, 'INC-90003');
  assert.equal(wf('incidents')[0].id, 'INC-90003');
  assert.equal(al.promoted, 'INC-90003');
  assert.match(toasts[0], /INC-90003 created/);
});

test('a refused promotion explains why and leaves the alert as it was', async () => {
  const {wf, toasts} = withServer(() => reply(409, {error:{code:'conflict', message:'Alert 990002 is already part of INC-90009.'}}));
  const al = wf('alerts').find(a => a.id === 990002);
  const before = wf('incidents').length;
  assert.equal(await wf('promoteAlert')(al), null);
  assert.equal(al.promoted, false);
  assert.equal(wf('incidents').length, before);
  assert.match(toasts[0], /already part of INC-90009/);
});

test('someone else\'s promotion marks the alert live; malformed events are ignored', () => {
  const {wf} = withServer(() => reply(200, {}));
  let es = null;
  wf('globalThis').EventSource = class { constructor(){ es = this; } close(){} };
  wf('startLiveUpdates')();
  const al = wf('alerts').find(a => a.id === 990002);
  es.onmessage({data:JSON.stringify({type:'alert.changed', id:990002, incident:'<img src=x>'})});
  es.onmessage({data:JSON.stringify({type:'alert.changed', id:'990002', incident:'INC-90004'})});
  assert.equal(al.promoted, false);
  es.onmessage({data:JSON.stringify({type:'alert.changed', id:990002, incident:'INC-90004'})});
  assert.equal(al.promoted, 'INC-90004');
});

test('in API mode the handovers are the server\'s, not the sample ones', () => {
  const wf = load({boot:{mode:'api', workspace:workspace()}});
  const list = plain(wf('handovers'));
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].incidents[0], {id:'INC-90001', title:'SSH brute force followed by successful login', priority:'P2', owner:'Unassigned', status:'In progress', note:'Watch the VPN'});
  assert.equal(list[0].id, 7);
  assert.equal(wf.storage.has('watchfloor:handovers'), false);
});

test('signing a handover sends the notes and what only this page knows; the server\'s record is shown', async () => {
  const signed = {...workspace().handovers[0], id:8, t:iso(now), by:'Ada Admin', shift:'Shift B', to:'Shift C', observations:'From the server'};
  const {wf, sent, toasts} = withServer(() => reply(201, signed));
  wf('renderHandover = () => {}');
  wf("hoDraft.incNotes['INC-90001'] = '  Waiting on the firewall team  '; hoDraft.incNotes['INC-90002'] = 'closed one'; hoDraft.observations = ' Quiet shift ';");
  await wf('signOnServer')(wf('handoverData')());
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/api/v1/handovers');
  const b = sent[0].body;
  assert.deepEqual(b.notes, {'INC-90001':'Waiting on the firewall team'}, 'only open incidents, trimmed');
  assert.equal(b.observations, 'Quiet shift');
  assert.equal(typeof b.breached, 'number'); assert.equal(typeof b.agentsDown, 'number');
  assert.ok(Date.parse(b.shiftStart) <= Date.now());
  assert.deepEqual(plain(wf('handovers').map(h => h.id)), [8, 7]);
  assert.equal(wf('hoDraft').observations, '', 'the draft is cleared once the server has it');
  assert.equal(wf.storage.has('watchfloor:handovers'), false);
  assert.match(toasts.at(-1), /Handover signed/);
});

test('a refused handover keeps the draft and says why', async () => {
  const {wf, toasts} = withServer(() => reply(403, {error:{code:'forbidden', message:'Your role does not include "handover.write".'}}));
  wf('renderHandover = () => {}');
  wf("hoDraft.observations = 'Keep me';");
  await wf('signOnServer')(wf('handoverData')());
  assert.equal(wf('hoDraft').observations, 'Keep me');
  assert.equal(wf('handovers').length, 1);
  assert.match(toasts[0], /handover\.write/);
});

test('someone else\'s handover is fetched when the server announces it', async () => {
  const other = {...workspace().handovers[0], id:9, by:'Kofi Mensah'};
  const {wf, sent} = withServer(() => reply(200, {items:[other, workspace().handovers[0]]}));
  let es = null;
  wf('globalThis').EventSource = class { constructor(){ es = this; } close(){} };
  wf('startLiveUpdates')();
  es.onmessage({data:JSON.stringify({type:'handover.signed', id:7})}); // already shown: nothing fetched
  assert.equal(sent.length, 0);
  es.onmessage({data:JSON.stringify({type:'handover.signed', id:9})});
  await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(plain(sent.map(s => s.url)), ['/api/v1/handovers']);
  assert.deepEqual(plain(wf('handovers').map(h => h.by)), ['Kofi Mensah', 'Ama Owusu']);
});

test('in API mode the response targets are the team\'s, from the server', () => {
  const wf = load({boot:{mode:'api', workspace:workspace()}});
  assert.equal(wf('prefs').sla.critical, 45);
  assert.equal(wf('prefs').ack.critical, 10);
  assert.equal(wf('teamTargetsMeta').updatedBy, 'Ada Admin');
  // a malformed answer changes nothing
  assert.equal(wf('applyTeamSettings')({targets:{sla:{critical:'soon'}}}), false);
  assert.equal(wf('prefs').sla.critical, 45);
});

test('changing a target sends the whole set to the server; a refusal keeps the old value', async () => {
  const stored = {targets:{sla:{critical:30, high:180, medium:720, low:2880}, ack:{critical:10, high:30, medium:120, low:480}}, updatedAt:iso(now), updatedBy:'Ada Admin'};
  const ok = withServer(() => reply(200, stored));
  assert.equal(await ok.wf('saveTeamTargets')('sla', 'critical', 30), true);
  assert.deepEqual(plain(ok.sent), [{url:'/api/v1/settings/targets', method:'POST', body:stored.targets}]);
  assert.equal(ok.wf('prefs').sla.critical, 30);
  const no = withServer(() => reply(403, {error:{code:'forbidden', message:'Your role does not include "settings.sla".'}}));
  assert.equal(await no.wf('saveTeamTargets')('sla', 'critical', 30), false);
  assert.equal(no.wf('prefs').sla.critical, 45);
  assert.match(no.toasts[0], /settings\.sla/);
});

test('in API mode Teams/Slack messages are the server\'s job: nothing is simulated in the page', () => {
  const {wf} = withServer(() => reply(200, {}));
  const before = wf('deliveries').length;
  wf('chatNotify')('critical', 'New critical incident', 'x', 'INC-90001');
  assert.equal(wf('deliveries').length, before);
});

test('when the team\'s targets change, the page fetches them', async () => {
  const fresh = {targets:{sla:{critical:20, high:180, medium:720, low:2880}, ack:{critical:5, high:30, medium:120, low:480}}, updatedAt:iso(now), updatedBy:'Kofi'};
  const {wf, sent} = withServer(() => reply(200, fresh));
  let es = null;
  wf('globalThis').EventSource = class { constructor(){ es = this; } close(){} };
  wf('startLiveUpdates')();
  es.onmessage({data:JSON.stringify({type:'settings.changed'})});
  await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(plain(sent.map(s => s.url)), ['/api/v1/settings']);
  assert.equal(wf('prefs').sla.critical, 20);
});

test('in API mode the shift times are the team\'s, shown in this computer\'s time', () => {
  const ws = workspace();
  ws.settings.shifts = {start:'14:00', timeZone:'Asia/Kolkata'};
  const wf = load({boot:{mode:'api', workspace:ws}});
  // 14:00 in Kolkata (UTC+5:30) is 08:30 UTC; the page shows it in this computer's own zone
  const d = new Date(); d.setUTCHours(8, 30, 0, 0);
  const local = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  assert.equal(wf('prefs').shiftStart, local);
  assert.deepEqual(plain(wf('teamShifts')), {start:'14:00', timeZone:'Asia/Kolkata'});
  // an invalid zone from the server is ignored
  assert.equal(wf('applyTeamSettings')({...ws.settings, shifts:{start:'14:00', timeZone:'Mars/Base'}}), true);
  assert.equal(wf('teamShifts').timeZone, 'Asia/Kolkata');
});

test('browser mode keeps personal targets and simulated deliveries', () => {
  const wf = load({});
  assert.equal(wf('SERVER_SETTINGS'), false);
  assert.equal(wf('prefs').sla.critical, 60);
  const before = wf('deliveries').length;
  wf('chatNotify')('critical', 'New critical incident', 'x', 'INC-1');
  assert.ok(wf('deliveries').length >= before);
});

test('changes without a server command yet are refused, not made only in this page', () => {
  const {wf, sent, toasts} = withServer(() => reply(200, {}));
  const before = wf('incidents').length;
  assert.equal(wf('addIncident')({id:'INC-1'}), null);
  assert.equal(wf('incidents').length, before);
  assert.equal(sent.length, 0);
  assert.match(toasts[0], /not available with the API yet/);
});

test('in API mode the live simulation stays off', () => {
  const api = load({boot:{mode:'api', workspace:workspace()}});
  api('restartLive')();
  assert.equal(api('liveTimer'), null);
  const browser = load();
  browser('restartLive')();
  assert.notEqual(browser('liveTimer'), null, 'browser mode still simulates');
});

test('when the API cannot be reached the page says so and uses its own sample data', () => {
  const wf = load({boot:{mode:'api', error:'HTTP 502'}});
  assert.ok(wf('incidents').length > 5, 'falls back to the generated sample');
  assert.match(wf('storageState').lastError, /could not be reached/);
  assert.equal(wf('saveWorldNow')(), false);
});

test('browser mode is unchanged', () => {
  const wf = load();
  assert.equal(wf('API_MODE'), false);
  assert.equal(wf('worldAdapter').name, 'browser');
  assert.equal(wf('saveWorldNow')(), true);
});

test('only the API build talks to the API; the artifact never does', () => {
  assert.doesNotMatch(wrapBundle("'use strict';\n", 'browser'), /fetch\(|\/api\/|\/auth\//);
  assert.match(wrapBundle("'use strict';\n", 'api'), /getJson\('\/api\/v1\/me'\)/);
  assert.throws(() => wrapBundle('', 'other'), /Unknown data mode/);
  // 'use strict' stays the first statement of the app function, so the app is strict in both modes
  assert.match(wrapBundle("'use strict';\nx", 'api'), /const start = WF_BOOT => \{\n'use strict';/);
});

/* ---------- The API-mode loader (scripts/api-loader.js), run against a fake browser */
import vm from 'node:vm';
import fs from 'node:fs';
const LOADER = fs.readFileSync(new URL('../scripts/api-loader.js', import.meta.url), 'utf8');

async function runLoader({search = '', hash = '#incidents', responses}){
  const calls = [], started = [], replaced = [];
  let gate = null;
  const el = tag => ({tag, textContent:'', className:'', type:'', children:[], addEventListener(){}, append(...c){ this.children.push(...c); }});
  const ctx = {
    URLSearchParams, encodeURIComponent, Promise, Error, Object, String, console:{error(){}},
    location:{search, hash, replace:u => replaced.push(u)},
    document:{title:'', createElement:el, body:{replaceChildren:b => { gate = b; }}},
    fetch:url => { calls.push(url); const r = responses[url]; if (r instanceof Error) return Promise.reject(r);
      return Promise.resolve({ok:r.status < 300, status:r.status, json:() => Promise.resolve(r.body)}); },
    start:b => started.push(b),
  };
  vm.runInNewContext(LOADER, ctx);
  await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  const text = gate ? gate.children.map(c => c.textContent).join(' | ') : null;
  return {calls, started, replaced, text, title:ctx.document.title};
}
const ME = {id:'u1', username:'analyst.dev', name:'Alex Analyst', role:{id:'l2', name:'SOC analyst (L2)'}, permissions:['incidents.view']};

test('loader: signed in with a role loads the workspace and starts the app', async () => {
  const r = await runLoader({responses:{'/api/v1/me':{status:200, body:ME}, '/api/v1/workspace':{status:200, body:{incidents:[]}}}});
  assert.deepEqual(r.calls, ['/api/v1/me', '/api/v1/workspace']);
  assert.equal(r.started.length, 1);
  assert.equal(r.started[0].me.username, 'analyst.dev');
});

test('loader: not signed in goes to sign-in and comes back to the same screen', async () => {
  const r = await runLoader({responses:{'/api/v1/me':{status:401, body:{}}}});
  assert.deepEqual(r.replaced, ['/auth/login?returnTo=%2F%23incidents']);
  assert.equal(r.started.length, 0);
});

test('loader: after signing out or a failed sign-in it does not loop back to the provider', async () => {
  const out = await runLoader({search:'?signedout=1', responses:{'/api/v1/me':{status:401, body:{}}}});
  assert.deepEqual(out.replaced, []);
  assert.match(out.text, /^Signed out/);
  const failed = await runLoader({search:'?signin=expired', responses:{'/api/v1/me':{status:401, body:{}}}});
  assert.deepEqual(failed.replaced, []);
  assert.match(failed.text, /took too long/);
});

test('loader: text from the address bar is never shown as given', async () => {
  const r = await runLoader({search:'?signin=%3Cimg%20src%3Dx%3E', responses:{'/api/v1/me':{status:401, body:{}}}});
  assert.doesNotMatch(r.text, /img/);
  assert.match(r.text, /unknown problem/);
});

test('loader: a person with no role sees why, and nothing is loaded', async () => {
  const r = await runLoader({responses:{'/api/v1/me':{status:200, body:{...ME, role:null, permissions:[]}}}});
  assert.deepEqual(r.calls, ['/api/v1/me']);
  assert.equal(r.started.length, 0);
  assert.match(r.text, /No role yet .*analyst\.dev.*Sign out/);
});

test('loader: an unreachable API starts the app in its error state', async () => {
  const r = await runLoader({responses:{'/api/v1/me':new TypeError('Failed to fetch')}});
  assert.equal(r.started.length, 1);
  assert.match(r.started[0].error, /Failed to fetch/);
});

test('in API mode the screen uses the server\'s permissions for the signed-in person', () => {
  const viewer = {...ME, role:{id:'viewer', name:'Read-only viewer'}, permissions:['incidents.view', 'reports.view']};
  const wf = load({boot:{mode:'api', me:viewer, workspace:workspace()}, storage:{access:{roles:[{id:'viewer', name:'Read-only viewer', perms:['admin.users']}]}}});
  assert.equal(wf('can')('incidents.view'), true);
  assert.equal(wf('can')('admin.users'), false, 'a role edited in this browser does not widen what the screen offers');
  assert.equal(wf('can')('incidents.update'), false);
  assert.equal(wf('me')().username, 'analyst.dev');
  const before = wf.storage.get('watchfloor:access');
  wf('saveAccess')();
  assert.equal(wf.storage.get('watchfloor:access'), before, 'nothing about the signed-in person is written to browser storage');
  assert.doesNotMatch(before, /analyst\.dev/);
});

test('in API mode, Users & roles loads the server\'s accounts and sends changes there', async () => {
  const users = [{id:'u1', username:'analyst.dev', name:'Alex Analyst', email:null, role:null, active:true, createdAt:iso(now), lastSeenAt:null}];
  const roles = [{id:'admin', name:'Administrator', description:'', permissions:[], locked:true, users:1}, {id:'l2', name:'SOC analyst (L2)', description:'', permissions:[], locked:false, users:0}];
  const {wf, sent} = withServer(url => reply(200, url.endsWith('/users') ? {items:users} : url.endsWith('/roles') ? {items:roles} : {...users[0], role:{id:'l2', name:'SOC analyst (L2)'}}));
  wf("current = 'access'");
  wf('renderAccess')();
  await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(plain(sent.map(s => s.url).sort()), ['/api/v1/roles', '/api/v1/users']);
  assert.equal(wf('apiAccess').users[0].username, 'analyst.dev');
  await wf('accessChange')('/api/v1/users/u1', {type:'setRole', role:'l2'}, 'done');
  const post = sent.find(s => s.method === 'POST');
  assert.deepEqual(plain(post), {url:'/api/v1/users/u1', method:'POST', body:{type:'setRole', role:'l2'}});
});

/* ---------- Automation runs and approvals through the API (ADR-0004) */
test('runs come from the server, and "who asked" is decided by account, not by name', () => {
  const {wf} = withServer(() => reply(200, {}));
  const ids = q => plain(q.map(r => r.id));
  // both runs carry the display name "Ada Admin"; only the account flag tells them apart
  assert.deepEqual(ids(wf('myRequests')()), ['RUN-2001']);
  assert.deepEqual(ids(wf('approvalsForMe')()), ['RUN-2002']);
});

test('requesting and deciding a run are sent to the server', async () => {
  const run = {id:'RUN-2003', incident:'INC-90001', action:'INC-90001-a0', kind:'isolate', text:'Isolate wks-1', state:'pending', requestedBy:'Ada Admin',
    requestedAt:iso(now), requestedByMe:true, approvedBy:null, decidedAt:null, finishedAt:null, log:[]};
  const {wf, sent} = withServer(url => reply(url.endsWith('/runs') ? 201 : 200, url.includes('/runs') ? run : serverCopy({})));
  const i = wf('incidents').find(x => x.id === 'INC-90001');
  i.actions = [{id:'INC-90001-a9', kind:'Containment', text:'Isolate wks-9 from the network', state:'planned', by:null}];
  await wf('requestRun')(i, i.actions[0]);
  assert.deepEqual(plain(sent[0]), {url:'/api/v1/incidents/INC-90001/runs', method:'POST', body:{action:'INC-90001-a9'}});
  assert.equal(wf('RUNS').find(r => r.id === 'RUN-2003').mine, true, 'the new run is listed as mine');
  sent.length = 0;
  await wf('approveRun')(wf('RUNS').find(r => r.id === 'RUN-2002'), true);
  assert.deepEqual(plain(sent[0]), {url:'/api/v1/runs/RUN-2002/decision', method:'POST', body:{approve:true}});
});

test('your own request is refused here too, before anything is sent', async () => {
  const {wf, sent, toasts} = withServer(() => reply(200, {}));
  await wf('approveRun')(wf('RUNS').find(r => r.id === 'RUN-2001'), true);
  assert.equal(sent.length, 0);
  assert.match(toasts[0], /someone else has to approve/);
});

/* ---------- The roster, agents and history from the server (ADR-0010) */
test("in API mode desks, presence and agent states are the server's", () => {
  const wf = load({boot:{mode:'api', workspace:workspace()}});
  const by = id => wf('analystById')[id];
  assert.deepEqual([by('a1').desk, by('a2').desk], ['A2', 'A1'], 'a swap applies whole, not one desk at a time');
  assert.equal(by('a2').presence, 'away');
  assert.equal(by('a15').presence, 'online');
  const ag = wf('AGENTS').find(a => a.id === '001');
  assert.equal(ag.status, 'disconnected');
  assert.equal(wf('agentState')(ag), 'disconnected');
});

test('in API mode the history is not generated: past incidents come from the server, alert volume too', () => {
  const ws = workspace();
  const wf = load({boot:{mode:'api', workspace:ws}});
  assert.equal(wf('HIST_INC').length, 0);
  assert.equal(wf('HIST_HANDOVERS').length, 0);
  assert.equal(wf('HIST').length, 336);
  assert.deepEqual(plain(wf('HIST').map(h => h.alerts)), ws.alertHours);
  assert.deepEqual(plain(wf('hourly')), ws.alertHours.slice(-24));
  // Analytics works from the server's incidents only
  assert.deepEqual(plain(wf('anRecords')().map(r => r.id)).sort(), ['INC-90001', 'INC-90002']);
});

test('browser mode still generates its sample history', () => {
  const wf = load({});
  assert.ok(wf('HIST_INC').length > 100);
  assert.ok(wf('HIST_HANDOVERS').length > 10);
});

test("moving someone sends it to the server and shows the server's seating", async () => {
  const after = workspace().people.map(p => p.id === 'a1' ? {...p, desk:'B4'} : p);
  const {wf, sent, toasts} = withServer(() => reply(200, {items:after}));
  wf('renderPrefs = () => {}; rebuildFloor3D = () => {}');
  assert.equal(await wf('changePerson')('a1', {desk:'B4'}), true);
  assert.deepEqual(plain(sent), [{url:'/api/v1/people/a1', method:'POST', body:{desk:'B4'}}]);
  assert.equal(wf('analystById').a1.desk, 'B4');
  assert.match(toasts.at(-1), /Seating updated/);
});

test('a refused move changes nothing and says why', async () => {
  const {wf, toasts} = withServer(() => reply(403, {error:{code:'forbidden', message:'Your role does not include "floor.manage".'}}));
  wf('renderPrefs = () => {}; rebuildFloor3D = () => {}');
  assert.equal(await wf('changePerson')('a1', {desk:'B4'}), false);
  assert.equal(wf('analystById').a1.desk, 'A2');
  assert.match(toasts[0], /floor\.manage/);
});

/* ---------- Accounts linked to analysts (ADR-0012) */
const asAnalyst = analyst => load({boot:{mode:'api', workspace:workspace(),
  me:{username:'ama', name:'Ama Owusu', role:{id:'l1', name:'Triage analyst (L1)'}, permissions:['incidents.view', 'floor.view'], analyst}}});

test("a linked account is that analyst: own presence only, nobody else's", () => {
  const wf = asAnalyst({id:'a1', name:'Ama Owusu'});
  assert.equal(wf('me')().analyst, 'a1');
  assert.equal(wf('canPresence')(wf('analystById').a1), true);
  assert.equal(wf('canPresence')(wf('analystById').a2), false);
});

test('an account with no link (or a link to someone not on this roster) is nobody on the floor', () => {
  for (const analyst of [null, undefined, {id:'gone', name:'Former analyst'}]) {
    const wf = asAnalyst(analyst);
    assert.equal(wf('me')().analyst, undefined);
    assert.equal(wf('canPresence')(wf('analystById').a1), false);
  }
});

test('"My status" in API mode asks the server, and shows what it answers', async () => {
  const {wf, sent} = withServer(() => reply(200, {items:workspace().people.map(p => p.id === 'a1' ? {...p, presence:'away'} : p)}));
  wf('renderPrefs = () => {}; rebuildFloor3D = () => {}');
  wf('BOOT').me.analyst = {id:'a1', name:'Ama Owusu'}; wf('linkSignedInAnalyst')();
  assert.equal(wf('me')().analyst, 'a1');
  assert.equal(await wf('changePerson')('a1', {presence:'away'}), true);
  assert.deepEqual(plain(sent), [{url:'/api/v1/people/a1', method:'POST', body:{presence:'away'}}]);
  assert.equal(wf('analystById').a1.presence, 'away');
});

test("someone else's seating change is fetched when the server announces it", async () => {
  const after = workspace().people.map(p => p.id === 'a2' ? {...p, presence:'online'} : p);
  const {wf, sent} = withServer(() => reply(200, {items:after}));
  wf('renderPrefs = () => {}; rebuildFloor3D = () => {}');
  let es = null;
  wf('globalThis').EventSource = class { constructor(){ es = this; } close(){} };
  wf('startLiveUpdates')();
  es.onmessage({data:JSON.stringify({type:'people.changed', id:'a2'})});
  await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(plain(sent.map(s => s.url)), ['/api/v1/people']);
  assert.equal(wf('analystById').a2.presence, 'online');
});

test("the floor plan's desks are the ones the server accepts (packages/contracts DESK_IDS)", () => {
  const src = fs.readFileSync(new URL('../../../packages/contracts/src/index.ts', import.meta.url), 'utf8');
  const ids = JSON.parse(src.match(/export const DESK_IDS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  assert.deepEqual(plain(load({})('DESKS').map(d => d.id)), ids);
});

test('server data the page cannot use is reported, never replaced by sample data in silence', () => {
  const ws = workspace();
  // every incident broken: the page must not show its own sample data as if it were the server's
  ws.incidents = ws.incidents.map(i => ({...i, correlatedAlerts:[]}));
  const wf = load({boot:{mode:'api', workspace:ws}});
  assert.equal(wf('storageState').ok, false);
  assert.match(wf('storageState').lastError, /did not pass this page's checks/);
});

test('past incidents owned by the off-shift crews keep their owner for Analytics', () => {
  const ws = workspace();
  ws.incidents[1] = {...ws.incidents[1], assignee:'Adwoa Boakye'};
  const wf = load({boot:{mode:'api', workspace:ws}});
  const inc = wf('incidents').find(i => i.id === 'INC-90002');
  assert.equal(inc.assignee, null, 'not someone on the floor');
  assert.equal(inc.owner, 'xa1');
  assert.equal(wf('anRecords')().find(r => r.id === 'INC-90002').owner, 'xa1');
});

/* ---------- Evidence files (ADR-0011) */
const withFiles = () => {
  const ws = workspace();
  ws.features = {evidenceFiles:true};
  ws.incidents[0] = {...ws.incidents[0], evidence:[
    {id:'INC-90001-e1', name:'Proxy log', kind:'Log export', detail:'', description:'', by:'Ama Owusu', t:iso(now - 60e3), collectedAt:null, source:'', entity:null, hash:null,
      file:{name:'proxy.log', size:2048, sha256:'a'.repeat(64), uploadedBy:'Ama Owusu', uploadedAt:iso(now - 30e3)}},
    {id:'INC-90001-e2', name:'Mail', kind:'Email', detail:'', description:'', by:'Ama Owusu', t:iso(now - 60e3), collectedAt:null, source:'', entity:null, hash:null, file:null}]};
  return ws;
};

test('evidence shows its file record with a download, or a way to attach one', () => {
  const wf = load({boot:{mode:'api', workspace:withFiles(), me:{username:'admin.dev', name:'Ada Admin', role:{id:'admin', name:'Administrator'}, permissions:['incidents.view', 'incidents.update']}}});
  const i = wf('incidents').find(x => x.id === 'INC-90001');
  assert.deepEqual(plain(i.evidence[0].file), {name:'proxy.log', size:2048, sha256:'a'.repeat(64), by:'Ama Owusu', t:now - 30e3});
  const html = wf('caseEvidenceHtml')(i, true);
  assert.match(html, /data-ev-download="INC-90001-e1"/);
  assert.match(html, /SHA-256 a{64}/);
  assert.match(html, /possibly malicious/);
  assert.match(html, /data-ev-attach="INC-90001-e2"/);
  assert.doesNotMatch(html, /data-ev-attach="INC-90001-e1"/, 'a file is never replaced');
});

test('without storage on the server, or in the browser build, there is nothing to attach', () => {
  const ws = withFiles(); ws.features = {evidenceFiles:false};
  const wf = load({boot:{mode:'api', workspace:ws}});
  assert.doesNotMatch(wf('caseEvidenceHtml')(wf('incidents').find(x => x.id === 'INC-90001'), true), /data-ev-attach/);
  const browser = load({});
  assert.equal(browser('EVIDENCE_FILES'), false);
});

test('attaching sends the bytes with the file name; the server answer is shown', async () => {
  const after = {...withFiles().incidents[0], version:7};
  const {wf, toasts} = withServer(() => reply(201, after));
  const calls = [];
  wf('globalThis').fetch = async (url, init) => { calls.push({url, method:init.method, headers:init.headers, body:init.body}); return reply(201, after); };
  const file = {name:'mail (1).eml', size:12};
  const ok = await wf('attachEvidenceFile')(wf('incidents').find(x => x.id === 'INC-90001'), 'INC-90001-e2', file);
  assert.equal(ok, true);
  assert.equal(calls[0].url, '/api/v1/incidents/INC-90001/evidence/INC-90001-e2/file');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['content-type'], 'application/octet-stream');
  assert.equal(calls[0].headers['x-file-name'], 'mail%20(1).eml');
  assert.equal(calls[0].body, file, 'the file itself, unchanged');
  assert.equal(wf('incidents').find(x => x.id === 'INC-90001').version, 7);
  assert.match(toasts.at(-1), /File attached/);
});

test('files over 25 MB are refused before anything is sent', async () => {
  const {wf, sent, toasts} = withServer(() => reply(201, {}));
  const ok = await wf('attachEvidenceFile')(wf('incidents')[0], 'x', {name:'disk.img', size:26 * 1024 * 1024});
  assert.equal(ok, false);
  assert.equal(sent.length, 0);
  assert.match(toasts[0], /up to 25 MB/);
});
