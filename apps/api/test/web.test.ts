/* The page served by the API, security headers and hosted-mode configuration (ADR-0008). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {buildApp, logUrl} from '../src/app.ts';
import {loadConfig} from '../src/config.ts';
import type {DataStore} from '../src/data.ts';
import {loadWebPage, pageCsp} from '../src/web.ts';
// @ts-expect-error a plain JS module from the web app's build scripts
import {pageCsp as webPageCsp} from '../../web/scripts/csp.mjs';
import {fakeAuth} from './fake-auth.ts';

const PAGE = `<!doctype html><html><head><style>body{margin:0}</style>
<script src="https://cdnjs.cloudflare.com/x.js" integrity="sha384-abc"></script></head>
<body><div style="color:red"></div><script>fetch('/api/v1/me')</script></body></html>`;
const sha = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
const store = {ping: async () => true} as unknown as DataStore;
const page = (o: {hosted?: boolean} = {}) => buildApp({store, auth: fakeAuth(), version: 't', appOrigin: 'https://watchfloor.example', logLevel: 'silent',
  web: {html: Buffer.from(PAGE), csp: pageCsp(PAGE)}, ...o});

describe('the page and its Content-Security-Policy', () => {
  it('allows the inline script and stylesheet by hash, never script with unsafe-inline', () => {
    const csp = pageCsp(PAGE);
    expect(csp).toContain(`script-src ${sha("fetch('/api/v1/me')")} https://cdnjs.cloudflare.com`);
    expect(csp).toContain(`style-src ${sha('body{margin:0}')}`);
    expect(csp).toMatch(/default-src 'none'/);
    expect(csp).toMatch(/frame-ancestors 'none'/);
    const scriptSrc = csp.split('; ').find(d => d.startsWith('script-src '))!;
    expect(scriptSrc).not.toContain('unsafe');
  });
  it('is the same as the web build\'s, for the real built page if there is one', () => {
    expect(pageCsp(PAGE)).toBe(webPageCsp(PAGE));
    const built = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist/api-mode/index.html');
    if (fs.existsSync(built)) { const html = fs.readFileSync(built, 'utf8'); expect(pageCsp(html)).toBe(webPageCsp(html)); }
  });
  it('is served at / with its CSP; API answers keep the strict one', async () => {
    const app = page();
    const r = await app.inject('/');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/html/);
    expect(r.headers['content-security-policy']).toBe(pageCsp(PAGE));
    expect(r.body).toBe(PAGE);
    expect((await app.inject('/api/v1/health')).headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
  });
  it('refuses a folder without the API-mode page', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-web-'));
    expect(() => loadWebPage(dir)).toThrow(/WEB_DIR/);
    fs.writeFileSync(path.join(dir, 'index.html'), '<html>browser build</html>');
    expect(() => loadWebPage(dir)).toThrow(/API-mode/);
    fs.writeFileSync(path.join(dir, 'index.html'), PAGE);
    expect(loadWebPage(dir).csp).toBe(pageCsp(PAGE));
  });
});

describe('security headers', () => {
  it('every response carries them; HSTS only when hosted', async () => {
    const local = await page().inject('/api/v1/health'), hosted = await page({hosted: true}).inject('/api/v1/health');
    for (const h of ['x-content-type-options', 'referrer-policy', 'x-frame-options', 'cross-origin-opener-policy', 'permissions-policy'])
      expect(local.headers[h], h).toBeTruthy();
    expect(local.headers['strict-transport-security']).toBeUndefined();
    expect(hosted.headers['strict-transport-security']).toMatch(/max-age=31536000/);
  });
  it('hosted: the client address is taken from the platform\'s proxy, one hop only', async () => {
    let seen = '';
    const app = page({hosted: true});
    app.get('/ip-probe', async req => { seen = req.ip; return {}; });
    await app.inject({url: '/ip-probe', remoteAddress: '10.0.0.5', headers: {'x-forwarded-for': '6.6.6.6, 203.0.113.7'}});
    expect(seen).toBe('203.0.113.7');
  });
});

describe('hosted configuration', () => {
  const base = {DATABASE_URL: 'postgresql://u:p@db.example:5432/wf', OIDC_CLIENT_ID: 'c', OIDC_CLIENT_SECRET: 's', DEPLOYMENT: 'hosted', API_HOST: '0.0.0.0',
    APP_ORIGIN: 'https://watchfloor.example', OIDC_ISSUER: 'https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0',
    OIDC_REDIRECT_URI: 'https://watchfloor.example/auth/callback'};
  it('may listen on every address when everything is https', () => {
    expect(loadConfig(base)).toMatchObject({DEPLOYMENT: 'hosted', API_HOST: '0.0.0.0'});
  });
  it('refuses plain http and a sign-in callback on another site', () => {
    expect(() => loadConfig({...base, APP_ORIGIN: 'http://watchfloor.example', OIDC_REDIRECT_URI: 'http://watchfloor.example/auth/callback'})).toThrow(/APP_ORIGIN: must use https/);
    expect(() => loadConfig({...base, OIDC_ISSUER: 'http://127.0.0.1:8080/realms/x'})).toThrow(/OIDC_ISSUER: must use https when DEPLOYMENT=hosted/);
    expect(() => loadConfig({...base, OIDC_REDIRECT_URI: 'https://evil.example/auth/callback'})).toThrow(/OIDC_REDIRECT_URI/);
  });
  it('local stays on this computer', () => {
    expect(() => loadConfig({...base, DEPLOYMENT: 'local'})).toThrow(/API_HOST: must be 127\.0\.0\.1/);
  });
});

describe('request logs', () => {
  it("never contain the sign-in callback's one-time code or state", () => {
    expect(logUrl('/auth/callback?code=SECRET-CODE&state=S1&session_state=x')).toBe('/auth/callback');
    expect(logUrl('/auth/login?returnTo=%2F%23incidents')).toBe('/auth/login');
    expect(logUrl('/api/v1/incidents?open=true')).toBe('/api/v1/incidents?open=true');
  });
});
