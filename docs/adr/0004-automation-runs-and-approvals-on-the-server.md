# 0004. Automation runs and two-person approval on the server

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (asked for approvals that work across people; chose to start phase 4's remaining work with them)

## Context

Response actions such as "Isolate host" or "Disable account" can be run as
(simulated) automation. Some need a second person's approval. Until now the runs
lived only in each browser: nobody else could see a request, so the Approvals
queue could not work between two people, and the two-person rule was enforced by
page code that anyone could bypass ([security.md](../security.md), section 1).

## Decision

**Runs are stored and decided by the API.**
- `AutomationRun` and its log live in PostgreSQL. The automation catalogue (which
  action text matches which automation, the target system, whether it needs
  approval) moves to `packages/contracts`, shared by the browser and the server;
  a test keeps the web app's copy identical.
- `POST /api/v1/incidents/:id/runs` requests a run for one response action
  (`incidents.update`); `POST /api/v1/runs/:id/decision` approves or rejects it
  (`automation.approve`); `GET /api/v1/runs` lists them (`incidents.view`).
  Writes are same-origin only, like every other write.
- **The two-person rule compares accounts**, not display names: the approver's user
  ID must differ from the requester's. Two people with the same name cannot approve
  each other's requests by accident, and renaming does not get around it.
- The same rules as the browser: the incident is open, the action matches an
  automation and is not done, at most one live run per action; requesting moves the
  action to "in progress", success marks it done (and records the response time for
  containment), rejection moves it back to "planned". Every request and decision is
  audited and written to the incident's timeline.

**Running stays simulated.**
- The API never calls a firewall, EDR, directory or mail system. A run "executes" by
  writing a log entry and finishing a few seconds later, succeeding most of the time
  and failing sometimes, so both outcomes can be seen. Every log entry says so.
- A run left "running" when the API stops is marked failed at the next start,
  with the reason, rather than being left hanging.

**Live updates** carry `{type: 'run.changed', id, state}` next to `incident.changed`,
so an approver's queue and the requester's incident update without a reload.

## Consequences

- In API mode the web app requests, approves and rejects through the API; the
  simulated shift lead (`21c-approvals.js`) is used only in the standalone demo,
  where there is nobody else to approve.
- Real automation (calling real systems) remains phase 8, behind its own review:
  approvals, rate limits and a dry-run mode on top of this.

## Alternatives considered

- **Keep runs in the browser and only sync approvals:** two sources of truth for
  one run, and the rule would still be enforced by page code.
- **Compare requester and approver by name**, as the demo does: easy to get around
  and wrong when two people share a name.
