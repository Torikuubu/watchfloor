/* Sign-in routes and permissions, with a fake provider and in-memory data. */
import {describe, expect, it} from 'vitest';
import {DEFAULT_ROLES, DEFAULT_SHIFTS, DEFAULT_TARGETS, type Permission} from '@watchfloor/contracts';
import {buildApp, ROUTE_PERMISSIONS, SESSION_COOKIE, STATE_COOKIE} from '../src/app.ts';
import {safeReturnTo} from '../src/auth.ts';
import {loadConfig} from '../src/config.ts';
import type {DataStore} from '../src/data.ts';
import {fakeAuth} from './fake-auth.ts';

const ORIGIN = 'http://127.0.0.1:5173';
const T = '2026-12-01T10:00:00.000Z';
const store: DataStore = {
  ping: async () => true,
  listIncidents: async () => ({items: [], nextCursor: null}),
  getIncident: async () => null,
  listAlerts: async () => ({items: [], nextCursor: null}),
  dataSources: async () => [],
  workspace: async () => ({generatedAt: T, incidents: [], alerts: [], runs: [], handovers: [], settings: {targets: DEFAULT_TARGETS, shifts: DEFAULT_SHIFTS, updatedAt: null, updatedBy: null}, people: [], agents: [], alertHours: [], features: {evidenceFiles: false}, sources: []}),
};
const build = (auth = fakeAuth()) => buildApp({store, auth, version: 't', appOrigin: ORIGIN, logLevel: 'silent'});
const as = (cookie?: string) => (cookie ? {cookies: {[SESSION_COOKIE]: cookie}} : {});

describe('permissions on every route', () => {
  const app = build();
  const who = [...DEFAULT_ROLES.map(r => r.id), 'norole', undefined];
  for (const [route, need] of Object.entries(ROUTE_PERMISSIONS)) {
    const [method, url] = route.split(' ') as ['GET', string];
    for (const role of who) {
      const has = role && role !== 'norole' && DEFAULT_ROLES.find(r => r.id === role)!.permissions.includes(need as never);
      const expected = need === 'public' ? [200] : !role ? [401] : need === 'signedIn' || has ? [200, 404] : [403];
      it(`${route} as ${role ?? 'nobody'} → ${expected.join(' or ')}`, async () => {
        const r = await app.inject({method, url, ...as(role)});
        expect(expected).toContain(r.statusCode);
        if (r.statusCode === 401 || r.statusCode === 403) expect(r.json().error.code).toBe(r.statusCode === 401 ? 'unauthorized' : 'forbidden');
      });
    }
  }
  it('an unknown session cookie counts as signed out', async () => {
    expect((await app.inject({url: '/api/v1/incidents', ...as('forged-value')})).statusCode).toBe(401);
  });
});

describe('who am I', () => {
  it('returns the person, role and sorted permissions', async () => {
    const r = await build().inject({url: '/api/v1/me', ...as('viewer')});
    const viewer = DEFAULT_ROLES.find(x => x.id === 'viewer')!;
    expect(r.json()).toEqual({id: 'u-viewer', username: 'viewer', name: viewer.name, role: {id: 'viewer', name: viewer.name},
      permissions: [...viewer.permissions].sort() as Permission[], analyst: null});
  });
  it('includes the analyst the account is linked to (ADR-0012)', async () => {
    const r = await build().inject({url: '/api/v1/me', ...as('l1@a1')});
    expect(r.json()).toMatchObject({id: 'u-l1-a1', role: {id: 'l1'}, analyst: {id: 'a1', name: 'Analyst a1'}});
  });
  it('a newcomer is signed in but has no role and no permissions', async () => {
    const r = await build().inject({url: '/api/v1/me', ...as('norole')});
    expect(r.json()).toMatchObject({role: null, permissions: []});
  });
});

describe('sign-in flow', () => {
  it('login sends the browser to the provider with a short-lived, Lax, host-only state cookie', async () => {
    const r = await build().inject('/auth/login?returnTo=%2F%23incidents');
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toMatch(/^https:\/\/idp\.test\/authorize/);
    const c = r.cookies.find(x => x.name === STATE_COOKIE)!;
    expect(c).toMatchObject({httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: 600});
    expect(c.domain).toBeUndefined();
  });
  it('callback sets a Strict, HttpOnly, Secure session cookie and returns to the app', async () => {
    const r = await build().inject({url: '/auth/callback?code=abc&state=s1', cookies: {[STATE_COOKIE]: 'state-key'}});
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe(`${ORIGIN}/#incidents`);
    expect(r.cookies.find(x => x.name === SESSION_COOKIE)).toMatchObject({httpOnly: true, secure: true, sameSite: 'Strict', path: '/'});
    expect(r.cookies.find(x => x.name === STATE_COOKIE)?.value).toBe('');
  });
  it('a callback without the state cookie fails back to the app, with no session', async () => {
    const r = await build().inject('/auth/callback?code=abc&state=s1');
    expect(r.headers.location).toBe(`${ORIGIN}/?signin=expired`);
    expect(r.cookies.find(x => x.name === SESSION_COOKIE)).toBeUndefined();
  });
  it('the one-time code never reaches the redirect', async () => {
    const r = await build().inject({url: '/auth/callback?code=secret-code&state=s1', cookies: {[STATE_COOKIE]: 'state-key'}});
    expect(r.headers.location).not.toContain('secret-code');
  });
});

describe('sign-out', () => {
  it('needs the app\'s own Origin header', async () => {
    const auth = fakeAuth();
    const evil = await build(auth).inject({method: 'POST', url: '/auth/logout', headers: {origin: 'https://evil.test'}, ...as('admin')});
    expect(evil.statusCode).toBe(403);
    const none = await build(auth).inject({method: 'POST', url: '/auth/logout', ...as('admin')});
    expect(none.statusCode).toBe(403);
    expect(auth.signedOut).toEqual([]);
  });
  it('ends the session and clears the cookie', async () => {
    const auth = fakeAuth();
    const r = await build(auth).inject({method: 'POST', url: '/auth/logout', headers: {origin: ORIGIN}, ...as('admin')});
    expect(r.statusCode).toBe(200);
    expect(auth.signedOut).toEqual(['admin']);
    // the browser goes on to the provider's sign-out, which returns to the app's "Signed out" page
    expect(r.json().redirect).toBe(`https://idp.test/logout?post_logout_redirect_uri=${encodeURIComponent(ORIGIN + '/?signedout=1')}`);
    expect(r.cookies.find(x => x.name === SESSION_COOKIE)?.value).toBe('');
  });
});

describe('sign-out without a provider end-session endpoint', () => {
  it('returns straight to the app', async () => {
    const r = await build(fakeAuth({providerSignOutUrl: () => null})).inject({method: 'POST', url: '/auth/logout', headers: {origin: ORIGIN}, ...as('admin')});
    expect(r.json()).toEqual({redirect: `${ORIGIN}/?signedout=1`});
  });
});

describe('return addresses', () => {
  it('only paths inside the app are accepted', () => {
    expect(safeReturnTo('/#incidents')).toBe('/#incidents');
    for (const bad of ['https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/x\r\nSet-Cookie: a=b', 42, undefined, '/' + 'a'.repeat(400)])
      expect(safeReturnTo(bad)).toBe('/');
  });
});

describe('configuration for sign-in', () => {
  const base = {DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/db', OIDC_CLIENT_ID: 'c', OIDC_CLIENT_SECRET: 'top-secret', OIDC_REDIRECT_URI: `${ORIGIN}/auth/callback`};
  it('accepts plain http only for a provider on this computer', () => {
    expect(() => loadConfig({...base, OIDC_ISSUER: 'http://127.0.0.1:8080/realms/w'})).not.toThrow();
    expect(() => loadConfig({...base, OIDC_ISSUER: 'http://idp.example.test/realms/w'})).toThrow(/OIDC_ISSUER: must use https/);
    expect(() => loadConfig({...base, OIDC_ISSUER: 'https://idp.example.test/realms/w'})).not.toThrow();
  });
  it('never prints the client secret in a configuration error', () => {
    try { loadConfig({...base, OIDC_CLIENT_SECRET: 'top-secret', OIDC_ISSUER: 'nope'}); } catch (e) { expect(String(e)).not.toContain('top-secret'); }
  });
});
