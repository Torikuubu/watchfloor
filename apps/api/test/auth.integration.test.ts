/* Real sign-in against a throwaway Keycloak (synthetic realm) and PostgreSQL.
   The test plays the browser: it follows the redirect to Keycloak, submits the
   login form, and hands the redirect back to Watchfloor's callback. */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {GenericContainer, Wait, type StartedTestContainer} from 'testcontainers';
import {PostgreSqlContainer, type StartedPostgreSqlContainer} from '@testcontainers/postgresql';
import {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {buildApp, SESSION_COOKIE, STATE_COOKIE} from '../src/app.ts';
import {auditLog, verifyAuditChain} from '../src/audit.ts';
import {databaseAuth, ensureRoles, oidcProvider, sha256, type Auth} from '../src/auth.ts';
import {PrismaStore} from '../src/db.ts';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REALM = path.resolve(API_DIR, '../../infra/keycloak/watchfloor-realm.json');
const ORIGIN = 'http://127.0.0.1:5173', REDIRECT = `${ORIGIN}/auth/callback`;
let pg: StartedPostgreSqlContainer, kc: StartedTestContainer, db: PrismaClient, app: FastifyInstance, auth: Auth;
let clock = Date.now();

beforeAll(async () => {
  [pg, kc] = await Promise.all([
    new PostgreSqlContainer('postgres:16.9-alpine').start(),
    new GenericContainer('quay.io/keycloak/keycloak:26.2.5')
      .withCommand(['start-dev', '--import-realm'])
      .withEnvironment({KC_BOOTSTRAP_ADMIN_USERNAME: 'admin', KC_BOOTSTRAP_ADMIN_PASSWORD: 'dev-only-admin'})
      .withCopyFilesToContainer([{source: REALM, target: '/opt/keycloak/data/import/watchfloor-realm.json'}])
      .withExposedPorts(8080)
      .withWaitStrategy(Wait.forHttp('/realms/watchfloor/.well-known/openid-configuration', 8080).forStatusCode(200))
      .withStartupTimeout(240_000)
      .start(),
  ]);
  execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    {cwd: API_DIR, env: {...process.env, DATABASE_URL: pg.getConnectionUri()}, stdio: 'pipe', shell: process.platform === 'win32'});
  db = new PrismaClient({datasources: {db: {url: pg.getConnectionUri()}}});
  await ensureRoles(db);
  const issuer = `http://127.0.0.1:${kc.getMappedPort(8080)}/realms/watchfloor`;
  const provider = await oidcProvider({OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'watchfloor', OIDC_CLIENT_SECRET: 'dev-only-client-secret', OIDC_REDIRECT_URI: REDIRECT});
  auth = databaseAuth(db, provider, auditLog(db), {SESSION_IDLE_MINUTES: 30, SESSION_MAX_HOURS: 12, BOOTSTRAP_ADMIN_USERNAME: 'admin.dev'}, () => new Date(clock));
  // Many sign-ins a minute from one address: limits are tested in ratelimit.test.ts
  app = buildApp({store: new PrismaStore(db), auth, version: 'it', appOrigin: ORIGIN, logLevel: 'silent', rateLimits: false});
}, 300_000);
afterAll(async () => { await app?.close(); await db?.$disconnect(); await Promise.all([pg?.stop(), kc?.stop()]); });

// Plays the browser through Keycloak's login form. Returns the callback query and the state cookie.
async function browserLogin(username: string, password = 'dev-only-password') {
  const start = await app.inject('/auth/login?returnTo=%2F%23incidents');
  const stateKey = start.cookies.find(c => c.name === STATE_COOKIE)!.value;
  const jar = new Map<string, string>();
  const keep = (r: Response) => r.headers.getSetCookie().forEach(c => { const [kv] = c.split(';'); const at = kv!.indexOf('='); jar.set(kv!.slice(0, at), kv!.slice(at + 1)); });
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const page = await fetch(start.headers.location as string, {redirect: 'manual'}); keep(page);
  const html = await page.text();
  const action = html.match(/<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  if (!action) throw new Error('Keycloak login form not found');
  const post = await fetch(action, {method: 'POST', redirect: 'manual', headers: {'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader()},
    body: new URLSearchParams({username, password, credentialId: ''})});
  const to = post.headers.get('location');
  return {stateKey, callbackQuery: to?.startsWith(REDIRECT) ? to.split('?')[1]! : null, status: post.status};
}
async function signIn(username: string) {
  const {stateKey, callbackQuery} = await browserLogin(username);
  if (!callbackQuery) throw new Error(`${username} could not sign in at Keycloak`);
  const cb = await app.inject({url: `/auth/callback?${callbackQuery}`, cookies: {[STATE_COOKIE]: stateKey}});
  return {cb, session: cb.cookies.find(c => c.name === SESSION_COOKIE)?.value, callbackQuery, stateKey};
}
const me = (session?: string) => app.inject({url: '/api/v1/me', cookies: session ? {[SESSION_COOKIE]: session} : {}});

describe('sign-in through Keycloak', () => {
  it('the bootstrap user becomes the first administrator', async () => {
    const {cb, session} = await signIn('admin.dev');
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe(`${ORIGIN}/#incidents`);
    const r = await me(session);
    expect(r.json()).toMatchObject({username: 'admin.dev', name: 'Ada Admin', role: {id: 'admin'}});
    expect(r.json().permissions).toContain('admin.users');
    expect(await db.auditEvent.count({where: {action: 'role.granted'}})).toBe(1);
  });

  it('a newcomer gets an account with no role and cannot read incidents', async () => {
    const {session} = await signIn('newcomer.dev');
    expect((await me(session)).json()).toMatchObject({username: 'newcomer.dev', role: null, permissions: []});
    expect((await app.inject({url: '/api/v1/incidents', cookies: {[SESSION_COOKIE]: session!}})).statusCode).toBe(403);
  });

  it('bootstrap happens only once, even for the same username later', async () => {
    await signIn('admin.dev');
    expect(await db.auditEvent.count({where: {action: 'role.granted'}})).toBe(1);
  });

  it('stores only a hash of the session ID', async () => {
    const {session} = await signIn('viewer.dev');
    expect(await db.session.findUnique({where: {idHash: session!}})).toBeNull();
    expect(await db.session.findUnique({where: {idHash: sha256(session!)}})).not.toBeNull();
  });

  it('a callback cannot be replayed', async () => {
    const {callbackQuery, stateKey} = await signIn('viewer.dev');
    const again = await app.inject({url: `/auth/callback?${callbackQuery}`, cookies: {[STATE_COOKIE]: stateKey}});
    expect(again.headers.location).toBe(`${ORIGIN}/?signin=expired`);
    expect(again.cookies.find(c => c.name === SESSION_COOKIE)).toBeUndefined();
  });

  it('a tampered state is refused', async () => {
    const {stateKey, callbackQuery} = await browserLogin('viewer.dev');
    const q = new URLSearchParams(callbackQuery!); q.set('state', 'forged');
    const r = await app.inject({url: `/auth/callback?${q}`, cookies: {[STATE_COOKIE]: stateKey}});
    expect(r.headers.location).toBe(`${ORIGIN}/?signin=mismatch`);
  });

  it('a wrong password and a user disabled in Keycloak never reach Watchfloor', async () => {
    expect((await browserLogin('viewer.dev', 'wrong')).callbackQuery).toBeNull();
    expect((await browserLogin('disabled.dev')).callbackQuery).toBeNull();
  });
});

describe('sessions', () => {
  it('expire after 30 idle minutes', async () => {
    const {session} = await signIn('analyst.dev');
    clock += 31 * 60_000;
    expect((await me(session)).statusCode).toBe(401);
    expect(await db.session.findUnique({where: {idHash: sha256(session!)}})).toBeNull();
  });

  it('expire after 12 hours however active', async () => {
    const {session} = await signIn('analyst.dev');
    for (let k = 0; k < 26; k++) { clock += 29 * 60_000; await me(session); }
    expect((await me(session)).statusCode).toBe(401);
  });

  it('disabling a user in Watchfloor ends their sessions at once', async () => {
    const {session} = await signIn('manager.dev');
    expect((await me(session)).statusCode).toBe(200);
    await db.user.update({where: {issuer_subject: {issuer: (await db.user.findFirstOrThrow({where: {username: 'manager.dev'}})).issuer,
      subject: (await db.user.findFirstOrThrow({where: {username: 'manager.dev'}})).subject}}, data: {active: false}});
    expect((await me(session)).statusCode).toBe(401);
    expect(await db.session.count({where: {user: {username: 'manager.dev'}}})).toBe(0);
  });

  it('sign-out deletes the session and is audited', async () => {
    const {session} = await signIn('viewer.dev');
    const r = await app.inject({method: 'POST', url: '/auth/logout', headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: session!}});
    expect(r.statusCode).toBe(200);
    expect((await me(session)).statusCode).toBe(401);
    expect(await db.auditEvent.count({where: {action: 'auth.signout'}})).toBeGreaterThan(0);
  });
});

/* A browser that keeps Keycloak's cookies between requests, so its single sign-on session is visible */
function kcBrowser() {
  const jar = new Map<string, string>();
  const keep = (r: Response) => r.headers.getSetCookie().forEach(c => { const [kv] = c.split(';'); const at = kv!.indexOf('='); jar.set(kv!.slice(0, at), kv!.slice(at + 1)); });
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  // Like a browser, a relative form action is resolved against the page it came from
  const form = (html: string, base: string) => {
    const tag = html.match(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/);
    if (!tag) throw new Error('no form on the page');
    const fields = Object.fromEntries([...tag[2]!.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map(m => [m[1]!, m[2]!]));
    return {action: new URL(tag[1]!.replace(/&amp;/g, '&'), base).href, fields};
  };
  return {
    async get(url: string) { const r = await fetch(url, {redirect: 'manual', headers: {cookie: cookie()}}); keep(r); return r; },
    async post(url: string, body: Record<string, string>) {
      const r = await fetch(url, {method: 'POST', redirect: 'manual', headers: {'content-type': 'application/x-www-form-urlencoded', cookie: cookie()}, body: new URLSearchParams(body)});
      keep(r); return r;
    },
    form,
  };
}

describe('signing out also ends the identity provider session', () => {
  it('after sign-out, the next sign-in asks for the password again', async () => {
    const b = kcBrowser();
    // 1. Sign in with a password
    let start = await app.inject('/auth/login');
    const page = await b.get(start.headers.location as string);
    const login = b.form(await page.text(), start.headers.location as string);
    const posted = await b.post(login.action, {username: 'analyst.dev', password: 'dev-only-password', credentialId: ''});
    const cb = await app.inject({url: `/auth/callback?${posted.headers.get('location')!.split('?')[1]}`,
      cookies: {[STATE_COOKIE]: start.cookies.find(c => c.name === STATE_COOKIE)!.value}});
    const session = cb.cookies.find(c => c.name === SESSION_COOKIE)!.value;

    // 2. While Keycloak remembers the sign-in, a new sign-in skips the password
    start = await app.inject('/auth/login');
    const sso = await b.get(start.headers.location as string);
    expect(sso.status).toBe(302);
    expect(sso.headers.get('location')).toMatch(/^http:\/\/127\.0\.0\.1:5173\/auth\/callback\?/);

    // 3. Sign out: Watchfloor ends its session and points the browser at Keycloak's end-session page
    const out = await app.inject({method: 'POST', url: '/auth/logout', headers: {origin: ORIGIN}, cookies: {[SESSION_COOKIE]: session}});
    const endUrl = out.json().redirect as string;
    expect(endUrl).toContain('/protocol/openid-connect/logout');
    expect(new URL(endUrl).searchParams.get('post_logout_redirect_uri')).toBe(`${ORIGIN}/?signedout=1`);
    expect(endUrl).not.toMatch(/id_token_hint/); // no tokens are kept, so none are sent
    // Without an ID token Keycloak asks for confirmation once, then returns to the app
    const confirm = b.form(await (await b.get(endUrl)).text(), endUrl);
    const done = await b.post(confirm.action, {...confirm.fields, confirmLogout: 'Logout'});
    expect(done.status).toBe(302);
    expect(done.headers.get('location')).toBe(`${ORIGIN}/?signedout=1`);

    // 4. Keycloak has forgotten the sign-in: the password is asked for again
    start = await app.inject('/auth/login');
    const again = await b.get(start.headers.location as string);
    expect(again.status).toBe(200);
    expect(await again.text()).toMatch(/id="kc-form-login"/);
  });
});

describe('audit log', () => {
  it('records sign-ins and failures, and the chain verifies', async () => {
    const actions = (await db.auditEvent.findMany({select: {action: true}})).map(a => a.action);
    expect(actions).toEqual(expect.arrayContaining(['user.created', 'role.granted', 'auth.signin', 'auth.signin_failed', 'auth.signout']));
    expect(await verifyAuditChain(db)).toMatchObject({ok: true});
  });

  it('never stores session IDs, codes or tokens', async () => {
    const all = JSON.stringify(await db.auditEvent.findMany(), (_k, v) => (typeof v === 'bigint' ? String(v) : v));
    expect(all).not.toMatch(/eyJ[\w-]{10,}\./); // no JWTs
    expect(all).not.toMatch(/code=|session/i);
  });

  it('rejects UPDATE, DELETE and TRUNCATE at the database', async () => {
    const first = await db.auditEvent.findFirstOrThrow({orderBy: {seq: 'asc'}});
    await expect(db.auditEvent.update({where: {seq: first.seq}, data: {actorName: 'someone else'}})).rejects.toThrow(/append-only/);
    await expect(db.auditEvent.delete({where: {seq: first.seq}})).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe('TRUNCATE "AuditEvent"')).rejects.toThrow(/append-only/);
  });

  it('detects an edit made by someone who bypasses the trigger', async () => {
    // Simulate a privileged attacker: disable the trigger, change a row, restore the trigger
    const target = await db.auditEvent.findFirstOrThrow({orderBy: {seq: 'asc'}, skip: 1});
    await db.$executeRawUnsafe('ALTER TABLE "AuditEvent" DISABLE TRIGGER "audit_event_no_update_delete"');
    await db.$executeRawUnsafe(`UPDATE "AuditEvent" SET "actorName" = 'Mallory' WHERE seq = ${target.seq}`);
    await db.$executeRawUnsafe('ALTER TABLE "AuditEvent" ENABLE TRIGGER "audit_event_no_update_delete"');
    expect(await verifyAuditChain(db)).toMatchObject({ok: false, brokenAt: target.seq});
  });
});
