# Watchfloor

A SOC operations platform prototype. It covers incidents, alerts, agent health,
detection coverage, playbooks, shift handover and team workload, plus a 3D and
2D view of the analyst room. Each desk shows a status light, so a shift lead can
see at a glance who is handling what and who needs help.

> **All data is simulated.** Every analyst, host, IP address, incident, alert and
> chart is made-up sample data, and the app says so on screen. No live security
> data source is connected. Wazuh integration is a planned future phase. Do not
> commit real names, hostnames, IPs, alerts or screenshots from a production SOC.

## Run it

Requires Node.js 22 or later, pnpm 10 (`corepack enable pnpm`, or
`corepack enable pnpm --install-directory "%APPDATA%\npm"` without admin rights) and,
for the API, Docker. Run everything from the repository root.

```sh
pnpm install     # once, and after any package.json changes
pnpm dev         # web app: builds, serves http://127.0.0.1:5173, rebuilds on change
pnpm build       # web app: dist/index.html (standalone page) and dist/artifact.html
pnpm check       # every package: type checks, builds and unit tests. Run before every commit
pnpm sri         # re-check the Subresource Integrity hashes of the CDN scripts
```

The web app still runs on its own, in the browser, on simulated data. The API is
phases 2 and 3 of the [full-stack plan](docs/full-stack-plan.md): read-only, sample data,
reachable from this computer only, with real sign-in through a local Keycloak
([ADR-0002](docs/adr/0002-sign-in-sessions-and-roles.md)).

```sh
docker compose up -d                                # PostgreSQL 16 (127.0.0.1:54329) and Keycloak (127.0.0.1:8080), dev-only credentials
cp apps/api/.env.example apps/api/.env              # once; .env is never committed
pnpm --filter @watchfloor/api run db:migrate        # apply the committed migrations
pnpm --filter @watchfloor/api run db:seed           # load the synthetic sample fixture
pnpm --filter @watchfloor/api dev                   # http://127.0.0.1:8787/api/v1/health
pnpm --filter @watchfloor/api test:integration      # throwaway PostgreSQL and Keycloak containers, real sign-ins
pnpm dev:api-mode                                   # web app with sign-in, reading incidents and alerts from the API
pnpm --filter @watchfloor/web test:e2e              # browser tests (ADR-0013): needs `docker compose up -d`; own ports and database
```

The browser tests ([ADR-0013](docs/adr/0013-browser-tests-in-ci.md)) start their own API (port 8788)
and page (5174) on a database of their own, `watchfloor_e2e`, reset on every run, so a running dev
setup is not touched. They need Playwright's Chromium (`pnpm --filter @watchfloor/web exec playwright
install chromium`), or set `E2E_CHANNEL=msedge` or `chrome` to use an installed browser. If your
Keycloak container predates the test port, recreate it once: `docker compose up -d --force-recreate keycloak`.

Sign in at http://127.0.0.1:5173 with a synthetic user from `infra/keycloak/` (password
`dev-only-password`). `admin.dev` becomes the first administrator; anyone else signs in
with no role until an administrator gives them one under **Users & roles**, which in API
mode shows the server's real accounts. There, administrators assign roles, switch
accounts off (which signs that person out at once) and edit role permissions; every
change is audited.

In API mode (`pnpm dev:api-mode`, http://127.0.0.1:5173) the page first loads
`/api/v1/workspace` through the dev server and starts with it: incidents and alerts
come from the database and every change to an incident is sent to the API, which
checks it, stores it and tells other open pages (live updates). Someone else's change
to the same incident first is shown instead of being overwritten. Automation runs and
their two-person approval also go through the API, so a request from one person waits
for a different signed-in person (runs are still simulated). Promoting an alert makes
the incident on the server, and other pages see the alert as promoted. Signed shift
handovers are kept on the server too (the draft stays in your browser). The roster (desks
and presence), the agents and 14 days of past incidents come from the server as well
(ADR-0010), so Analytics and the Overview show what the database holds; the agents and the
history are sample data until Wazuh is connected. An administrator can link each account to
an analyst on the roster (Users & roles, [ADR-0012](docs/adr/0012-accounts-linked-to-analysts.md)); a
linked analyst then marks themselves away or back from the profile menu. The live simulation is off. If the API is not running the page says so
in red and falls back to its own sample data. The published artifact is always the
self-contained browser build.

Sign-in: `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`. Endpoints (all `GET`, under
`/api/v1`, signed in unless noted): `health` (public), `me`, `data-sources`, `workspace`,
`incidents` (`?open=true&severity=critical,high&status=…&limit=…&cursor=…`),
`incidents/:id`, `alerts` (`?minLevel=…&limit=…&cursor=…`), `runs` (`?state=pending`), `handovers`, `settings`, `people`, `chat` (Teams/Slack channels and delivery log), `stats/daily`, `retention` (clean-up report), `events` (live updates). Writes (same origin only):
`POST /api/v1/incidents` and `POST /api/v1/incidents/:id/commands` ([ADR-0003](docs/adr/0003-incident-commands-locking-live-updates.md));
`POST /api/v1/incidents/:id/runs` and `POST /api/v1/runs/:id/decision` ([ADR-0004](docs/adr/0004-automation-runs-and-approvals-on-the-server.md));
`POST /api/v1/alerts/:id/promote` ([ADR-0005](docs/adr/0005-alert-promotion-on-the-server.md));
`POST /api/v1/handovers` ([ADR-0006](docs/adr/0006-shift-handovers-on-the-server.md));
`POST /api/v1/settings/targets`, `POST /api/v1/settings/shifts` and `POST /api/v1/chat/test`;
`POST /api/v1/people/:id` ([ADR-0010](docs/adr/0010-roster-agents-and-history-on-the-server.md); own presence: [ADR-0012](docs/adr/0012-accounts-linked-to-analysts.md));
`POST` and `GET /api/v1/incidents/:id/evidence/:evidenceId/file` (evidence files, [ADR-0011](docs/adr/0011-evidence-files-in-blob-storage.md)) ([ADR-0007](docs/adr/0007-background-jobs-deadlines-and-chat-delivery.md)). Request and response
shapes are in `packages/contracts`.

`dist/index.html` is a single self-contained page. Open it directly or host it on
any static host.

### Container image and CI (phase 6, [ADR-0008](docs/adr/0008-azure-container-apps-entra-id-and-ci.md))

`docker build -t watchfloor .` builds one image that serves the page, the API and the
background jobs on port 8080, as an unprivileged user. It holds the bundled server, the
Prisma client and the page only (about 400 MB, most of it the Node.js base image). It starts with `DEPLOYMENT=hosted`,
which requires https for the app and the identity provider and refuses to start
otherwise. Secrets come from environment variables (Azure Key Vault when hosted), never
from the image. Database migrations run from a second image with the Prisma CLI:
`docker build --target migrate -t watchfloor-migrate .`, then
`docker run --rm -e DATABASE_URL=... watchfloor-migrate` (or `... watchfloor-migrate pnpm run db:verify`).
The target is Azure Container Apps with sign-in through Microsoft Entra ID: the templates,
the deployment pipeline (off until Azure is set up) and the setup steps are in
[infra/azure/README.md](infra/azure/README.md). `pnpm --filter @watchfloor/api db:verify` checks a
database after a restore; `audit:compare` checks the audit log against its copy in the platform's logs.

GitHub Actions (`.github/workflows/ci.yml`) runs the checks, the integration tests, the
browser tests, a dependency audit, a secret scan and the image build on every push to `main`
and every pull request.

## Project layout

```text
apps/web/            the web app (vanilla JS, one page, runs on its own)
  src/index.html     page template (markup only) with build markers
  src/styles/*.css   styles, concatenated in file-name order
  src/domain/*.js    pure logic as ES modules (formatting, validation, statistics, shift
                     arithmetic, terminal parsing and redaction, relationship graph and layout)
  src/js/*.js        application code, concatenated in file-name order in one private scope;
                     07c-incident-store.js is the only code that changes incidents and alerts
  scripts/           build (esbuild + concatenation), dev server, SRI check, sample export
  tests/             unit tests (node --test); harness.mjs loads the real app with a stub DOM
apps/api/            the API (TypeScript, Fastify, Prisma)
  src/               app.ts routes, db.ts PostgreSQL store, config.ts environment
  prisma/            schema, committed migrations, seed and the synthetic sample fixture
  test/              unit tests and *.integration.test.ts (Testcontainers)
packages/contracts/  zod schemas for every request and response; no I/O
docs/                plans, security model, data models, reviews and ADRs (docs/adr)
compose.yaml         local PostgreSQL and Keycloak for development
infra/keycloak/      the local sign-in realm: synthetic users, development-only passwords
```

The numeric prefix on each file sets its load order. Data files (`03`–`06`) come
before logic, views come after, and `99-boot.js` starts the app. This is the
first step of the module split described in
[docs/improvement-plan.md](docs/improvement-plan.md). Files move to real ES
modules as each area is reworked.

## What's inside

| View | What it does |
| --- | --- |
| Overview | Three sections: **Right now** (open, critical and high, past SLA, unassigned, needs-attention list, floor and agent status), **Trends** (incidents or alerts over time against the previous period, incidents by MITRE tactic, alert-arrival heatmap) and **Performance** (acknowledge and resolve targets, analyst workload against capacity). Filters for time range and severity |
| Incidents | Filterable list with severity and **priority** (severity combined with asset criticality). Quick-look drawer, plus **Open investigation** for the full workspace |
| Investigation workspace | One page per incident: lifecycle, owner and escalation owner, respond and resolve targets, the story, correlated alerts with the reason each was linked, response actions (containment and remediation) with states, playbook, affected users and systems, IOCs, evidence, and an **investigation timeline** (first suspicious activity, alerts, creation, assignment, notes, evidence, escalation, response actions, containment, resolution) filterable by type with links to the alert, evidence or run. **Evidence** records type, description, collection time, where the original is kept, related entity, optional hash and analyst; metadata only, no files. Buttons open the relationship map and the terminal for the incident. Closing requires a reason and lessons learned |
| Alerts | Wazuh-style alert stream (rule level, rule ID, agent, source IP, tactic). Alerts at level 7 and above can be promoted to incidents. The noisiest-rules table is an expandable section here |
| Analyst floor | 30 × 20 m SOC in 3D (rotate, pan, zoom, top view, click to fly) and a matching 2D plan. Zones: tiered operations floor, video wall, raised command desk, threat-intelligence pod, incident-response room, briefing room, equipment room with racks. **Colour by People or Workstations** (active, idle, locked, disconnected, unassigned). Click a desk for the analyst, shift, workload and incidents; click a room to inspect it. Facility and room-booking details are labelled sample data |
| Team & shift | Workforce view: staffing, over-capacity, unassigned P1/P2, escalations and overdue work; workload balance with suggested moves; one-click assign to the best available analyst; analyst profiles with shift, workload, assignments and response times |
| Preferences | Theme, density, clock format, live simulation, SLA targets, floor options, seating, notifications and Wazuh connection fields. **Data & storage** shows what is saved and its size, and can reset the sample data (keeping settings and users) or everything |
| Notification centre | The bell. **Needs attention** is worked out from the data: critical incidents, unassigned critical or high, past target, help requests, approvals waiting for you, and a reminder when the shift ends without a signed handover. Each appears once and clears itself when resolved. **Updates** lists events (new incidents, escalations, closures) without repeats. Read state is kept; every item opens the right page |
| Users & roles | Admin-only. Users table (role, MFA, enable/disable), a permissions matrix per role, custom roles and an audit log of every access change |
| Agent health | Wazuh agents that are disconnected, silent (connected but sending no events), outdated or never connected, with what to check and a one-click incident |
| Shift handover | Structured template: unresolved incidents with a note each, ongoing investigations, pending actions, observations and recommended next steps. Warns about P1/P2 incidents without a note; signed handovers keep the full record |
| Detection coverage | **Illustrative** MITRE ATT&CK coverage (sample rule counts, not measured from Wazuh). Matrix, gap list and per-tactic views; filters for status, tactic, search and last-triggered window, and every percentage is computed over the filtered techniques. Gaps are ranked by impact and recent activity |
| Playbooks & automation | Step-by-step checklists per incident type, ticked off inside each incident and editable by permitted roles. **Automation runs (simulated)**: block, isolate, disable account, reset password and remove mail can be "run" from matching response actions. Nothing outside the page changes; actions affecting people or hosts need a second person to approve; every run is logged on the incident |
| Threat intelligence | Sample indicator feed merged with incident IOCs: type, verdict, confidence, source, first and last seen, sightings in alerts and hunting events. Mark false positive, expire or reactivate; hunt for any indicator in one click |
| Threat hunting | Query ~700 sample host events (`field:value`, `-exclude`, `"phrase"`), hourly histogram, click any value to pivot, top hosts and users, saved queries, and findings that can become incidents |
| Relationship map | A full-screen, dark link-analysis canvas for investigating how incidents, alerts, users, hosts, IP addresses, domains and file hashes connect. Entities are arranged in **incident clusters** (shared entities bridge clusters) with distinct shapes, icons and glow; connections are curved and directional, styled by status, with labels on hover and selection. **Hover** lights direct connections; **selection** shows direct and indirect ones; **focus**, **isolate**, **collapse/expand clusters**, search with fly-to, filters in a compact popover, reset layout, table view, and a collapsible details panel with facts, associated incidents, grouped relationships, evidence and actions. **Incident view** starts from one incident; **global view** shows only what several incidents share. Every line has a reason, a status (**confirmed** = recorded, **inferred** = from inventory or logs, **suspected** = suggested and waiting for review) and timed evidence. Shared indicators alone never link incidents: a suggestion needs a malicious verdict and the incidents opened within 72 hours, and analysts confirm (with a reason) or dismiss it. Click, expand, drag, zoom, search, filter by type, relationship, status, severity and time, find the path between two entities, or switch to a list. Opened from the workspace, intel, evidence and the terminal (`map`) |
| Analyst terminal | A command line for investigation over the sample data: `incidents`, `incident`, `alerts`, `host`, `user`, `lookup` (IP, domain or file hash), `logs`, `analysts`, `agents`, `playbooks`, plus `assign`, `note` and `run` (simulated automation) that need `--yes` and the right role. A full page, or a panel docked under any page (Ctrl+`). Several sessions, history, Tab completion, links into the matching pages. No operating-system shell; every command is checked against the role and written to the audit log |
| Analytics | Separate from the Overview, in four tabs with one filter bar (date range, analyst, team, shift, severity, status) and CSV export. **Operations:** volume, MTTA, MTTR (respond), SLA compliance, backlog and ageing, escalations, categories and coverage gaps, compared with the previous period. **Team performance:** per-analyst assigned, resolved, open, overdue, response times, escalations, severity mix and complexity, with a detail view per analyst. **Workload:** open load weighted by severity and complexity, imbalance flags, unassigned critical incidents, severity × complexity matrix, load across shifts. **Shifts:** activity per shift, carry-over, handover completion, escalations across shifts. Charts drill down to the incidents behind them. Named performance needs its own permission. Data model: [docs/analytics.md](docs/analytics.md) |
| Reports | Incident summary, response performance, analyst workload, detection coverage and shift activity for this shift, 24 hours or 7 days. Preview as a document, then download or copy CSV, or copy as plain text |
| Teams & Slack | Preferences tab to choose channels and events (critical incidents, help requests, SLA breaches, agents down, handovers), with a message preview and a simulated delivery log. In API mode the server sends real messages to the channels set in its environment (`CHAT_WEBHOOKS`; none by default) and this tab shows them and the delivery log |
| Wall display | Full-screen, auto-rotating 3D floor with large live counters, for a TV in the SOC |

Most summary cards and chart rows are clickable and open the matching filtered
list. Examples: "SLA breaches" opens breached incidents, a MITRE tactic opens its
incidents, a noisy rule opens its alerts, and a desk on the mini floor opens
that desk in the 3D room.

The profile menu (top right) has your status, a Light/Dark/System switch,
shortcuts, and **Preview as another user** so an admin can check what each role
sees. The sun/moon button next to it toggles the theme in one click.

### Roles

| Role | Can do |
| --- | --- |
| Administrator | Everything, including users, roles and the Wazuh connection. Always keeps every permission |
| SOC manager | Assign work, close incidents, edit SLA targets, manage seating |
| Incident responder (L3) | Work, assign and close incidents |
| SOC analyst (L2) | Work and close incidents |
| Triage analyst (L1) | Triage, open incidents and escalate. Cannot assign or close |
| Read-only viewer | View dashboards, incidents, floor and team |

Admins can change any role's permissions or create new roles. The page enforces
permissions in the browser only, as a demo. A real build must enforce them on
the backend too.

### Desk status colours

| Colour | Meaning |
| --- | --- |
| Red (pulsing) | Unresolved critical or high incident that is not contained, or any incident past its SLA |
| Violet (pulsing) | Analyst asked for help |
| Amber | Working on medium or low incidents |
| Green | At desk, no open incidents |
| Grey | On shift but away from desk |

A live simulation (on by default, adjustable in Preferences) adds alerts,
creates incidents and moves cases along, so the floor changes colour over time.
It never changes an incident you have worked on or have open.

## What is saved, and where

Everything is saved automatically in **this browser** (`localStorage`), validated
when it is read back, and versioned so older saves are upgraded:

- incidents with their owners, notes, evidence, response actions, escalations and
  activity; alerts; automation runs; agent and seating state;
- preferences, users, roles and audit log, playbooks, handovers and the draft,
  saved hunts and findings, threat-intel status, terminal history and snippets,
  notification read state.

A damaged save is set aside (not deleted) and the sample is loaded with a
message. If storage is full or blocked, the side rail says "Not saving".
Another browser or device starts from the sample. Nothing leaves the browser.

## What is simulated, and what is not

| Simulated (sample data, labelled on screen) | Real behaviour in the browser |
| --- | --- |
| Every incident, alert, agent, person, shift crew and the 14-day history; threat-intel feed; hunting events; Wazuh connection; Teams/Slack delivery; automation results | Correlation rules, incident lifecycle, assignments, notes, evidence, escalations, approvals workflow, analytics calculations, terminal commands, reports and CSV export, persistence, notifications |
| Roles, permissions, MFA, audit log and two-person approval **as security controls** (browser only; see [security.md](docs/security.md)) | The same rules applied consistently to what the interface lets you do |

## Tech

- Plain HTML, CSS and JavaScript, built from `src/` into one self-contained page.
- [three.js r128](https://threejs.org/) and its `OrbitControls`, loaded from a CDN with Subresource Integrity hashes, for the 3D room.
- Fonts from Google Fonts: Space Grotesk, Inter and JetBrains Mono.
- Preferences and drafts are stored in the browser's `localStorage` and validated every time they are read back.

## Roadmap

1. Add a small backend (for example Python with FastAPI) that reads from a
   **lab** Wazuh deployment (the official single-node Docker setup) with a
   read-only user. Credentials stay on the server and never reach the browser.
2. Replace the sample data with backend API calls, one view at a time,
   starting with Alerts (Wazuh indexer) and agent status (Wazuh server API).
3. Move persistence from the browser to that backend (the snapshot format and
   validation in `05c-world-store.js` are designed to become the API's shape).
4. Architecture steps in [docs/architecture.md](docs/architecture.md): ES modules
   for the pure logic, one state store with named mutations, an escaping
   template tag.
5. Open items from the second review: [docs/review-2.md](docs/review-2.md#10-not-done-in-this-round).

## Security notes

**Watchfloor is not access-controlled.** Roles, permissions, MFA, the audit log
and two-person approval all run in the browser and can be changed by anyone with
DevTools. They show how the product would behave; they do not protect anything.
[docs/security.md](docs/security.md) explains what the prototype does (output
escaping, validation of everything typed or read from storage, SRI, no stored
secrets, CSV formula guarding) and the backend design needed before any real
data is connected.

- Never put Wazuh API passwords or tokens in front-end code or `localStorage`.
- Use a dedicated read-only Wazuh user for the dashboard backend.
- Keep `.env` files and any exported alert data out of git (see `.gitignore`).
