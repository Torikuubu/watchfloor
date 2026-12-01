# 0001. Full-stack technology

- **Status:** Accepted
- **Date:** 2026-12-01
- **Decided by:** project owner (approved the recommended stack in
  [full-stack-plan.md](../full-stack-plan.md#3-recommended-stack))

## Context

Watchfloor is a browser-only prototype: vanilla JavaScript fragments
concatenated into one HTML file, sample data generated in the browser, and
`localStorage` for persistence. Roles, permissions, MFA and the audit log are
simulated and enforced only in the browser ([security.md](../security.md)).

To become a multi-user system it needs a backend, a database, real sign-in and
server-side permissions. The frontend already contains pure logic worth keeping
(validation, roster and shifts, analytics, the relationship model, the terminal
command registry), all in JavaScript on Node.js 22.

## Decision

| Concern | Choice |
| --- | --- |
| Backend language and runtime | TypeScript on Node.js 22 |
| API framework | Fastify |
| Request and response schemas | zod, in a shared `packages/contracts` |
| Database | PostgreSQL 16 |
| Database access and migrations | Prisma; migrations are committed and never edited after they are applied |
| Frontend bundler | esbuild, as a dev dependency, replacing plain concatenation in `scripts/build.mjs` |
| Repository layout | pnpm workspace: `apps/web`, `apps/api`, `packages/contracts`, `packages/domain` |
| Background jobs | pg-boss (queue inside PostgreSQL) |
| Live updates | Server-sent events |
| Tests | `node --test` for the existing UI tests; Vitest for API and packages; Testcontainers for PostgreSQL in integration tests |

The frontend stays vanilla JavaScript (no UI framework). The published demo
artifact keeps a build that runs on simulated data in one file.

## Consequences

- One language across browser, server and tests; pure logic moves to
  `packages/domain` and is shared, not rewritten.
- New dev dependencies (esbuild, TypeScript, Fastify, Prisma, zod, Vitest and
  their tooling) are added in the phase that first needs them, each in its own
  change, not all at once.
- A pnpm workspace replaces the single `package.json`; `npm run check` becomes
  a workspace-wide check.
- Prisma brings a code-generated client; the generated client is never edited
  by hand.
- Moving to modules and esbuild (phase 1) must not change behaviour; the
  existing 65 tests are the guard.

## Alternatives considered

- **Python (FastAPI) or Go:** a second language, and the existing logic would
  have to be rewritten and kept in step.
- **Express:** older, weaker typing and schema support. **NestJS:** heavier
  than this project needs.
- **Drizzle instead of Prisma:** lighter and closer to SQL; a reasonable choice,
  not chosen because Prisma's migration workflow is more established.
- **WebSockets instead of server-sent events:** only needed if two-way traffic
  is required later.
- **BullMQ with Redis:** adds a second datastore; revisit only if job volume
  outgrows PostgreSQL.

## Not decided here

Identity provider, hosting, evidence file storage, retention periods, the Wazuh
timeline and the security reviewer remain open
([full-stack-plan.md, section 10](../full-stack-plan.md#10-decisions-needed-from-the-owner)).
Each gets its own record when decided.
