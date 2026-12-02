# 0010. The roster, the agents and the incident history on the server

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** project owner (asked to move the last browser-only parts to the server)

## Context

In API mode three parts of the web app still came from the browser's own sample data: the
roster (who sits at which desk, who is away, the two off-shift crews), the Wazuh agents, and
the 14 days of past incidents behind Analytics and the Overview. Seating changes stayed in
one browser, and every browser had its own history.

## Decision

**The roster is the server's.** The `Analyst` table gains the job title, shift crew (A, B, C),
whether the person works on the floor, their desk (one person per desk, enforced by a unique
index) and presence. `GET /api/v1/people` (`incidents.view`) lists them; the workspace carries
them. `POST /api/v1/people/:id` (`floor.manage`, same origin) moves someone to a desk (whoever
sits there takes the mover's old desk, in one transaction under a lock) or marks them away or
back; audited, and announced as `people.changed`. Desks must be on the floor plan
(`DESK_IDS` in `packages/contracts`; a web test keeps it equal to the plan). Accounts are not
linked to analysts yet, so in API mode only `floor.manage` changes presence.

**The agents are the server's**, in an `Agent` table loaded from the sample and marked sample,
read-only until Wazuh is connected (phase 7). The workspace carries them.

**The history is the server's.** The sample loader puts the 14 days before the live sample in
the database as ordinary closed incidents (numbered INC-3001 and up, marked sample, titled
"(sample history)", with their times, owner, escalation and outcome) and the signed past shift
handovers as handover records (marked sample, so reloading the sample never touches handovers
signed in the app). In API mode the web app generates no history: Analytics and the Overview
work from the incidents the server sends, the alert volume per hour is what the server has
stored (`alertHours` in the workspace) and the handovers are the server's. Real data later takes
the same path, so nothing changes in the web app when Wazuh is connected.

**Server data the page cannot use is reported.** If the snapshot from the server fails the
page's checks, the page says so in red and saves nothing, instead of showing its own sample
data as if it came from the server.

## Consequences

- Everything the app shows in API mode comes from the server; only drafts and personal
  preferences stay in the browser.
- The workspace grows (about 320 incidents with the sample history); the limit stays at 2,000.
- People and agents that exist on the server but not in the web app's sample (for example an
  agent added later) are not shown until the web app builds those lists from the server too;
  with real Wazuh data (phase 7) the agent list will come from the server alone.
