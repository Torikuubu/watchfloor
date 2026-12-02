# Watchfloor security model

Watchfloor today is a **browser-only prototype running on simulated data**. This
document says plainly what that means for security, what the prototype does to
stay well-behaved, and what a real deployment needs before it touches live SOC
data.

## 1. What the prototype is not

None of the following is a security control. They exist to show how the product
would behave, and the interface says so where they appear.

| Feature | Why it is not security |
| --- | --- |
| Users, roles and permissions | Checked only in the browser. Anyone can change them with DevTools or by editing `localStorage`. |
| "Preview as" another user | A demonstration of role-based screens, not impersonation and not access control. |
| MFA column | Decorative. There is no sign-in, so nothing is enforced. |
| Audit log | Kept in `localStorage`, so it can be edited or deleted. It is not tamper-evident. |
| Two-person approval for automation | In the browser build, enforced by page code only; a determined user can bypass it. In API mode the server enforces it (section 2a). |
| Sessions | None. There is no expiry or revocation. |

**Rule:** do not put real incident, user, host or calendar data into this build,
and do not deploy it where people could mistake it for an access-controlled tool.

## 2. What the prototype does to stay well-behaved

| Area | Measure | Where |
| --- | --- | --- |
| Cross-site scripting | Every value placed into HTML goes through `esc()` (escapes `& < > " '`). Values in attributes and inline styles are either escaped or come from fixed lists. | `src/js/01-utils.js`, all views |
| Untrusted storage | Everything read back from `localStorage` is validated before use: preferences key by key, users and roles record by record, unknown permissions dropped, sizes capped. Malformed data falls back to defaults instead of breaking the page. | `src/js/01b-validate.js`, `02-prefs.js`, `08-access-model.js` |
| Input validation | Text inputs are trimmed, stripped of control, zero-width and bidirectional-override characters, and length-limited. Times must be `HH:MM`, numbers are clamped to sensible ranges, URLs must be `http(s)://`. Invalid values are rejected with a message, never silently stored. | `01b-validate.js`, `15-preferences-view.js` and forms |
| Secrets | No password, API key, token or webhook URL is stored in the browser or in the code. The Wazuh settings hold only addresses and a user name; the page says credentials belong on a backend. In the browser build Teams and Slack deliveries are simulated and need no webhook; in API mode the server sends them (section 2a). | `15-preferences-view.js` |
| Third-party scripts | three.js and OrbitControls load from CDNs with Subresource Integrity hashes, so a tampered file is refused. `scripts/sri.mjs` re-checks the hashes. | `src/index.html` |
| Spreadsheet export | CSV cells that start with `= + - @` are prefixed with `'` so a spreadsheet does not run them as formulas. | `src/js/22b-reports.js` |
| Simulated actions | Automation never makes a network call. Every run, result and log line is labelled simulated. | `src/js/21b-automation.js` |
| Analyst terminal | A fixed command registry over sample data: no shell, no `eval`, no network. Each command declares the permission it needs and the interpreter checks it before running; commands that change data need `--yes`, response actions go through the two-person automation approval, and operating-system or response words are refused with guidance. Output is written with `textContent`. Every command (and every denied attempt) goes to the audit log, with anything that looks like a password, token or key masked. | `src/js/32-terminal.js`, `32b-terminal-ui.js` |
| Code execution | No `eval`, `new Function` or string timers in the app code. (The test harness uses `eval` only to read app internals in Node.) | — |

## 2a. The API today (phases 2 to 5: sign-in, permissions, incident writes, automation runs, alert promotion, handovers, background jobs)

Design: [ADR-0002](adr/0002-sign-in-sessions-and-roles.md). What is in place:

- **Sign-in** through OpenID Connect (authorization code + PKCE, `state`, `nonce`,
  ID token verified). Locally against Keycloak in `compose.yaml` with synthetic users
  (`infra/keycloak/`). Plain http to the provider is refused unless it is on this computer.
- **Accounts** are identified by issuer + subject. A first sign-in creates an account
  with **no role**; the page then says so and loads nothing. The first administrator
  comes from `BOOTSTRAP_ADMIN_USERNAME`, once, only while no active administrator exists.
- **Sessions** are server-side: a random 256-bit ID in a `__Host-wf_session` cookie
  (`HttpOnly`, `Secure`, `SameSite=Strict`); only its SHA-256 hash is stored. Idle
  timeout 30 minutes, absolute 12 hours; disabling a user ends their sessions.
  Sign-in state is one-use (replay and tampered `state` are refused, tested).
- **Permissions** are checked by the API on every data route: no session is 401,
  missing permission is 403. A test covers every route for every role, a
  newcomer with no role and a signed-out visitor. In API mode the web page
  uses the server's permissions for the signed-in person, not browser-side roles.
- **Sign-out** is a `POST` that must carry the app's own `Origin` header. It ends the
  Watchfloor session, then sends the browser to the identity provider's end-session
  page (RP-initiated logout), so the provider forgets the sign-in too and the next
  sign-in asks for the password again (tested against Keycloak). No ID token is kept,
  so the provider asks once to confirm signing out.
- **Audit** (`AuditEvent`): sign-ins, failures, sign-outs, account creation and the
  bootstrap grant. Append-only by database trigger (`UPDATE`, `DELETE` and
  `TRUNCATE` are rejected) and hash-chained; `verifyAuditChain` detects an edit
  even by someone who disables the trigger (tested). No tokens, codes or session IDs.
- **Incident writes** ([ADR-0003](adr/0003-incident-commands-locking-live-updates.md)):
  one command endpoint per incident and one to create incidents, same-origin only.
  Each command needs its own permission (the same as the web app's buttons) and the
  server applies the same rules (open incident, closing reason and lessons learned,
  escalation only to L3/Lead/Hunt analysts on the roster, evidence dates). Optimistic
  locking: a stale version gets 409 with the current incident; three simultaneous
  writers on one version give exactly one success (tested). Every change is audited
  with non-text values only; notes, lessons learned and evidence text never enter the
  audit log (tested).
- **Users and roles** (`admin.users` only, same-origin writes): administrators assign
  roles, switch accounts off (which deletes that person's sessions at once) and edit
  role permissions. The server refuses changes to your own role or account, keeps at
  least one active administrator (one change at a time, under a database lock), keeps
  every permission on the Administrator role, and audits each change with before and
  after values (tested).
- **Automation runs and approval** ([ADR-0004](adr/0004-automation-runs-and-approvals-on-the-server.md)):
  requesting a run needs `incidents.update`; deciding needs `automation.approve`. The
  two-person rule compares **account IDs**, not display names, so the person who asked
  can never approve their own run, even with the permission (tested). Two approvers
  pressing at once give exactly one decision (tested). Runs are still **simulated**: no
  call leaves the server, and the log says so. The demo's simulated second approver runs
  only in the browser build, never in API mode. Runs interrupted by a restart are marked
  failed with the reason.
- **Alert promotion** ([ADR-0005](adr/0005-alert-promotion-on-the-server.md)): needs
  `incidents.create`, same origin only. Only level 7 and up; one incident per alert,
  even when two people press at once (tested). Audited with the alert ID, level and
  severity, never the alert text (tested).
- **Shift handovers** ([ADR-0006](adr/0006-shift-handovers-on-the-server.md)): signing needs
  `handover.write`, same origin only. The server records the incident facts itself; the
  signer's text is cleaned and length-limited, and the shift must have started in the past
  and at most 24 hours ago (tested). A signed handover cannot be edited or deleted through
  the API. Audited with counts only, never the text (tested). Drafts stay in the browser
  that is writing them.
- **Response targets** ([ADR-0007](adr/0007-background-jobs-deadlines-and-chat-delivery.md)):
  team-wide; changing them needs `settings.sla`, same origin only, audited with the values
  before and after (tested).
- **Teams/Slack delivery** ([ADR-0007](adr/0007-background-jobs-deadlines-and-chat-delivery.md)):
  real, and off until channels are set in `CHAT_WEBHOOKS`. Webhook addresses are secrets:
  they stay in the server's environment and are never stored, logged, audited or sent to
  the browser (tested). They must be https on the providers' own hosts, so a mistyped
  setting cannot make the server call an internal address (tested); start-up errors name
  the setting, never the address (tested). Requests follow no redirects and time out after
  10 seconds. Messages carry incident IDs, titles and priorities, never notes or evidence.
  Seeing the channels and the delivery log, and sending a test, need `settings.integrations`.
- **Background jobs** run in the API process on pg-boss (schema `pgboss`). The deadline
  check and the handover reminder write as "Watchfloor", and their timeline entries and
  audit events say so.
- **Data retention** ([ADR-0007](adr/0007-background-jobs-deadlines-and-chat-delivery.md)): a daily
  clean-up deletes a kind of data only when its period is set (`RETENTION_*_DAYS`); none is
  set by default, so nothing is deleted (tested). Deletions are audited with counts; the
  audit log itself is never deleted. Administrators see what each period would remove
  before choosing one. Agree the periods with the data protection officer first.
- **Live updates** (`GET /api/v1/events`, server-sent events) need `incidents.view`
  and carry only IDs, versions and states, never content. The session is re-checked every 30 seconds
  without counting as activity, so an open tab does not keep a session alive.
  The event bus is in-process: one API instance until phase 6.
- **Validation and logs**: the dev server forwards reads, sign-out and incident
  changes only. Every query, body and response is validated against `packages/contracts`;
  errors never repeat what was sent; `authorization`, `cookie`, `set-cookie` and the
  callback's `code` and `state` are redacted from logs.
- **Where it listens**: with `DEPLOYMENT=local` (the default) `API_HOST` must be a loopback
  address. `DEPLOYMENT=hosted` (ADR-0008) may listen on every address, behind the platform's
  TLS ingress, and then requires https for the app and the identity provider (tested). The
  database holds only synthetic sample data.
- **Evidence files** ([ADR-0011](adr/0011-evidence-files-in-blob-storage.md)): attaching needs
  `incidents.update` and the same origin, up to 25 MB, once per evidence record (never replaced);
  stored under a server-made name with the SHA-256 recorded. Downloads need `incidents.view`, are
  always `application/octet-stream` attachments with `nosniff` and a sandboxing CSP, and are
  audited (tested). File names never enter the audit log. In Azure the storage account takes no
  shared keys and no public access; the app signs in with its managed identity. No malware
  scanning on upload (Defender for Storage is a separate decision).
- **Seating and presence** ([ADR-0010](adr/0010-roster-agents-and-history-on-the-server.md)): changing
  them needs `floor.manage`, same origin only; a desk must be on the floor plan and holds one
  person (database index; swaps under a lock, tested); audited. An analyst whose account an
  administrator linked to them ([ADR-0012](adr/0012-accounts-linked-to-analysts.md)) may change
  their own presence, never a desk or anyone else's (checked by the server, tested). Links are
  made by hand (`admin.users`, audited), never matched by name or e-mail; one account per analyst.
- **Rate limits** ([ADR-0009](adr/0009-rate-limits.md)): per address, sign-in 60 and everything
  else 3,000 requests a minute; per account, 600 reads and 120 changes a minute; the health check
  is exempt. Over a limit: 429 with Retry-After (tested). Counted per instance, which is exact
  while the app runs as one.

## 3. Design for a real deployment

The frontend stays almost as it is. Everything that needs trust moves to a
small backend that the browser talks to over HTTPS.

```text
Browser (Watchfloor UI)
   │  HTTPS, session cookie (HttpOnly, Secure, SameSite=Strict)
   ▼
Watchfloor API  ── RBAC check on every request ── append-only audit
   │                         │
   │                         └─ PostgreSQL (incidents, assignments, handovers, audit)
   ├─ Identity provider (OIDC, e.g. Entra ID) — sign-in and MFA
   ├─ Secrets vault / environment — Wazuh and chat credentials
   └─ Adapters: Wazuh API + indexer (read-only), Teams/Slack webhooks, later EDR/firewall
```

### Authentication

- Sign-in through the company identity provider using OpenID Connect
  (authorization code flow with PKCE). MFA is enforced by the identity
  provider, not by Watchfloor.
- The backend creates a server-side session and sets an `HttpOnly`, `Secure`,
  `SameSite=Strict` cookie. No tokens in `localStorage`.
- Idle timeout (for example 30 minutes) and absolute timeout (for example
  12 hours). Sessions can be revoked centrally; disabling a user ends their
  sessions immediately.

### Authorisation (RBAC)

- Roles and permissions keep the names used in the prototype
  (`incidents.assign`, `automation.approve`, ...), so the UI mapping stays.
- Group membership from the identity provider maps to roles; local role
  overrides are an admin action that is itself audited.
- The API checks the permission on **every** request. The browser only hides
  buttons for convenience.
- Two-person approval is enforced on the server: the approver must hold
  `automation.approve` and must not be the requester.
- At least one active administrator must always exist (the prototype already
  enforces this in the UI; the server must enforce it too).

### Audit

- An append-only table: who, what, when, from where (IP, user agent), target
  object, before and after values for changes.
- No update or delete rights for the application's database user on that table.
- Each record carries a hash of the previous record so gaps or edits are
  detectable; ship copies to the SIEM (which may be Wazuh itself).
- Never log task text, alert payload secrets or tokens in plain application logs.

### Secrets and integrations

- Wazuh API and indexer credentials live in a vault or environment variables on
  the backend, for a **read-only** Wazuh user.
- TLS verification on by default; turning it off is an audited admin action.
- Teams/Slack webhook URLs are secrets and are stored server-side only.
- Response automation (block, isolate, disable account) calls real systems only
  from the backend, with per-action permissions, approval, rate limits and a
  dry-run mode, and every call audited.

### Analyst terminal

- `termExecute` is the boundary: it receives a parsed `{name, args, flags}` and returns plain data blocks. In a real deployment the browser sends that object to an API endpoint, and the server checks the permission, runs the command against real data in an isolated worker with a time and output limit, audits it, and returns the same blocks. The browser-side UI does not change.
- Commands stay an allow-list. No command passes user input to a shell, a query language without parameters, or a file path.
- Commands that change data require confirmation and, for response actions, a second approver, enforced on the server.

### Transport and browser hardening

- Serve over HTTPS with HSTS.
- Response headers: `Content-Security-Policy` (scripts from self plus the pinned
  CDN files, `connect-src` limited to the API, `frame-ancestors 'none'`),
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.
- Move inline scripts into files so the CSP can drop `'unsafe-inline'`.

### Data handling

- Calendar, incident and user data are personal data: define retention per
  table, and support export and deletion requests.
- Use synthetic data in development, tests and demos. Never copy production data
  into the browser build.

## 4. Before connecting real data — checklist

- [x] Backend with OIDC sign-in and server sessions is in place (phase 3)
- [x] Every API endpoint checks a permission. The permission matrix (`apps/api/test/permissions.test.ts`) tries every registered route as signed out, signed in without a role and each role, and fails CI if a route is missing from it (phase 6)
- [x] Audit table is append-only, hash-chained and copied off the database (every event to the platform's log store; `audit:compare` finds changes; phase 6, ADR-0008)
- [ ] Credentials are in a vault; the browser holds none (the Azure templates use Key Vault references only; ticked once deployed)
- [x] CSP (no `unsafe-inline` for scripts) and security headers are set; SRI hashes verified (`node scripts/sri.mjs`) (phase 6, ADR-0008)
- [ ] Simulated-data banners are replaced by a clear data-source indicator showing the real connection state
- [ ] A security review of the backend has been done
