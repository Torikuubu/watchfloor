/* The permission matrix (docs/full-stack-plan.md, section 8): every route the API registers,
   tried signed out, signed in without a role, and as each built-in role. Signed out gets 401,
   a role without the permission gets 403, a role with it gets past the check.
   Every registered route must be in MATRIX: a new endpoint without an entry fails here, so
   no endpoint can be added without deciding who may use it.
   The services behind the routes are stubs that fail, so "allowed" means "got past the
   permission check" (a 500 from the stub, or a 400/404), never a real change. */
import {describe, expect, it} from 'vitest';
import {COMMAND_PERMISSION, DEFAULT_ROLES, type Permission} from '@watchfloor/contracts';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import {fakeAuth} from './fake-auth.ts';

type Access = 'public' | 'signedIn' | Permission | 'perCommand';
// METHOD path → who may use it. HEAD follows GET.
const MATRIX: Record<string, Access> = {
  'GET /': 'public',
  'GET /index.html': 'public',
  'GET /auth/login': 'public',
  'GET /auth/callback': 'public',
  'POST /auth/logout': 'public',
  'GET /api/v1/health': 'public',
  'GET /api/v1/me': 'signedIn',
  'GET /api/v1/data-sources': 'signedIn',
  'GET /api/v1/settings': 'signedIn',
  'GET /api/v1/workspace': 'incidents.view',
  'GET /api/v1/incidents': 'incidents.view',
  'GET /api/v1/incidents/:id': 'incidents.view',
  'GET /api/v1/alerts': 'incidents.view',
  'GET /api/v1/runs': 'incidents.view',
  'GET /api/v1/handovers': 'incidents.view',
  'GET /api/v1/events': 'incidents.view',
  'POST /api/v1/incidents': 'incidents.create',
  'POST /api/v1/alerts/:id/promote': 'incidents.create',
  'POST /api/v1/incidents/:id/commands': 'perCommand',
  'POST /api/v1/incidents/:id/runs': 'incidents.update',
  'POST /api/v1/runs/:id/decision': 'automation.approve',
  'POST /api/v1/handovers': 'handover.write',
  'POST /api/v1/settings/targets': 'settings.sla',
  'POST /api/v1/settings/shifts': 'settings.sla',
  'GET /api/v1/stats/daily': 'analytics.view',
  'GET /api/v1/chat': 'settings.integrations',
  'POST /api/v1/chat/test': 'settings.integrations',
  'GET /api/v1/users': 'admin.users',
  'GET /api/v1/roles': 'admin.users',
  'POST /api/v1/users/:id': 'admin.users',
  'POST /api/v1/roles/:id': 'admin.users',
  'GET /api/v1/retention': 'admin.users',
  'GET /api/v1/people': 'incidents.view',
  'POST /api/v1/people/:id': 'floor.manage',
  'POST /api/v1/incidents/:id/evidence/:evidenceId/file': 'incidents.update',
  'GET /api/v1/incidents/:id/evidence/:evidenceId/file': 'incidents.view',
};

// A valid example of every incident command: that endpoint checks the command's own permission
const NOW = new Date().toISOString();
const COMMANDS: Record<keyof typeof COMMAND_PERMISSION, object> = {
  assign: {type: 'assign', assignee: null},
  setStatus: {type: 'setStatus', status: 'in_progress'},
  close: {type: 'close', reason: 'benign', lessons: 'Nothing to add'},
  reopen: {type: 'reopen'},
  setHelp: {type: 'setHelp', on: true},
  escalate: {type: 'escalate', owner: null},
  addNote: {type: 'addNote', text: 'A note'},
  setPlaybookStep: {type: 'setPlaybookStep', step: 's1', stepText: 'Step', done: true},
  addAction: {type: 'addAction', kind: 'Containment', text: 'Block it'},
  setActionState: {type: 'setActionState', action: 'a1', state: 'done'},
  addIndicator: {type: 'addIndicator', indicatorType: 'IP address', value: '198.51.100.1'},
  addEvidence: {type: 'addEvidence', name: 'log.txt', kind: 'Log export', description: '', collectedAt: NOW, source: '', entity: null, hash: null},
  reviewLink: {type: 'reviewLink', other: 'INC-2', status: 'confirmed', reason: ''},
};

const ORIGIN = 'http://127.0.0.1:5173';
// Every service fails if it is reached: nothing behind a route runs for real
const stub = new Proxy({}, {get: () => async () => { throw new Error('stub: reached the service'); }}) as never;
const app = buildApp({store: stub, auth: fakeAuth(), version: 't', appOrigin: ORIGIN, logLevel: 'silent', rateLimits: false,
  commands: stub, admin: stub, runs: stub, handovers: stub, settings: stub, chat: stub, stats: stub, retention: stub, events: stub, people: stub, evidenceFiles: stub,
  web: {html: Buffer.from('<html></html>'), csp: "default-src 'none'"}});

// "METHOD path" for every route, read from Fastify's route tree
async function registeredRoutes() {
  await app.ready();
  const out: string[] = [], stack: string[] = [];
  for (const line of app.printRoutes({commonPrefix: false}).split('\n')) {
    const m = line.match(/^([│├└─\s]*)(\S+) \(([^)]+)\)/u);
    if (!m) continue;
    const depth = [...m[1]!].length / 4 - 1, part = m[2]!; // the root line is already indented by one level
    const parent = depth === 0 ? '' : stack[depth - 1]!;
    const full = depth === 0 ? part : parent === '/' ? `/${part.replace(/^\//, '')}` : `${parent}${part.startsWith('/') ? part : `/${part}`}`;
    stack[depth] = full; stack.length = depth + 1;
    for (const method of m[3]!.split(', ')) if (method !== 'HEAD') out.push(`${method} ${full}`);
  }
  return out.sort();
}

const IDS: Record<string, string> = {':id': '1'};
const urlFor = (route: string) => route.split(' ')[1]!.replace(':evidenceId', 'ev-1').replace(/\/:id(?=\/|$)/g, (_s, i, all: string) =>
  all.startsWith('/api/v1/incidents') ? '/INC-1' : all.startsWith('/api/v1/runs') ? '/RUN-1' : all.startsWith('/api/v1/alerts') ? '/1' : `/${IDS[':id']}`);
const call = (route: string, who: string | null, body: object = {}) => {
  const [method] = route.split(' ');
  return app.inject({method: method as 'GET' | 'POST', url: urlFor(route), headers: {origin: ORIGIN},
    cookies: who ? {[SESSION_COOKIE]: who} : {}, ...(method === 'POST' ? {payload: body} : {})});
};
const ROLES = DEFAULT_ROLES.map(r => ({id: r.id, perms: new Set<Permission>(r.permissions)}));
const DENIED = [401, 403];

describe('the permission matrix', () => {
  it('lists every route the API registers, and nothing else', async () => {
    expect(await registeredRoutes()).toEqual(Object.keys(MATRIX).sort());
  });

  for (const [route, access] of Object.entries(MATRIX)) {
    if (access === 'perCommand') continue;
    it(`${route}: ${access}`, async () => {
      // A live-updates stream that is allowed stays open; only refusals can be checked here
      const streams = route === 'GET /api/v1/events';
      const signedOut = (await call(route, null)).statusCode;
      if (access === 'public') expect(DENIED).not.toContain(signedOut);
      else expect(signedOut, 'signed out').toBe(401);

      const noRole = (await call(route, 'norole')).statusCode;
      if (access === 'public' || access === 'signedIn') expect(DENIED, 'signed in, no role').not.toContain(noRole);
      else expect(noRole, 'signed in, no role').toBe(403);

      for (const role of ROLES) {
        const allowed = access === 'public' || access === 'signedIn' || role.perms.has(access);
        if (allowed && streams) continue;
        const status = (await call(route, role.id)).statusCode;
        if (allowed) expect(DENIED, `${role.id} should get past the check`).not.toContain(status);
        else expect(status, `${role.id} should be refused`).toBe(403);
      }
    });
  }

  for (const [type, perm] of Object.entries(COMMAND_PERMISSION)) {
    it(`POST /api/v1/incidents/:id/commands ${type}: ${perm}`, async () => {
      const body = {expectedVersion: 1, command: COMMANDS[type as keyof typeof COMMANDS]};
      expect((await call('POST /api/v1/incidents/:id/commands', null, body)).statusCode, 'signed out').toBe(401);
      expect((await call('POST /api/v1/incidents/:id/commands', 'norole', body)).statusCode, 'no role').toBe(403);
      for (const role of ROLES) {
        const status = (await call('POST /api/v1/incidents/:id/commands', role.id, body)).statusCode;
        if (role.perms.has(perm)) expect(DENIED, `${role.id} should get past the check`).not.toContain(status);
        else expect(status, `${role.id} should be refused`).toBe(403);
      }
    });
  }

  it('every command type has an example (so the list above cannot fall behind)', () => {
    expect(Object.keys(COMMANDS).sort()).toEqual(Object.keys(COMMAND_PERMISSION).sort());
  });
});
