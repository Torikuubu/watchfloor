# 0005. Alert promotion on the server

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (chose alert promotion as the next part of phase 4)

## Context

Analysts promote an alert to an incident when they decide it needs work. In API mode
the Promote button was switched off: the web app could only make the incident in its
own page, so nobody else would have seen it and the alert would not have been marked
in the database.

## Decision

**The API promotes alerts.**
- `POST /api/v1/alerts/:id/promote` (no body; `incidents.create`; same origin only)
  makes a new incident from one stored alert and links the two. It answers `201` with
  the new incident.
- The same rules as the browser's Promote button: only alerts of level 7 and up;
  severity follows the level (12 and up high, 10 and up medium, otherwise low); the
  title is the alert's description; host and IP are the alert's agent and source IP.
  The threshold and the severity rule live in `packages/contracts`.
- The incident type (and so the playbook, tactic and technique) is the one whose
  detection rule raised the alert. When no type matches, the incident keeps the
  alert's own details and has no type. The browser build instead falls back to its
  first template; the server does not invent a type.
- **An alert is promoted once.** A second promotion gets `409` naming the incident.
  When two people press at once, the alert row is only linked if it is still
  unlinked, inside the same transaction that makes the incident, so exactly one
  incident is created.
- The alert is added to the incident's correlated alerts ("Promoted by …") and the
  timeline says which alert, rule and level it came from. The incident's source is
  the alert's source, so a sample alert makes a sample incident.
- The promotion is audited (`alert.promote`, with the alert ID, level and severity,
  no alert text). A new live event, `alert.changed {id, incident}`, tells other open
  pages to show the alert as promoted.

## Consequences

- Promotion works between people in API mode; the browser build is unchanged.
- One more write endpoint for the dev proxy (`scripts/proxy-rules.mjs`).
- Incidents opened by the live correlator in the browser build still have no server
  equivalent; that waits for alerts to arrive from a real source (phase 7).
