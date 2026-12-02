# 0009. Rate limits

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (asked for rate limits as the first hardening step after phase 6)

## Context

The sign-in endpoints and the API had no rate limits (noted as a known gap since phase 3).
Each request to `/auth/login` also stores a short-lived sign-in state row, so a flood could
fill the database, and a stolen session could be used to make changes as fast as a script can.

## Decision

**Fixed one-minute windows, counted in the API process's memory**, with no new dependency:
- **By client address, checked first** (before the session is even looked up):
  - sign-in (`/auth/login`, `/auth/callback`, `/auth/logout`): 60 requests a minute, about 30 sign-ins;
  - everything else, the page included: 3,000 requests a minute.
  The client address is the one the platform's ingress adds (one trusted hop, ADR-0008).
- **By account, once signed in:** 600 reads (GET) and 120 changes (POST) a minute, counted apart,
  so one person's script cannot crowd out the team.
- **The health check is never limited**, because the platform's probes call it.
- Over a limit: `429` with `Retry-After` and the message "Too many requests. Try again in N
  seconds."; the server logs which limit was reached (not the request's content).
- Memory stays bounded: at most 50,000 windows; when full, expired windows and then the oldest
  tenth are dropped in one pass.

The per-address limits are generous on purpose: people in one office often share one internet
address, and passwords are typed at the identity provider (Entra ID), not here. The limits
stop floods; they are not a password-guessing defence, which is the identity provider's job.

## Consequences

- With one instance (ADR-0008) the counts are exact. With several, each instance counts on its
  own; moving to more than one instance needs a shared count (in PostgreSQL), alongside the
  shared live updates that several instances need anyway.
- Tests that are not about limits switch them off (`rateLimits: false`); the limits themselves
  are tested with small values in `test/ratelimit.test.ts`.
