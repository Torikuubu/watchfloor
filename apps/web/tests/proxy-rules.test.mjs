// The API-mode dev server forwards every API write the web app makes, and nothing else.
// When the API gains a write endpoint, add it to scripts/proxy-rules.mjs and to WRITES below.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {forwards, PROXIED} from '../scripts/proxy-rules.mjs';

// Every POST the web app sends in API mode
const WRITES = [
  '/auth/logout',
  '/api/v1/incidents',                          // create (07c createIncident)
  '/api/v1/incidents/INC-4131/commands',        // incident commands (07c apiCommand)
  '/api/v1/incidents/INC-4131/runs',            // request an automation run (21b requestRun)
  '/api/v1/runs/RUN-1020/decision',             // approve or reject (21b approveRun)
  '/api/v1/alerts/990002/promote',              // promote an alert (07c promoteAlertOnServer)
  '/api/v1/handovers',                          // sign a handover (19 signOnServer)
  '/api/v1/settings/targets',                   // the team's response targets (22c saveTeamTargets)
  '/api/v1/settings/shifts',                    // the team's shift times (22c bindTeamShifts)
  '/api/v1/chat/test',                          // a Teams/Slack test message (22c bindServerChatPane)
  '/api/v1/users/cmabc123def',                  // account changes (24b accessChange)
  '/api/v1/roles/l1',                           // role permissions (24b accessChange)
  '/api/v1/people/a1',                          // seating and presence (22c changePerson)
  '/api/v1/incidents/INC-4131/evidence/INC-4131-e0/file', // an evidence file (22c attachEvidenceFile)
];

test('every write the web app makes is forwarded', () => {
  for (const url of WRITES) assert.ok(forwards('POST', url), url);
});

test('reads are forwarded; other writes and methods are not', () => {
  assert.ok(forwards('GET', '/api/v1/runs?state=pending'));
  for (const url of ['/api/v1/runs', '/api/v1/runs/RUN-1/decision/extra', '/api/v1/incidents/INC-1/delete', '/api/v1/users', '/api/v1/admin',
    '/api/v1/incidents/x/commands', '/api/v1/runs/1020/decision', '/api/v1/alerts/abc/promote', '/api/v1/alerts/1/promote/x']) assert.ok(!forwards('POST', url), url);
  for (const method of ['PUT', 'PATCH', 'DELETE']) assert.ok(!forwards(method, '/api/v1/incidents/INC-1/commands'), method);
});

test('only /api/ and /auth/ go to the API', () => {
  assert.ok(PROXIED.test('/api/v1/health'));
  assert.ok(PROXIED.test('/auth/callback?code=x'));
  assert.ok(!PROXIED.test('/index.html'));
  assert.ok(!PROXIED.test('/apix/v1'));
});

test('the headers the web app needs are passed on, and no others', async () => {
  const {FORWARD_HEADERS} = await import('../scripts/proxy-rules.mjs');
  for (const h of ['cookie', 'origin', 'content-type', 'x-file-name']) assert.ok(FORWARD_HEADERS.includes(h), h);
  for (const h of ['authorization', 'x-forwarded-for', 'host']) assert.ok(!FORWARD_HEADERS.includes(h), h);
});
