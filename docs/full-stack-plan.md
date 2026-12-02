# Full-stack plan

Status: **draft; stack approved** ([ADR-0001](adr/0001-full-stack-technology.md), 2026-12-01). Nothing here is built yet. Decisions
marked **Owner** need an answer before the phase that depends on them starts.

This plan turns Watchfloor from a browser-only prototype into a multi-user
system with a backend, a database, real sign-in and server-side permissions. It
builds on two existing documents and does not repeat them:

- [architecture.md, "Path forward"](architecture.md#path-forward-incremental-no-rewrite-no-framework):
  modules, one state store, a persistence adapter.
- [security.md, section 3](security.md#3-design-for-a-real-deployment):
  OIDC sign-in, sessions, RBAC on every request, append-only audit, secrets,
  headers. Section 4 of that file is the gate before any real data.

## 1. Goals and non-goals

**Goals**

1. Several people use one shared Watchfloor and see each other's changes live.
2. Data survives reloads, browsers and machines (a real database, with backups).
3. Sign-in through the company identity provider; MFA enforced there.
4. Every permission the UI shows today is enforced by the server.
5. A tamper-evident audit log.
6. The current UI keeps working; no rewrite into a framework.

**Non-goals for this plan (until the owner says otherwise)**

- **No Wazuh integration.** It appears only as a late, optional phase (phase 7)
  so the design leaves room for it. Nothing is built for it before then.
- No response automation against real systems (phase 8, last).
- No multi-tenant (several SOCs in one install).
- No mobile app.

## 2. Where we start

| Area | Today | What it becomes |
| --- | --- | --- |
| Data | Generated sample data in the browser; saved to `localStorage` (one versioned "world" snapshot plus about 20 settings keys) | PostgreSQL tables; sample data becomes a **seed** that is clearly labelled as sample |
| Validation | `01b-validate.js`, `cleanIncident` and friends in `05c-world-store.js` | The same rules as shared schemas, checked on the server for every write |
| Permissions | 21 permissions and 6 roles in `08-access-model.js`, checked in the browser | Same names, checked by the API on every request; the browser only hides buttons |
| Sign-in | None ("You" is a fixed admin) | OIDC with the company identity provider, server sessions |
| Audit | `localStorage`, editable | Append-only table with a hash chain, copied to the SIEM |
| Live updates | A local simulation timer | Server-sent events pushed to every open browser |
| Terminal | `termExecute` over sample data in the browser | Same command registry, executed by the API |
| Analytics | Calculated in the browser from all records | Calculated by the API (SQL plus the existing pure functions), so the browser never needs every record |

## 3. Recommended stack

The aim is one language end to end, few moving parts, and reuse of the code that
already exists.

| Layer | Recommendation | Why | Alternatives |
| --- | --- | --- | --- |
| Language | TypeScript on Node.js 22 | The frontend is already JavaScript on Node 22; the validators, roster, analytics and relationship logic can move to shared packages unchanged | Python (FastAPI) or Go: a second language and the logic rewritten |
| API framework | Fastify | Fast, small, schema-first, good plugin model for auth and rate limits | Express (older, weaker typing), NestJS (heavier) |
| Schemas and contracts | zod, in a shared `packages/contracts` | One definition validates requests on the server and types the client | JSON Schema by hand |
| Database | PostgreSQL 16 | Relational data (incidents, assignments, approvals), strong constraints, JSONB where shapes vary, row-level locking | — |
| Database access and migrations | Prisma | Typed queries and committed, reviewable migrations | Drizzle (lighter, closer to SQL); **Owner** may prefer it |
| Background jobs | pg-boss (job queue inside PostgreSQL) | SLA timers, notifications and clean-up without adding Redis | BullMQ + Redis if load grows |
| Live updates | Server-sent events (`/api/events`) | One-way server-to-browser is all the UI needs; works through proxies; simple to secure with the session cookie | WebSockets if two-way traffic is ever needed |
| Sign-in | OIDC authorization code flow with PKCE (`openid-client`) | Standard; MFA stays in the identity provider | — |
| Sessions | Server-side sessions in PostgreSQL, `HttpOnly; Secure; SameSite=Strict` cookie | Revocable; no tokens in the browser | — |
| Evidence files | S3-compatible object storage (MinIO locally) | Files out of the database; hashes recorded on upload | Database `bytea` for a small pilot |
| Logs and metrics | pino structured logs with redaction; `/healthz` and `/readyz`; OpenTelemetry later | Matches the "never log secrets or case text" rule | — |
| Local development | Docker Compose: Postgres, MinIO, a test identity provider (Keycloak), API, web | One command starts everything with synthetic data | — |
| Frontend | The existing vanilla UI, built by `scripts/build.mjs`, with a persistence adapter that talks to the API | No rewrite; every screen keeps working | — |
| Tests | `node --test` stays for the UI; Vitest for API and packages; Testcontainers for a real Postgres in integration tests | Tests against a real database catch migration and constraint errors | — |

## 4. Repository layout

The current repo becomes a small monorepo (pnpm workspaces).

```text
apps/
  web/            the current src/ and scripts/: UI only, no secrets, no direct database access
  api/            Fastify API, background worker, Prisma schema and migrations
packages/
  contracts/      zod schemas for every request, response and event; no I/O
  domain/         pure logic moved out of the UI: validation, roster and shifts,
                  analytics, relationship model, terminal command registry
tests/            UI tests as today; API tests live in apps/api
docs/             as today, plus ADRs for each decision in section 10
```

Boundaries: `web` talks only to `api`, using types from `contracts`. Only `api`
touches the database, sessions and (later) Wazuh. `domain` and `contracts` have
no I/O, so the UI, the API and the tests all use the same rules.

The **published artifact keeps working**: a build flag produces today's
single-file demo with the sample data generator and the `localStorage` adapter,
always marked as simulated.

## 5. Data model (first version)

Tables follow the shapes the UI already validates in `05c-world-store.js`, so
the mapping is direct. Every table has `created_at` and `updated_at`; tables
that people edit at the same time have a `version` column for optimistic
locking (a stale save gets `409 Conflict` instead of silently overwriting).

| Group | Tables |
| --- | --- |
| People and access | `users` (linked to the identity provider subject), `roles`, `role_permissions`, `user_roles`, `sessions`, `analyst_profiles` (tier, team, desk, shift) |
| Incidents | `incidents`, `incident_notes`, `incident_timeline`, `incident_iocs`, `incident_evidence` (metadata, hash, object-store key), `incident_actions`, `incident_chain` (correlated alert events) |
| Alerts | `alerts`, `alert_incident` (link table) |
| Relationships | `entities` (user, host, ip, domain, hash), `entity_links` (status confirmed / inferred / suspected, reason, reviewed_by, reviewed_at) |
| Shift | `shifts`, `shift_assignments`, `handovers` (draft, signed, signed_by, notes), `seating` |
| Response | `playbooks`, `playbook_steps`, `automation_runs`, `automation_approvals` (approver must differ from requester; enforced by a database constraint and the API) |
| Monitoring | `agents` (endpoint health), `coverage_rules`, `intel_items`, `hunts`, `hunt_findings` |
| Per-user | `user_prefs`, `notifications`, `notification_reads`, `terminal_history`, `terminal_snippets` |
| Platform | `audit_log` (append-only, hash chain), `data_sources` (name, kind `sample` or `live`, connection state), `settings` (SLA targets and other global settings) |

**Sample versus real data.** Every operational record has a `source` column
(`sample` now; `wazuh` later). The simulated-data banner is driven by the
server's `data_sources` state, not by a constant in the page, and the two are
never mixed in one view without a label.

## 6. API surface (first version)

REST over HTTPS, JSON, all under `/api/v1`. Each endpoint names the permission it
needs; the server checks it before doing anything. Lists are paginated and
filterable on the server.

| Resource | Endpoints | Permission |
| --- | --- | --- |
| Session | `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`, `GET /me` | none (signed in for `/me`) |
| Incidents | `GET /incidents`, `GET /incidents/:id`, `POST /incidents`, `PATCH /incidents/:id` (status, priority), `POST /incidents/:id/assign`, `POST /incidents/:id/escalate`, `POST /incidents/:id/close` | `incidents.view` / `.create` / `.update` / `.assign` / `.close` |
| Case work | notes, IOCs, actions, evidence upload and download (signed, short-lived URLs) under `/incidents/:id/…` | `incidents.update` (read: `incidents.view`) |
| Alerts | `GET /alerts`, `POST /alerts/:id/promote` | `incidents.view` / `incidents.create` |
| Relationships | `GET /relations?incident=…`, `GET /relations/global`, `POST /relations/:id/review` | `incidents.view` / `incidents.update` |
| Shift | handovers (draft, sign), roster, seating | `handover.write`, `floor.manage`, `floor.view` |
| Playbooks and automation | CRUD playbooks; `POST /runs`, `POST /runs/:id/approve` | `playbooks.manage`, `automation.approve` |
| Analytics and reports | `GET /analytics/{ops,team,workload,shifts}`, `GET /reports/:kind.csv` | `analytics.view`, `analytics.people`, `reports.view` |
| Monitoring | agents, coverage, intel, hunts | `agents.view`, `coverage.view`, … |
| Terminal | `POST /terminal/exec` with the parsed `{name, args, flags}` | the permission each command declares |
| Administration | users, roles, role permissions, settings | `admin.users`, `settings.*` |
| Audit | `GET /audit` (read-only) | `admin.users` |
| Live updates | `GET /events` (server-sent events: `incident.changed`, `alert.created`, `run.updated`, `handover.signed`, …) filtered by what the user may see | signed in |

Server-side rules the UI already applies and the API must enforce too:
- Users can't disable their own account.
- There must always be at least one active administrator.
- Two different people are needed to approve an automation run.
- People without `analytics.people` see only their own performance.
- Only allowed status transitions are accepted.

## 7. Phases

Each phase ends with the app working, `npm run check` (later `pnpm check`) green,
and the demo artifact still publishable.

| Phase | What | Done when | Size |
| --- | --- | --- | --- |
| 0. Decisions | Answer section 10; write ADRs for stack, sign-in, hosting, data retention | ADRs merged | S |
| 1. Prepare the frontend (**done**) | The steps in architecture.md "Path forward" 1–3: ES modules and a bundler, one state store with named mutations, a persistence adapter. Move pure logic to `packages/domain` | No behaviour change; tests import modules directly | M |
| 2. API and database, read-only (**done**: workspace, contracts, API, database, seed, read endpoints and the API mode of the web app; runs and handovers followed in phase 4, and the roster, agents and 14-day history in [ADR-0010](adr/0010-roster-agents-and-history-on-the-server.md)) | Monorepo, Fastify, Prisma schema and first migration, a seed loader that imports today's sample data (labelled `sample`), read endpoints, an `ApiAdapter` in the UI. Instead of a sign-in stub, the API refuses to listen on anything but loopback until phase 3 | The UI renders entirely from the API with sample data | L |
| 3. Sign-in, permissions, audit (**done**, [ADR-0002](adr/0002-sign-in-sessions-and-roles.md), including sign-out at the identity provider; rate limits noted for phase 6) | OIDC against a test Keycloak in Compose; sessions; permission middleware; audit log with hash chain | Tests prove each role can do exactly what the matrix says, and a viewer gets `403` on every write | L |
| 4. Write paths and live updates (**done**: incidents, users and roles, automation runs with two-person approval, alert promotion and shift handovers, [ADR-0003](adr/0003-incident-commands-locking-live-updates.md) to [ADR-0006](adr/0006-shift-handovers-on-the-server.md)) | All mutations through the API with optimistic locking; server-sent events; two browsers stay in step | Two users editing the same incident see each other's changes; stale writes are refused clearly | L |
| 5. Background work (**done**: job runner, team response targets and shift times, deadline warnings, real Teams/Slack delivery, handover reminders, nightly statistics, a clean-up job that deletes nothing until periods are set, [ADR-0007](adr/0007-background-jobs-deadlines-and-chat-delivery.md)) | SLA timers and breach notifications, handover reminders, analytics aggregation, retention clean-up; Teams/Slack webhooks held server-side | Jobs survive restarts; no secret reaches the browser | M |
| 6. Deployment and hardening (**built**: container image, hosted mode, security headers and CSP, CI, Azure templates, deployment pipeline, audit copy, restore check, monitoring alerts, rate limits, [ADR-0008](adr/0008-azure-container-apps-entra-id-and-ci.md); **waiting on Azure access**: first deployment, restore test on Azure; then the security review) | Container images, CI pipeline, staging environment, TLS, security headers and CSP without `unsafe-inline`, backups with a tested restore, monitoring and alerting, a security review | security.md section 4 checklist ticked, except the items that need live data | M |
| 7. Wazuh, read-only (**owner go-ahead needed**) | An adapter that reads alerts and agent status from the Wazuh API and indexer with a read-only account; records marked `source = wazuh`; the banner shows real connection state | Only in staging first, with a read-only Wazuh user and a review | L |
| 8. Response automation (**owner go-ahead needed**) | Real actions (isolate host, disable account, block IP) behind approvals, rate limits and a dry-run mode | Separate security review | L |

Sizes are relative (S < M < L), not estimates in days.

## 8. Testing

| Level | What it proves | Tool |
| --- | --- | --- |
| Domain unit tests | Validation, roster, analytics, relationship rules, terminal parsing (most current tests move here) | Vitest |
| Contract tests | Every request and response matches `packages/contracts` | Vitest + zod |
| API integration tests | Permissions per role per endpoint (generated from the permission matrix), audit rows written, optimistic locking, guards | Vitest + Testcontainers Postgres |
| Migration tests | Every migration applies to an empty database and to the previous version with seed data | CI job |
| UI tests | Today's harness for view logic; a few browser end-to-end flows (sign in, assign, add a note, sign a handover) | `node --test`, Playwright |
| Security checks | Dependency audit, secret scanning, CSP and header check, the permission-matrix test as a merge gate (**all in CI**; the matrix is `apps/api/test/permissions.test.ts`) | CI |

Tests and CI use synthetic data only and never call a real identity provider,
Wazuh or chat service.

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| Moving logic out of a 50-file bundle breaks load order | Phase 1 is its own step with no behaviour change, guarded by the existing 65 tests |
| Permission drift between UI and server | One permission list in `packages/contracts`; a generated test per role and endpoint |
| Lost updates when two analysts edit one incident | `version` column and `409 Conflict`; the UI shows what changed and lets the user re-apply |
| Live data shown as sample, or sample shown as live | `source` on every record; the banner driven by server state; no mixed views without a label |
| Named analyst performance is sensitive personal data | Keep `analytics.people` narrow; agree retention and purpose with the data protection officer (and works council, if one applies) **before** real people's data is used |
| Scope creep into Wazuh too early | Phase 7 needs an explicit go-ahead; nothing before it depends on Wazuh |

## 10. Decisions needed from the owner

| # | Decision | Recommendation | Needed before |
| --- | --- | --- | --- |
| 1 | Backend language and framework | **Approved:** TypeScript + Fastify ([ADR-0001](adr/0001-full-stack-technology.md)) | Phase 1 |
| 2 | Database access library | **Approved:** Prisma ([ADR-0001](adr/0001-full-stack-technology.md)) | Phase 2 |
| 3 | Bundler for the frontend | **Approved:** esbuild as a dev dependency ([ADR-0001](adr/0001-full-stack-technology.md)) | Phase 1 |
| 4 | Identity provider for sign-in | **Approved:** Microsoft Entra ID via OIDC; Keycloak for local development ([ADR-0008](adr/0008-azure-container-apps-entra-id-and-ci.md)) | Phase 3 |
| 5 | Hosting | **Approved:** Azure Container Apps, one staging and one production environment ([ADR-0008](adr/0008-azure-container-apps-entra-id-and-ci.md)) | Phase 6 |
| 6 | Evidence file storage | **Approved:** Azure Blob Storage, 25 MB per file ([ADR-0011](adr/0011-evidence-files-in-blob-storage.md)) | Phase 4 |
| 7 | Retention periods (incidents, audit, analyst metrics) | Set with the data protection officer. **Open:** the clean-up job is built and deletes nothing until the periods are set (`RETENTION_*_DAYS`, ADR-0007) | Before real data |
| 8 | Whether and when to connect Wazuh | Not before phase 6 is complete | Phase 7 |
| 9 | Who reviews security before real data | A named reviewer outside the build team | Phase 6 |
