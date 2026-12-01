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
| Two-person approval for automation | Enforced by page code only. A determined user can bypass it. |
| Sessions | None. There is no expiry or revocation. |

**Rule:** do not put real incident, user, host or calendar data into this build,
and do not deploy it where people could mistake it for an access-controlled tool.

## 2. What the prototype does to stay well-behaved

| Area | Measure | Where |
| --- | --- | --- |
| Cross-site scripting | Every value placed into HTML goes through `esc()` (escapes `& < > " '`). Values in attributes and inline styles are either escaped or come from fixed lists. | `src/js/01-utils.js`, all views |
| Untrusted storage | Everything read back from `localStorage` is validated before use: preferences key by key, users and roles record by record, unknown permissions dropped, sizes capped. Malformed data falls back to defaults instead of breaking the page. | `src/js/01b-validate.js`, `02-prefs.js`, `08-access-model.js` |
| Input validation | Text inputs are trimmed, stripped of control, zero-width and bidirectional-override characters, and length-limited. Times must be `HH:MM`, numbers are clamped to sensible ranges, URLs must be `http(s)://`. Invalid values are rejected with a message, never silently stored. | `01b-validate.js`, `15-preferences-view.js` and forms |
| Secrets | No password, API key, token or webhook URL is stored in the browser or in the code. The Wazuh settings hold only addresses and a user name; the page says credentials belong on a backend. Teams and Slack deliveries are simulated and need no webhook. | `15-preferences-view.js` |
| Third-party scripts | three.js and OrbitControls load from CDNs with Subresource Integrity hashes, so a tampered file is refused. `scripts/sri.mjs` re-checks the hashes. | `src/index.html` |
| Spreadsheet export | CSV cells that start with `= + - @` are prefixed with `'` so a spreadsheet does not run them as formulas. | `src/js/22b-reports.js` |
| Simulated actions | Automation never makes a network call. Every run, result and log line is labelled simulated. | `src/js/21b-automation.js` |
| Analyst terminal | A fixed command registry over sample data: no shell, no `eval`, no network. Each command declares the permission it needs and the interpreter checks it before running; commands that change data need `--yes`, response actions go through the two-person automation approval, and operating-system or response words are refused with guidance. Output is written with `textContent`. Every command (and every denied attempt) goes to the audit log, with anything that looks like a password, token or key masked. | `src/js/32-terminal.js`, `32b-terminal-ui.js` |
| Code execution | No `eval`, `new Function` or string timers in the app code. (The test harness uses `eval` only to read app internals in Node.) | — |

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

- [ ] Backend with OIDC sign-in and server sessions is in place
- [ ] Every API endpoint checks a permission; tests prove a viewer cannot write
- [ ] Audit table is append-only and shipped off the box
- [ ] Credentials are in a vault; the browser holds none
- [ ] CSP and security headers are set; SRI hashes verified (`node scripts/sri.mjs`)
- [ ] Simulated-data banners are replaced by a clear data-source indicator showing the real connection state
- [ ] A security review of the backend has been done
