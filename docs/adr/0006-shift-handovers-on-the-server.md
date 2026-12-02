# 0006. Shift handovers on the server

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (chose handovers as the last part of phase 4)

## Context

The outgoing shift signs a handover: the open incidents with a note on each, pending
actions, observations and next steps. Until now signed handovers lived in each
browser, so the next shift on another computer could not read them, and the "no
signed handover" reminder only knew about handovers signed in the same browser.

## Decision

**The API stores signed handovers.**
- `POST /api/v1/handovers` (`handover.write`, same origin only) signs one and answers
  `201` with the stored record. `GET /api/v1/handovers` (`incidents.view`) lists the
  newest 20; the workspace includes them too.
- **The server works out the incident facts at the moment of signing**: which
  incidents are open (most severe first) with their title, priority, owner and status,
  how many were opened and closed since the shift started, how many ask for help, and
  the response actions still pending. A browser cannot send a different picture.
- The person signing sends: the shift name, its time window, who it is handed to,
  when the shift started (in the past, at most 24 hours ago), a note per open incident,
  observations, other pending work and next steps, all cleaned and length-limited like
  every other text. Notes for incidents that are no longer open are dropped.
- Two counts come from the signer's screen and are stored as such: incidents past
  their SLA targets (the targets are a per-person preference) and agents not reporting
  (agents are not on the server yet).
- **A signed handover never changes.** The incident rows are a copy of how things
  stood, not links that follow later edits. There is no endpoint to edit or delete one.
- Signing is audited (`handover.sign`) with counts only; the text never enters the
  audit log. A live event, `handover.signed {id}`, tells other open pages to fetch the
  list again.

**The draft stays in the browser** that is writing it, as before. Moving drafts to
the server (so a handover can be prepared on one computer and finished on another)
is not part of this decision.

## Consequences

- Handovers are shared between people in API mode; the browser build is unchanged.
- Phase 4 is complete: every change the web app makes in API mode now goes through
  the API, except drafts and personal preferences, which stay in the browser.
- Immutability is enforced by the API only. A database trigger like the audit log's
  could be added in a later migration if handovers become evidence.
