/* Rate limits (ADR-0009): small limits here so each test reaches them quickly. */
import {describe, expect, it} from 'vitest';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import type {DataStore} from '../src/data.ts';
import {DEFAULT_LIMITS, rateLimiter, type Limits} from '../src/ratelimit.ts';
import {fakeAuth} from './fake-auth.ts';

const store = {ping: async () => true} as unknown as DataStore;
const small: Limits = {signIn: {max: 3, windowMs: 60_000}, perAddress: {max: 10, windowMs: 60_000}, reads: {max: 5, windowMs: 60_000}, writes: {max: 2, windowMs: 60_000}};
const app = (limits: Limits | false = small) => buildApp({store, auth: fakeAuth(), version: 't', appOrigin: 'http://127.0.0.1:5173', logLevel: 'silent', rateLimits: limits});
const times = async (n: number, f: () => Promise<{statusCode: number}>) => { const out: number[] = []; for (let i = 0; i < n; i++) out.push((await f()).statusCode); return out; };

describe('the limiter', () => {
  it('counts per key in fixed windows and says when to try again', () => {
    let t = 0;
    const l = rateLimiter(() => t), lim = {max: 2, windowMs: 60_000};
    expect([l.hit('a', lim).ok, l.hit('a', lim).ok, l.hit('a', lim).ok, l.hit('b', lim).ok]).toEqual([true, true, false, true]);
    t = 45_000;
    expect(l.hit('a', lim)).toEqual({ok: false, retryAfterSeconds: 15});
    t = 60_000;
    expect(l.hit('a', lim).ok).toBe(true);
  });
  it('keeps its memory bounded however many addresses it sees', () => {
    const l = rateLimiter(() => 0);
    for (let i = 0; i < 60_000; i++) l.hit(`k${i}`, {max: 1, windowMs: 60_000});
    expect(l.size).toBeLessThanOrEqual(50_000);
  });
  it('the defaults leave room for normal use', () => {
    expect(DEFAULT_LIMITS.signIn.max).toBeGreaterThanOrEqual(10);
    expect(DEFAULT_LIMITS.writes.max).toBeGreaterThanOrEqual(60);
  });
});

describe('in the API', () => {
  it('sign-in is limited per address, with Retry-After and a clear message', async () => {
    const a = app();
    expect(await times(4, () => a.inject('/auth/login?returnTo=%2F'))).toEqual([302, 302, 302, 429]);
    const r = await a.inject('/auth/callback?code=x&state=y');
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    expect(r.json()).toMatchObject({error: {code: 'rate_limited', message: expect.stringMatching(/Too many requests\. Try again in \d+ seconds?\./)}});
    // another address is not affected
    expect((await a.inject({url: '/auth/login?returnTo=%2F', remoteAddress: '10.9.9.9'})).statusCode).toBe(302);
  });
  it('changes and reads are limited per account, apart from each other', async () => {
    const a = app();
    const as = (role: string, method: 'GET' | 'POST', url: string) => () => a.inject({method, url, cookies: {[SESSION_COOKIE]: role}, remoteAddress: `10.0.0.${role.length}`});
    expect(await times(3, as('admin', 'POST', '/api/v1/nothing'))).toEqual([404, 404, 429]);
    expect(await times(6, as('admin', 'GET', '/api/v1/me'))).toEqual([200, 200, 200, 200, 200, 429]);
    // another person is not affected
    expect((await as('viewer', 'GET', '/api/v1/me')()).statusCode).toBe(200);
  });
  it('one address cannot flood the server, signed in or not', async () => {
    const a = app();
    const codes = await times(12, () => a.inject({url: '/api/v1/me', remoteAddress: '10.1.1.1'}));
    expect(codes.slice(0, 10).every(c => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });
  it('the health check is never limited (the platform probes it)', async () => {
    const a = app();
    expect((await times(20, () => a.inject('/api/v1/health'))).every(c => c === 200)).toBe(true);
  });
  it('can be switched off for tests that are not about limits', async () => {
    const a = app(false);
    expect((await times(8, () => a.inject('/auth/login?returnTo=%2F'))).every(c => c === 302)).toBe(true);
  });
});
