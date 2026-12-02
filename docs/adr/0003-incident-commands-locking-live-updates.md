# 0003. Incident commands, optimistic locking and live updates

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (started phase 4 of the [full-stack plan](../full-stack-plan.md))

## Context

Phase 4 moves every change to an incident from the browser to the API, so several
analysts can work on the same incidents. The web app already funnels every change
through named actions in `07c-incident-store.js` (assign, set status, close, add a
note, ...). Two analysts editing the same incident must not overwrite each other
silently, and each should see the other's changes without reloading.

## Decision

**One command endpoint per incident, mirroring the store's named actions.**
- `POST /api/v1/incidents/:id/commands` with `{expectedVersion, command}`, where
  `command` is one of a fixed set (`assign`, `setStatus`, `close`, `reopen`,
  `setHelp`, `escalate`, `addNote`, `setPlaybookStep`, `addAction`,
  `setActionState`, `addIndicator`, `addEvidence`, `reviewLink`), each with its own
  schema in `packages/contracts`. `POST /api/v1/incidents` creates one.
- Each command type names the permission it needs (the same as the web app's
  buttons today); the server checks it, plus the same business rules the browser
  applies (an open incident, a closing reason and lessons learned, escalation only
  to L3, Lead or Hunt analysts, valid transitions).
- The response is the full updated incident, so the browser shows exactly what
  the server stored.

**Optimistic locking.**
- Every incident has a `version`. A command carries the version it was based on;
  the update succeeds only if the row still has that version (a single
  `UPDATE ... WHERE id = ? AND version = ?`), and increments it.
- A stale command gets `409 Conflict` with the current incident, so the page can
  show what changed instead of overwriting it.

**Audit.**
- Every command writes an audit event (`incident.<command>`) with the incident ID
  and the changed non-text values (status before and after, owner, reason code).
  Free text (notes, lessons learned, evidence descriptions) stays on the incident,
  never in the audit log, following the rule in AGENTS.md and security.md.

**Live updates: server-sent events.**
- `GET /api/v1/events` keeps a stream open for signed-in users with
  `incidents.view` and sends `{type: 'incident.changed', id, version}` after
  every successful command. The page fetches the incident when the version is
  newer than its own copy. Events carry no incident content.
- Same-origin, cookie-authenticated; the session is re-checked every 30 seconds
  and the stream closes when it ends.
- The event bus is in-process for now (one API instance). Running several
  instances needs PostgreSQL `LISTEN/NOTIFY` or similar; that is phase 6 work.

**Analyst roster in the database.**
- An `Analyst` table (ID, name, tier) seeded from the sample fixture, so the
  server can check owners and escalation targets. Incidents keep the owner's
  display name, as today.

## Consequences

- In API mode the browser's store actions send commands and apply the server's
  response; nothing is changed locally first. The read-only notices go away.
- The simulation stays off in API mode: the API is the only writer.
- Automation runs, handovers, playbooks and the access screens still live in the
  browser; they move with their own tables later.

## Alternatives considered

- **One REST endpoint per change** (`PATCH /incidents/:id`, `POST /incidents/:id/notes`,
  ...): more endpoints and more places to repeat the version check and audit; the
  named commands already exist in the web store.
- **WebSockets:** two-way traffic is not needed; server-sent events work through
  proxies and reuse the session cookie.
- **Last write wins:** simple, but silently loses an analyst's change.
