# Analytics: data assessment and model

Written before building the Analytics section, as the brief asked: what the
application already records, what was missing, and what was added. All data is
simulated sample data.

## 1. What existed

| Source | What it holds | Limits for analytics |
| --- | --- | --- |
| Live incidents (23, covering the last ~14 hours) | Severity, status, category (MITRE tactic), host, priority, owner, created, acknowledged and resolved times, escalation owner, per-incident timeline with actor, response actions with state, notes, closure reason | No time for escalation or containment ("respond"); no complexity measure; only the current shift's people |
| History (`HIST`, 14 days) | Hourly totals only: incidents opened (severity, category) and closed (severity, minutes to acknowledge and resolve) | **No incident records, no owner, no shift, no escalations, no containment time.** Opened and closed were drawn separately, so backlog and ageing could not be derived |
| Analysts (17) | Name, tier (Lead, L1–L3, Hunt, DE), role, desk, presence | All on the current shift. No roster for the other two shifts, no team grouping |
| Shift | One shift in Preferences (name, start, end) | No shift calendar, so incidents could not be attributed to shifts |
| Handovers | 2 sample records plus any signed in this browser: carried incidents, notes, counts | No history of handover completion over time |
| Automation runs, hunting findings | Requested by, approved by, times | Usable as activity |

## 2. What was added

| Addition | Why | How it stays coherent |
| --- | --- | --- |
| **Shift calendar**: three 8-hour shifts (A, B, C), anchored on the shift start in Preferences | Attribute every incident and handover to a shift | `shiftOf(t)` is the single rule used everywhere |
| **Roster**: the 17 analysts on the floor form the current shift's crew (B); two smaller crews (7 each) cover shifts A and C | Workload across shifts needs people on every shift | Off-shift people exist only in analytics and handover records, not on the floor |
| **Teams** derived from tier: Shift leads, Triage (L1), Investigation (L2), Response (L3), Hunt & detection | Team filter without a new HR field | `teamOf(tier)` |
| **Incident-level history** (`HIST_INC`, ~350 closed incidents over 14 days) with owner, shift, acknowledged, responded (contained) and resolved times, complexity, escalation (time, from, to) and shift carry-over | Per-analyst, per-shift, backlog, ageing and escalation analytics | The hourly totals the Overview uses (`HIST`) are now **derived from these records**, so Overview and Analytics agree. History ends where the live sample begins, so nothing is counted twice |
| **Respond and escalation times on live incidents** (`respondAt`, `escalatedAt`, `escalatedBy`) | MTTR (respond) and escalation trends for the live period | Seeded deterministically; set for real when someone escalates, marks containment or completes a containment action |
| **Complexity** (Low / Medium / High) | Fair workload comparison | Live incidents: computed from correlated alerts, alert groups, affected users and systems, indicators and response actions. History: recorded with each sample record |
| **Handover history** for every past shift change | Handover completion and carry-over trends | Carried-incident counts are computed from the incident records open at that moment; the last two come from the real handover log |

## 3. Definitions

- **MTTA**: created → acknowledged (first assignment).
- **MTTR (respond)**: created → first containment (status "contained" or a containment action done).
- **Time to resolve**: created → resolved or closed as false positive.
- **SLA compliance**: share of incidents resolved within the resolve target for their severity (Preferences → SLA targets).
- **Overdue**: open past its resolve target now, or resolved after it within the period.
- **Workload points**: severity weight (critical 4, high 3, medium 2, low 1) × complexity factor (low 1, medium 1.5, high 2). Used to compare load, never to rank people.
- **Carried over**: an incident still open when a shift ended.

## 4. Fairness rules

- Closed counts are always shown next to severity mix, complexity, time spent and escalations received, never alone, and analysts are not ranked by output.
- Imbalance is flagged on **open workload points** (over 1.5× the team median, or over capacity), not on closures.
- Escalating an incident is shown as normal practice, not as a failure.

## 5. Access

- `analytics.view` (operations and shift totals, team-level workload): admin, manager, L3, L2, viewer.
- `analytics.people` (named analyst performance and workload): admin and manager. Without it, the Team tab shows only your own record, and workload is shown by team.
- No personal data beyond name, tier and work metrics is shown.
