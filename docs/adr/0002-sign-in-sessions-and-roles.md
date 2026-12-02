# 0002. Sign-in, sessions, roles and audit

- **Status:** Accepted
- **Date:** 2026-12-01
- **Decided by:** project owner (chose "Keycloak locally" and "roles in the Watchfloor database")

## Context

Phase 2 left the API read-only and reachable from this computer only, because
it had no sign-in. Phase 3 of the [full-stack plan](../full-stack-plan.md) adds
real authentication, server-side permissions and an audit trail, following
[security.md section 3](../security.md#3-design-for-a-real-deployment). The
production identity provider is still an open decision.

## Decision

**Authentication: OpenID Connect, provider-neutral.**
- Authorization code flow with PKCE, a `state` and a `nonce`, using
  `openid-client` 6. The ID token is verified (issuer, audience, signature,
  expiry, nonce) before anything else happens.
- The provider is configured only through environment variables (`OIDC_ISSUER`,
  `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`), so Entra ID, Okta
  or Keycloak can be used without code changes.
- Development and integration tests use a **Keycloak 26.2.5 container** with a
  realm of synthetic users. Tests never call a real provider.
- Requested scopes: `openid profile email`. Adding a scope needs the owner's approval.
- MFA is the identity provider's job; Watchfloor does not implement it.

**Accounts and roles: in the Watchfloor database.**
- The provider only proves identity. A user is identified by issuer + subject,
  never by email or name.
- The 21 permissions and 6 default roles move from the web app into
  `packages/contracts`, so the browser, the API and the tests share one list.
- Someone who signs in for the first time gets an account **with no role**: they
  can see who they are and nothing else, until an administrator assigns a role.
- The first administrator is bootstrapped once: when no active administrator
  exists, the user whose provider username equals `BOOTSTRAP_ADMIN_USERNAME`
  becomes one at sign-in. The grant is audited.
- Server-side rules: at least one active administrator always exists; nobody can
  disable themselves.

**Sessions: server-side.**
- A random 256-bit session ID in a `__Host-wf_session` cookie (`HttpOnly`,
  `Secure`, `SameSite=Strict`, path `/`). Only its SHA-256 hash is stored.
- Idle timeout 30 minutes, absolute timeout 12 hours, both configurable.
  Disabling a user ends their sessions immediately; signing out deletes the session.
- The short-lived sign-in state (PKCE verifier, state, nonce) is kept in the
  database, keyed by a separate `SameSite=Lax` cookie that is deleted after the
  callback, so the redirect back from the provider works and replay fails.
- Requests that change state must come from the app's own origin (`Origin`
  header check), on top of `SameSite=Strict`.

**Authorisation: every request.**
- Each route declares the permission it needs. No session: 401. Session without
  the permission: 403. The browser only hides buttons.

**Audit: append-only, tamper-evident.**
- An `AuditEvent` table: who, what, when, from where (IP, user agent), target,
  and details. Each row stores the SHA-256 hash of the previous row's hash plus
  its own content, so a gap or an edit breaks the chain (`verifyAuditChain`).
- A database trigger rejects `UPDATE` and `DELETE` on the table.
- Never logged: tokens, session IDs, codes, secrets, incident text.

## Consequences

- The loopback-only restriction on `API_HOST` stays until phase 6 (deployment
  hardening), even with sign-in in place.
- New dependencies: `openid-client` 6.5.1 and `@fastify/cookie` 11.0.2 (API).
- `compose.yaml` gains a Keycloak service for local development.
- The web app's own users and roles screens become views of the API's data in
  phase 4; until then the browser-side matrix stays a demonstration.

## Alternatives considered

- **Roles from provider groups:** role changes would happen outside Watchfloor
  and outside its audit. Can be added later as a mapping.
- **JWT access tokens in the browser:** cannot be revoked centrally and would sit
  in browser storage; rejected in security.md.
- **Building directly on Entra ID now:** needs a tenant app registration and ties
  development to one provider; the OIDC configuration keeps that option open.
