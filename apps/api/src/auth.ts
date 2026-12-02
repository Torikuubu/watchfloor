/* Sign-in, sessions and accounts (ADR-0002).
   The routes in app.ts talk to the Auth interface only; tests use a fake one.
   Secrets never leave this file: raw session IDs go only into the cookie, the
   database keeps their SHA-256 hash, and nothing here is logged. */
import {createHash, randomBytes} from 'node:crypto';
import type {PrismaClient} from '@prisma/client';
import * as oidc from 'openid-client';
import {DEFAULT_ROLES, PERMISSIONS, type Permission} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Config} from './config.ts';

export interface Principal {
  userId: string;
  username: string;
  name: string;
  role: {id: string; name: string} | null;
  permissions: ReadonlySet<Permission>;
  // The analyst on the roster this account belongs to (ADR-0012)
  analyst: {id: string; name: string} | null;
}
export interface RequestMeta { ip: string; userAgent: string }
export type SignInResult =
  | {ok: true; sessionId: string; returnTo: string; principal: Principal}
  | {ok: false; reason: 'expired' | 'mismatch' | 'provider' | 'disabled'};

export interface Auth {
  // Returns the provider URL to send the browser to, and the key for the short-lived sign-in state
  beginSignIn(returnTo: string): Promise<{url: string; stateKey: string}>;
  completeSignIn(callbackQuery: string, stateKey: string | undefined, meta: RequestMeta): Promise<SignInResult>;
  // touch false: check without counting as activity (the live-update stream re-checks this way)
  principal(sessionId: string | undefined, opts?: {touch?: boolean}): Promise<Principal | null>;
  signOut(sessionId: string | undefined, meta: RequestMeta): Promise<void>;
  // The provider's end-session address, which returns the browser to postLogoutRedirect
  providerSignOutUrl(postLogoutRedirect: string): string | null;
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const STATE_TTL_MS = 10 * 60 * 1000;

// Only paths in this app: never another origin (no open redirect)
export function safeReturnTo(v: unknown): string {
  return typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') && v.length <= 300 && !/[\r\n]/.test(v) ? v : '/';
}

/* ---------- The provider: only what Watchfloor needs from OpenID Connect */
export interface Identity { issuer: string; subject: string; username: string; name: string; email: string | null }
export interface Provider {
  authorizationUrl(p: {state: string; nonce: string; codeChallenge: string}): string;
  exchange(callbackQuery: string, p: {state: string; nonce: string; codeVerifier: string}): Promise<Identity>;
  // Where to send the browser to end the provider's own session too (RP-initiated logout), or null
  // when the provider has no end-session endpoint. No ID token is kept, so the provider may ask to confirm.
  endSessionUrl(postLogoutRedirect: string): string | null;
}

export async function oidcProvider(c: Pick<Config, 'OIDC_ISSUER' | 'OIDC_CLIENT_ID' | 'OIDC_CLIENT_SECRET' | 'OIDC_REDIRECT_URI'>): Promise<Provider> {
  const local = ['127.0.0.1', 'localhost', '::1'].includes(new URL(c.OIDC_ISSUER).hostname);
  // Plain http is allowed only for a provider on this computer (config.ts enforces the same)
  const config = await oidc.discovery(new URL(c.OIDC_ISSUER), c.OIDC_CLIENT_ID, c.OIDC_CLIENT_SECRET, undefined,
    local ? {execute: [oidc.allowInsecureRequests]} : undefined);
  return {
    endSessionUrl: postLogoutRedirect => config.serverMetadata().end_session_endpoint
      ? oidc.buildEndSessionUrl(config, {client_id: c.OIDC_CLIENT_ID, post_logout_redirect_uri: postLogoutRedirect}).href : null,
    authorizationUrl: ({state, nonce, codeChallenge}) => oidc.buildAuthorizationUrl(config, {
      redirect_uri: c.OIDC_REDIRECT_URI, scope: 'openid profile email', code_challenge: codeChallenge, code_challenge_method: 'S256', state, nonce,
    }).href,
    async exchange(query, {state, nonce, codeVerifier}) {
      const tokens = await oidc.authorizationCodeGrant(config, new URL(`${c.OIDC_REDIRECT_URI}?${query}`),
        {pkceCodeVerifier: codeVerifier, expectedState: state, expectedNonce: nonce, idTokenExpected: true});
      const claims = tokens.claims();
      if (!claims) throw new Error('No ID token');
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      return {issuer: claims.iss, subject: claims.sub, username: str(claims.preferred_username) || claims.sub,
        name: str(claims.name) || str(claims.preferred_username) || 'Unknown', email: str(claims.email) || null};
    },
  };
}

/* ---------- Roles: make sure the default roles exist (permissions never widened silently) */
export async function ensureRoles(db: PrismaClient) {
  for (const r of DEFAULT_ROLES) {
    await db.role.upsert({where: {id: r.id}, create: {id: r.id, name: r.name, description: r.description, permissions: [...r.permissions], locked: r.locked},
      update: r.locked ? {permissions: [...r.permissions], locked: true} : {}});
  }
}

/* ---------- The real implementation */
export function databaseAuth(db: PrismaClient, provider: Provider, audit: AuditLog,
  c: Pick<Config, 'SESSION_IDLE_MINUTES' | 'SESSION_MAX_HOURS' | 'BOOTSTRAP_ADMIN_USERNAME'>, now: () => Date = () => new Date()): Auth {
  const idleMs = c.SESSION_IDLE_MINUTES * 60_000, maxMs = c.SESSION_MAX_HOURS * 3_600_000;
  const known = new Set<string>(PERMISSIONS);

  async function principalFor(userId: string): Promise<Principal | null> {
    const u = await db.user.findUnique({where: {id: userId}, include: {role: true, analyst: true}});
    if (!u || !u.active) return null;
    return {userId: u.id, username: u.username, name: u.name, role: u.role ? {id: u.role.id, name: u.role.name} : null,
      permissions: new Set((u.role?.permissions ?? []).filter((p): p is Permission => known.has(p))),
      // A link to an analyst who has left the roster counts as none
      analyst: u.analyst?.active ? {id: u.analyst.id, name: u.analyst.name} : null};
  }

  // Find or create the account for this identity; bootstrap the first administrator once
  async function account(id: Identity, meta: RequestMeta) {
    let u = await db.user.findUnique({where: {issuer_subject: {issuer: id.issuer, subject: id.subject}}});
    if (!u) {
      u = await db.user.create({data: {issuer: id.issuer, subject: id.subject, username: id.username, name: id.name, email: id.email}});
      await audit({actorId: u.id, actorName: u.name, action: 'user.created', target: u.id, ...meta, details: {username: u.username}});
    } else if (u.username !== id.username || u.name !== id.name || u.email !== id.email) {
      u = await db.user.update({where: {id: u.id}, data: {username: id.username, name: id.name, email: id.email}});
    }
    if (u.active && c.BOOTSTRAP_ADMIN_USERNAME && u.username === c.BOOTSTRAP_ADMIN_USERNAME && u.roleId !== 'admin') {
      const admins = await db.user.count({where: {roleId: 'admin', active: true}});
      if (admins === 0) {
        u = await db.user.update({where: {id: u.id}, data: {roleId: 'admin'}});
        await audit({actorId: null, actorName: 'Bootstrap', action: 'role.granted', target: u.id, ...meta, details: {role: 'admin', reason: 'BOOTSTRAP_ADMIN_USERNAME, no active administrator'}});
      }
    }
    return u;
  }

  return {
    async beginSignIn(returnTo) {
      const stateKey = token(), state = token(), nonce = token(), codeVerifier = oidc.randomPKCECodeVerifier();
      // Stamp with the same clock that checks the expiry below, never the database's own clock
      const at = now();
      await db.loginState.deleteMany({where: {createdAt: {lt: new Date(at.getTime() - STATE_TTL_MS)}}});
      await db.loginState.create({data: {idHash: sha256(stateKey), state, nonce, codeVerifier, returnTo: safeReturnTo(returnTo), createdAt: at}});
      const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
      return {url: provider.authorizationUrl({state, nonce, codeChallenge}), stateKey};
    },

    async completeSignIn(query, stateKey, meta) {
      const fail = async (reason: 'expired' | 'mismatch' | 'provider' | 'disabled', who?: {id: string; name: string}) => {
        await audit({actorId: who?.id ?? null, actorName: who?.name ?? 'Unknown', action: 'auth.signin_failed', ...meta, details: {reason}});
        return {ok: false as const, reason};
      };
      if (!stateKey) return fail('expired');
      // One use only: the state is deleted whether or not the exchange succeeds
      const st = await db.loginState.findUnique({where: {idHash: sha256(stateKey)}});
      if (!st) return fail('expired');
      await db.loginState.delete({where: {idHash: st.idHash}});
      if (now().getTime() - st.createdAt.getTime() > STATE_TTL_MS) return fail('expired');
      if (new URLSearchParams(query).get('state') !== st.state) return fail('mismatch');
      let id: Identity;
      try { id = await provider.exchange(query, {state: st.state, nonce: st.nonce, codeVerifier: st.codeVerifier}); }
      catch { return fail('provider'); }
      const u = await account(id, meta);
      if (!u.active) return fail('disabled', u);
      const sessionId = token(), at = now();
      await db.session.create({data: {idHash: sha256(sessionId), userId: u.id, createdAt: at, lastSeenAt: at, expiresAt: new Date(at.getTime() + maxMs), ip: meta.ip, userAgent: meta.userAgent.slice(0, 200)}});
      await db.user.update({where: {id: u.id}, data: {lastSeenAt: at}});
      await audit({actorId: u.id, actorName: u.name, action: 'auth.signin', target: u.id, ...meta});
      const principal = await principalFor(u.id);
      return principal ? {ok: true, sessionId, returnTo: st.returnTo, principal} : fail('disabled', u);
    },

    async principal(sessionId, opts = {}) {
      if (!sessionId || sessionId.length > 100) return null;
      const s = await db.session.findUnique({where: {idHash: sha256(sessionId)}});
      if (!s) return null;
      const t = now().getTime();
      if (t > s.expiresAt.getTime() || t - s.lastSeenAt.getTime() > idleMs) {
        await db.session.deleteMany({where: {idHash: s.idHash}});
        return null;
      }
      const p = await principalFor(s.userId);
      if (!p) { await db.session.deleteMany({where: {userId: s.userId}}); return null; }
      // Refresh the idle timer at most once a minute
      if (opts.touch !== false && t - s.lastSeenAt.getTime() > 60_000) await db.session.update({where: {idHash: s.idHash}, data: {lastSeenAt: new Date(t)}});
      return p;
    },

    providerSignOutUrl: postLogoutRedirect => provider.endSessionUrl(postLogoutRedirect),

    async signOut(sessionId, meta) {
      if (!sessionId) return;
      const s = await db.session.findUnique({where: {idHash: sha256(sessionId)}, include: {user: true}});
      if (!s) return;
      await db.session.deleteMany({where: {idHash: s.idHash}});
      await audit({actorId: s.userId, actorName: s.user.name, action: 'auth.signout', target: s.userId, ...meta});
    },
  };
}
