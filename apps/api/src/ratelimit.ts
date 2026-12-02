/* Rate limits (ADR-0009). Fixed one-minute windows, counted in this process's memory:
   enough while the app runs as one instance (ADR-0008); several instances would each
   allow the full amount and need a shared count.
   - by client address, before anything else: sign-in (start, callback, sign-out) and every
     other request, so one address cannot flood the server or guess at sign-in;
   - by account, once signed in: reads and changes separately.
   The health check is never limited (the platform's probes call it). */

export interface Limit {max: number; windowMs: number}
export interface Limits {signIn: Limit; perAddress: Limit; reads: Limit; writes: Limit}
export const DEFAULT_LIMITS: Limits = {
  // People in one office often share one internet address, so the per-address limits leave room
  // for a whole team. Passwords are typed at the identity provider, not here: these stop floods.
  signIn: {max: 60, windowMs: 60_000},       // per address: /auth/login, /auth/callback, /auth/logout (about 30 sign-ins)
  perAddress: {max: 3000, windowMs: 60_000}, // per address: everything else (the page, the API)
  reads: {max: 600, windowMs: 60_000},       // per account: GET
  writes: {max: 120, windowMs: 60_000},      // per account: POST
};
// Most keys kept at once; beyond this the oldest windows are dropped (memory stays bounded)
const MAX_KEYS = 50_000;

export type Verdict = {ok: true} | {ok: false; retryAfterSeconds: number};

export function rateLimiter(now: () => number = Date.now) {
  const windows = new Map<string, {count: number; resetAt: number}>();
  // Runs only when full, and frees a tenth at once, so a flood of new addresses cannot make
  // every request scan the whole map
  const sweep = (t: number) => {
    for (const [k, w] of windows) if (w.resetAt <= t) windows.delete(k);
    // Still nearly full: drop the oldest entries (Map keeps insertion order)
    const target = Math.floor(MAX_KEYS * 0.9);
    for (const k of windows.keys()) { if (windows.size <= target) break; windows.delete(k); }
  };
  return {
    hit(key: string, limit: Limit): Verdict {
      const t = now();
      let w = windows.get(key);
      if (!w || w.resetAt <= t) {
        if (windows.size >= MAX_KEYS) sweep(t);
        w = {count: 0, resetAt: t + limit.windowMs};
        windows.set(key, w);
      }
      w.count++;
      return w.count <= limit.max ? {ok: true} : {ok: false, retryAfterSeconds: Math.max(1, Math.ceil((w.resetAt - t) / 1000))};
    },
    get size() { return windows.size; },
  };
}
export type RateLimiter = ReturnType<typeof rateLimiter>;
