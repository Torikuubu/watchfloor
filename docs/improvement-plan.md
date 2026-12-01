# Watchfloor improvement plan

Status: Phases 1–4 complete (see the phase logs at the end). Phases 5–6 not started.
Constraint: no Wazuh integration in this programme. Watchfloor runs as a
standalone SOC operations platform on clearly labelled simulated data.

## 1. Assessment of the current application

Watchfloor is a working single-page prototype: one `index.html` file
(about 3,600 lines, 290 KB) with inline CSS and JavaScript, plus three.js r128
and OrbitControls loaded from CDNs.

What it does well:

- Covers the right SOC surfaces: overview KPIs, incidents, alerts, agent
  health, a 3D/2D analyst floor, wall display, shift handover, MITRE coverage,
  playbooks, Teams/Slack configuration, roles and an audit log.
- The 3D floor is distinctive and already interactive: desk status lights,
  click-to-fly, labels, and a 2D fallback.
- Navigation has back history, filters, styled dropdowns, hover labels,
  light/dark themes and keyboard shortcuts.
- Every view renders without console errors in Chrome (tested at 1440×900 and
  phone width).

How it works internally:

- All data is generated in memory at page load from hand-written seeds and a
  seeded random generator. A timer (default 8 s) simulates new alerts,
  incidents, status changes and agent disconnects.
- Views render by building HTML strings and assigning `innerHTML`. Output is
  escaped with `esc()`.
- Preferences, roles/users, playbooks, handovers and the handover draft persist
  in `localStorage`. Incidents and alerts do not, so they reset on reload.

## 2. Biggest gaps

### Usability

- **The overview is dense.** It has 6 KPIs, a line chart, a mini floor, two
  lists, a stacked bar, a MITRE breakdown, a rules table and an agent card in
  one view. There is no time-range filter and no comparison with a previous
  period.
- **Incidents are a list plus a narrow drawer.** There is no full
  investigation workspace. Priority (separate from severity), escalation owner,
  response target, IOCs, affected users, evidence, containment actions, closure
  reason and lessons learned are all missing.
- **The simulation is random, not narrative.** New incidents are picked at
  random from 19 templates, so the data doesn't tell coherent attack stories and
  there is no correlation, for example "failed logins, then a success, then
  privilege escalation" grouped as one investigation.
- **Workforce management is shallow.** Overload is shown only as "open count of
  capacity". There is no escalation queue, overdue-task view or imbalance
  indicator.
- **The sidebar is long.** There are 15 items across 5 groups, and it will grow
  with Threat intel, Hunting and Reporting.

### Functional

- **Honesty issue (fixed in Phase 1):** the sidebar showed
  "wazuh-manager (lab)" with a pulsing green "live" dot, and the alert stream
  said "Live". Both now say "Simulated data / no live source connected".
- Rule IDs, agent names and the "Agent health" page imitate Wazuh. This is fine
  as illustration, but every such page needs a visible "simulated" label (see
  Phase 2).
- **MITRE coverage is a static table of rule counts.** It doesn't respond to the
  time-range or severity filters, has no "last triggered" date and no partial
  coverage, and isn't labelled clearly enough as illustrative.
- **Persistence is inconsistent.** Roles and playbooks survive a reload but
  incidents don't, so a playbook step reference can point at an incident that no
  longer exists.
- **Handover history doesn't persist incident state.** It stores counts and
  notes only.

### Architecture

- **A single 290 KB file mixes everything:** data, state, rendering, 3D and
  styles. It is hard to review, test or split between people.
- **Global mutable state with ad-hoc refreshes.** The simulation timer
  re-renders whole views every few seconds, and views protect focus with
  case-by-case workarounds.
- **String-built HTML everywhere.** This is safe today because of `esc()`, but
  one missed escape is an XSS bug.
- **No tests, linting or build.** CDN scripts have no Subresource Integrity
  hashes. three.js r128 (2021) uses the deprecated `examples/js` globals.

### Security (prototype limitations)

- **There is no authentication.** "You" is a hard-coded administrator.
- **Roles and permissions are checked only in the browser.** Anyone can change
  them with DevTools or by editing `localStorage`. The "Preview as" feature is
  for demonstration only and must not be read as access control.
- **MFA status is a decorative column**, not real MFA.
- **The audit log lives in `localStorage`**, so it is editable and not
  tamper-evident.
- **There are no sessions,** so no expiry or revocation.
- **Good already:** webhook URLs and Wazuh credentials are never stored, and the
  UI says secrets belong on a backend.

## 3. Prioritised improvements

1. **Honest data labelling** everywhere (done for connection status; finish in
   Phase 2): a global "Simulated data" banner, labelled sample pages, no live
   indicators.
2. **Split the file into modules** so later phases are safe to make (see
   architecture below).
3. **Redesign the overview:**
   - Sections: "Right now" (needs action), "Trends" (alerts and incidents over
     time compared with the previous period) and "Performance" (MTTA and MTTR
     against targets as progress indicators).
   - A shared time-range filter.
   - Move detail to dedicated pages.
4. **Incident investigation workspace:**
   - A full-page incident view with priority, escalation owner, SLA targets,
     timeline, notes, IOCs, affected users/hosts, evidence, containment actions,
     and closure with reason and lessons learned.
5. **Scenario-based sample data:**
   - 6–8 coherent attack stories (brute force to privilege escalation, phishing
     to credential theft, ransomware staging, web shell, insider data access,
     agent tampering), each with correlated alerts, IOCs and timelines.
   - The simulation advances these stories instead of spawning random
     incidents.
6. **Workforce management:**
   - Overload and imbalance indicators, escalation queue, overdue items,
     unassigned high-severity watch.
   - A structured handover: unresolved incidents, ongoing investigations,
     observations, pending actions, recommended next steps.
7. **Physical SOC:**
   - Zones (operations floor, IR room, threat-intel pod, briefing room,
     equipment racks).
   - Workstation states: active, idle, locked, disconnected.
   - Zone inspection.
   - Better desks, chairs and monitors, and a central video wall.
   - Performance budget and the 2D fallback kept.
8. **MITRE coverage v2:** covered, partial and uncovered; percentages by tactic;
   last triggered; responds to filters; labelled "illustrative".
9. **Threat intelligence:** an indicators table (IP, domain, hash) with
   confidence, severity, source and last seen, linked to incidents.
10. **Reporting:** incident summary, MTTA/MTTR performance, workload, coverage
    and shift activity, exportable as CSV and print-friendly HTML.
11. **Response workflows (SOAR-style):** playbook runs with manual approval
    steps and an execution history, every action marked "simulated".
12. **Threat hunting:** a searchable sample-event store, host and user
    timelines, saved queries and findings.
13. **Security foundation:** a documented backend design for authentication,
    RBAC and audit, input validation helpers, and SRI on CDN scripts.

Items 11 and 12 come last on purpose: they are the largest and add the most
complexity.

## 4. Implementation order

| Phase | Scope | Exit check |
| --- | --- | --- |
| 2. Core interface | Module split; honesty banner and labels; overview redesign with time-range filter and period comparison; sidebar regrouping | Every existing view still works; no console errors; overview fits one screen at 1440×900 |
| 3. SOC operations | Scenario data and correlation; incident workspace; workforce page; structured handover; audit history for incident actions | A scenario can be followed end to end: alert, correlated incident, investigation, closure, handover |
| 4. Physical SOC | Zones, workstation states, room detail, zone inspector, 2D parity | Stays responsive on a mid-range laptop; 2D fallback works without WebGL |
| 5. Capabilities | MITRE v2, threat intel, reporting, then response workflows and hunting | Coverage numbers change correctly with filters; reports export |
| 6. Security and quality | Auth/RBAC/audit backend design doc, input validation, SRI, tests for pure logic, full interaction pass | Checklist of all buttons, filters and forms passes |

## 5. Proposed architecture

Keep plain JavaScript (no framework rewrite) but move to ES modules with a small
build:

```text
watchfloor/
  index.html
  package.json            Vite (dev server + build), Vitest, ESLint
  src/
    main.js               boot, router
    state/store.js        single store with subscribe(); views re-render on change
    data/scenarios/*.js   coherent sample attack stories (clearly simulated)
    data/simulator.js     advances scenarios over time
    domain/*.js           pure logic: SLA, analyst state, correlation, coverage (unit-tested)
    views/*.js            overview, incidents, incident-workspace, alerts, workforce, ...
    components/*.js       dropdown, tooltip, drawer, charts, filters
    floor/three-room.js   3D room (three.js from npm, current version)
    floor/plan-2d.js
    styles/*.css          tokens, layout, components
  docs/                   this plan, architecture, security model
```

Later backend (separate phase, not now):

- An API service (for example Python FastAPI or Node) with PostgreSQL.
- Sign-in through the company identity provider (OIDC, for example Entra ID),
  with MFA enforced there.
- RBAC checked on every API call.
- An append-only audit table.
- Short-lived sessions with server-side revocation.
- Secrets in a vault or environment variables only.
- Wazuh becomes one adapter behind the same API, so the frontend doesn't change
  when it is connected.

## 6. What could break during the changes

- **Bookmarked links** (`#incidents`, `#floor` and so on). Keep the hash names
  stable.
- **Saved browser data:** `watchfloor:prefs`, `watchfloor:access`,
  `watchfloor:playbooks`, `watchfloor:handovers`. A shape change needs a
  migration step or a version key.
- **The 3D view:** upgrading three.js renames colour and encoding APIs
  (`outputEncoding` becomes `outputColorSpace`) and changes how OrbitControls is
  imported.
- **Publishing:** the hosted demo is currently one file, so a multi-file build
  must still publish as a static bundle.
- **Behaviour that depends on DOM details:** the styled dropdowns (they wrap
  every `select.select`), hover labels (they move `title` into `data-tip`),
  back-navigation snapshots (they copy filter objects), and permission IDs used
  in saved roles.
- **Incident IDs in sample deliveries and handovers** may no longer match after
  the move to scenario data.

## Phase 2 log

Done:

- **Source split.** `index.html` became `src/` (template, 10 CSS files, 34 JS files) plus a
  dependency-free build (`scripts/build.mjs`). The first rebuild was verified byte-for-byte
  identical to the original page before any feature changes. The fragments still share one
  private scope; converting them to ES modules is planned area by area.
- **Data honesty.** A "Simulated data" banner sits under the top bar. It can be hidden, and
  the "Sample data" chip brings it back. Charts carry a "Simulated" tag. There are no live
  indicators.
- **Sidebar regrouped by workflow:** Monitor (overview, alerts, agent health, coverage),
  Respond (incidents, playbooks), Shift (team, handover, floor, wall display) and Admin.
- **Overview redesign:**
  - Three sections: Right now, Trends and Performance. Trends and Performance can be
    collapsed, and the choice is remembered per viewer.
  - Time range (this shift, 24 hours, 7 days) and severity filters.
  - Comparison with the previous period of the same length.
  - Line chart (incidents opened and closed, or alerts) with the previous period dashed;
    incidents-by-category bars with previous-period ticks; alert-arrival heatmap; progress
    bars for response targets; workload bars against capacity.
  - The chart colours pass the palette validator (colour-vision deficiency and contrast) on
    both the dark and light surfaces.
- **14 days of simulated hourly history** (`src/js/06-data-history.js`) feeds the comparisons.
  Where the live sample incidents exist, they replace the history for those hours, so
  nothing is counted twice.
- The noisiest-rules table moved from the overview to the Alerts page.

Tested: every page renders, plus the incident drawer, back button, dropdowns, summary-card
links, wall display open and close, all three time ranges times both severity filters, and
phone width with no sideways scrolling. No console errors.

Known limits carried into Phase 3:

- The overview filters are not yet saved in back-navigation history.
- The history is aggregate-only, so trend points can't open the underlying incidents.
- `agentCardHTML` in `18-agent-health.js` is no longer used and can be removed.
- `04-data-playbooks.js` also holds the incident, alert and noisy-rule sample data, so it
  should be renamed or split in Phase 3.

## Phase 3 log

Done:

- **Scenario stories** (`src/js/04c-data-scenarios.js`). Every sample incident now has a coherent
  story: a narrative, the chain of correlated alerts with the reason each was linked, affected users
  and systems, IOCs, evidence, and containment and remediation actions. Domains use the reserved
  `.example` TLD and IPs come from the documentation ranges.
- **Priority.** A matrix of severity × asset tier (tier 1 domain controllers, file and database
  servers; tier 2 production; tier 3 workstations) gives P1–P4.
- **Live correlation** (`src/js/29-simulation.js`). Random incident spawning was replaced by a story
  engine that plays four attack stories in rotation, plus correlation rules over the alert stream:
  - 8+ failed logins, then a success from the same IP, opens an account-compromise incident.
  - A later sudo on that host joins the same incident and raises it to critical.
  - A phishing link opened after delivery opens an incident; a later form submission raises it to high.
  - A malware detection pulls in its download trail.
  - 3+ connections to a listed C2 address open a beaconing incident.
- **Investigation workspace** (`#case`, `src/js/12b-case.js`):
  - Lifecycle stepper; owner and escalation owner; respond and resolve targets.
  - Story; grouped correlated alerts; response actions with states.
  - Playbook; affected users, hosts, IOCs (copyable) and evidence.
  - Activity log with the actor on every entry.
  - Closing requires a reason and at least a sentence of lessons learned.
  - Closing from the quick-look drawer routes to this form.
- **Audit trail.** Assignments, status changes, escalations, help requests, action updates, playbook
  steps, notes, IOCs and evidence are all logged with who and when.
- **Workforce** (`src/js/14-team.js`):
  - Staffing, over-capacity, unassigned P1/P2, escalations and overdue work.
  - Workload balance with suggested moves.
  - Assign to the best available analyst (at their desk, least loaded, L2+ for critical or high).
  - Analyst profile drawer.
- **Structured handover** (`src/js/19-handover.js`): five sections per the template, with a per-incident
  note, a warning for P1/P2 without notes, and the full structured record kept on sign-off. Older
  single-note drafts migrate automatically.
- Sample workload made realistic: one analyst is over capacity while others are idle, so the
  rebalancing features have something to show.
- The overview filters are now saved in back-navigation history.

Tested:

- Every page, plus the full investigation flow on INC-4122: action state, note, escalation, a blocked
  close without lessons, then a successful close and back navigation.
- Live correlation at a 3-second tick: account takeover (failed logins, then success, then sudo, raised
  to critical); phishing (raised to high on form submission); malware with its download trail.
- Workforce assign-to-best, the profile drawer, and the handover warning and sign-off.
- Role preview as L1: can't close or reassign, but can add notes.
- Wall display, and phone width with no sideways scrolling. No console errors.

Known limits carried forward:

- Sample incidents, notes and closures live in memory and reset on reload. Only preferences, roles,
  playbooks and handovers persist (in this browser).
- `agentCardHTML` in `18-agent-health.js` is still unused.
- Evidence is recorded as metadata only; there is no file upload.

## Phase 4 log

Done:

- **Layout.** The room grew to 30 × 20 m with seven zones defined once in `src/js/07b-floor-model.js` and
  shared by the 3D room, the 2D plan and the panel:
  - operations floor, video wall, command desk, threat-intelligence pod (two new desks, T1 and T2),
    incident-response room, briefing room, equipment room
- **3D realism** (`src/js/17-floor-3d.js`):
  - tiered risers with lit edges; a raised command platform
  - a 14 m four-panel video wall (adds a floor-status panel); acoustic panels
  - glass partitions with aluminium frames and doorways; a half-height solid wall in the equipment room
  - triple monitors on arms; a more detailed office chair (lumbar back, headrest, armrests)
  - IR room oval table with six chairs and a live wall screen; briefing table with eight chairs and a screen
  - five racks with unit-panel textures and blinking status LEDs (one amber warning); cooling unit, cable tray
  - raised-floor and timber floors, lockers, an entrance sign, and ceiling light strips shown only from eye level
  - zone accent lighting
- **Workstation states**, separate from analyst state:
  - **active:** at the desk with open work or activity in the last 20 minutes
  - **idle:** signed in, no activity
  - **locked:** the analyst is away
  - **disconnected:** desk C6 has a sample network fault
  - **unassigned**
- **How the states show:**
  - Each state has its own monitor screen: dashboard, screensaver, lock screen or "NO SIGNAL".
  - A **Colour by People / Workstations** toggle drives the desk lights, labels, 2D plan and legend.
- **Zone inspector.** Pick a zone or click its floor (3D or 2D) to fly there, outline it and open a zone panel:
  - **Operations, command and intel:** occupancy, people and workstation states, desks.
  - **IR room:** a simulated booking. It is "in use" when a P1 incident is being investigated or
    contained, and shows the bridge incident.
  - **Briefing room:** the next handover.
  - **Equipment room:** rack list, labelled sample facility data that is not monitored.
  - **Video wall:** what it shows, plus a link to the wall display.
- **Desk panel** adds workstation state and last activity, shift, workload and active incidents with
  priority, plus a Profile link.
- **Performance.** Pixel ratio is capped at 1.75; small parts don't cast shadows; LEDs stop blinking when
  reduced motion is on.
- **Fallback.** If WebGL or the 3D library is unavailable, a "Switch to the 2D plan" button appears.
- **Phone.** Floor controls become one scrollable row, and the legend and filter row hide (their counts
  are in the panel below).

Tested: every page renders; 3D zone fly-to for the equipment and IR rooms; workstation colouring (9 active,
6 idle, 2 locked, 1 disconnected, 3 unassigned); desk selection showing workstation state; 2D zone click;
2D and mini plans show all 21 desks; wall display; seating includes the new desks; phone width with no
sideways scrolling. No console errors.

Not measured: frame rate. The test browser pane was hidden, which pauses animation frames, so frame rate
needs checking on a real machine, ideally a mid-range laptop.

## Phase 5 log

Scope: MITRE coverage v2, threat intelligence, threat hunting, simulated response automation, reporting. No Wazuh integration.

| Area | What changed | How simulated data is kept honest |
| --- | --- | --- |
| Detection coverage | Rewritten: matrix, gaps and tactic views; status, tactic, search and last-triggered filters; percentages recomputed from the filtered rows; gap ranking by impact and recent activity | "Illustrative" banner; rule counts are sample values and the page says it does not measure Wazuh rules |
| Threat intelligence (new) | Indicator list with type, verdict, confidence, source, sightings and linked incidents; drawer with copy, hunt, false positive, expire, reactivate | Feed sources are named as sample feeds; status changes kept in this browser only |
| Threat hunting (new) | Sample event store (background events plus events behind each incident), query language, histogram, pivots, saved queries, findings, open incident from a finding (new incident form now accepts a prefilled host) | Banner states the store is simulated and how many events it holds |
| Response automation (new) | Automation runs tab under Playbooks; "Run (simulated)" on matching actions in the investigation workspace; four-eyes approval (`automation.approve`, requester cannot approve own run); outcomes logged on the incident; nav badge for runs waiting | Banner: not connected to any firewall, EDR, directory or mail system; every run carries a Simulated tag; results are labelled "Simulated result"; sample failure rate ~15% |
| Reports (new) | Five report types, period selector, document preview, CSV download (uses the viewer's download prompt when hosted), copy CSV, copy as text. CSV cells starting with = + - @ are prefixed to avoid spreadsheet formula injection | Every report and export states it is simulated sample data |
| Access | New permissions `reports.view` and `automation.approve` (browser-only, like all role checks) | — |

Tested in the browser: every new view renders with no console errors; hunt query, pivot, saved query, finding to incident; intel to hunt pivot; approval flow (approve, run, success, badge clears); case-page run button; all five reports for each period; no page overflow at 375 px.

## Phase 6 log

Scope: security and quality. No Wazuh integration; no new features.

| Area | What changed |
| --- | --- |
| Security review | An independent read-through of every `innerHTML` sink and every `localStorage` read. It found stored values that could inject markup (shift times, capacity, role and user IDs, channel IDs, playbook and step IDs, handover counts and priorities, hunting findings) and stored values that could stop the app loading (`"null"` preferences, a role without permissions, an unknown overview range, a non-string shift time, malformed playbooks). All are fixed. |
| Validation | New `src/js/01b-validate.js`: `cleanText` (trims, removes control, zero-width and bidirectional-override characters, caps length), `isTime`, `clampInt`, `httpUrl` (http/https only), and one cleaner per stored record type. Preferences are validated key by key on load and on every change; invalid form values are rejected with a message and the field is marked invalid. Users and roles are validated record by record, unknown permissions dropped. Saved queries, findings and handovers are capped in number. |
| Typed input | Every text field that is saved goes through `cleanText` with a length limit; `maxlength` added where missing. The live-simulation interval is capped at 120 s (an uncapped value overflowed the browser timer and flooded the simulation). |
| Defence in depth | Escaping added at the flagged render sites even where validation now guarantees the format. |
| Storage errors | A full or blocked `localStorage` now shows a one-time "Changes not saved" message instead of failing silently. |
| Third-party scripts | Subresource Integrity hashes on three.js and OrbitControls; `npm run sri` re-checks them against the CDNs. |
| Tests | `tests/harness.mjs` loads the real `src/js` code into a Node VM with a stub DOM, so the logic is tested without a browser or dependencies. 19 tests cover escaping, validation, tampered storage (including payloads that must not load), permissions and migration, priority, SLA, hunt parsing and filtering, coverage filtering, CSV formula guarding, every report, automation matching and two-person approval, and data consistency. `npm run check` now runs build + tests. |
| Documentation | New `docs/security.md`: what the prototype is not, what it does, and the design for a real deployment (OIDC sign-in with MFA at the identity provider, server sessions, RBAC on every API call, server-enforced two-person approval, append-only hash-chained audit, secrets in a vault, CSP and security headers, data retention), plus a checklist before connecting real data. README security notes point to it. |

**Exit check (interaction pass):** an automated pass in the browser clicked 248 buttons and changed every filter dropdown across 13 views with no errors; destructive controls (reset, delete, sign off, close, approve) were left out of the automated pass and were checked by hand in earlier phases. Planting the review's exploit payloads in every stored key and reloading left the app working with no markup injected. Not covered: a CSP (needs response headers from a real host), and the 3D view's frame rate (the browser pane pauses animation when hidden).

## Analyst terminal log

Scope: a simulated SOC analyst terminal (brief item 12). No operating-system commands, no new integrations.

| Area | What it does |
| --- | --- |
| Page and panel | "Analyst terminal" under Investigate, and the same terminal as a panel docked under any page (topbar button or Ctrl+`; taller toggle; open as full page). Clicking a link on the full page opens the target page with the panel docked so the session stays at hand. |
| Sessions | Up to six sessions in tabs, each with its own output. Command history (↑ ↓) is shared and kept in this browser, capped at 100 and validated on load. |
| Commands | Investigate: `incidents`, `incident`, `open`, `alerts`, `host`, `user`, `lookup`, `logs`. Team: `analysts`, `analyst`, `agents`. Respond: `playbooks`, `actions`, `run`, `assign`, `note`. Terminal: `help`, `clear`, `history`, `whoami`, `date`. Aliases such as `grep`, `whois`, `nslookup`, `ls`. Results come from the same sample data as the pages, and changes made in the terminal show up on the pages. |
| Guidance | Live syntax hint, Tab completion of commands, incident IDs, hosts, users, analysts, playbooks and sample indicators, "did you mean" for typos, and `help <command>` with examples. |
| Safety | Allow-listed commands only; OS words (`rm`, `sudo`, `curl` …) and response words (`isolate`, `block` …) get an explanation instead. Every command checks its permission (new `terminal.use`; L1–L3, manager and admin by default, not the read-only viewer). Changes need `--yes`; `run` uses the two-person automation approval. Output rendered with `textContent`. |
| Audit | Every command and every denied attempt is written to the audit log as a "Terminal command", with secrets masked. The audit log now has All / Access changes / Terminal commands filters and keeps 200 entries. |
| Data | Three sample file-hash indicators added to the intelligence feed so hash lookups have data. |
| Tests | 9 new tests (28 in total): parsing, refusal of OS commands, every read command against the data, viewer and L1 permission denial, `--yes` confirmation, the approval flow for `run`, audit entries and secret masking, help coverage. |

Checked in the browser: commands, Tab completion, history, two sessions, links into pages with the panel docking, `open`, Ctrl+` toggle, role preview as viewer (terminal hidden, page refused) and as L1 (`assign` denied, reads allowed), audit filter, phone width (no page overflow; wide tables scroll inside the terminal).

## Analytics log

Scope: a dedicated Analytics section for SOC managers. The data assessment and model are in [analytics.md](analytics.md).

| Area | What changed |
| --- | --- |
| Data model | Shift calendar (three 8-hour shifts on the grid set in Preferences; B is always the shift running now), crews for the two other shifts, teams derived from tier. The 14-day history is now **incident-level** (`HIST_INC`: owner, shift, acknowledge / contain / resolve times, complexity, escalation, carry-over), and the Overview's hourly totals are derived from it, so both pages agree. Live incidents record containment and escalation times when people act. A handover record for every past shift change, with carry-over computed from the records. |
| Consistency fixes | Every place that showed the shift (header, team, floor, wall, handover, terminal) now uses the same calendar instead of fixed Preferences times, which disagreed with the clock. Preferences now sets the shift change time; shifts last 8 hours. The sample handovers are signed by the crew leads of the shifts they came from. |
| Analytics page | Under Report. Tabs: Operations, Team performance, Workload, Shifts. One filter bar; previous-period comparisons where the history allows; bars, matrices and heat cells drill down to the incident list (live ones open, history ones are marked). CSV export or copy, recorded in the audit log. |
| Fairness | No rankings. Closed counts sit next to severity mix, complexity, time taken and escalations. Imbalance is flagged on open load points (severity × complexity), not on closures. Escalation and volume changes are shown without good/bad colours. |
| Access | `analytics.view` (admin, manager, L3, L2, viewer) and `analytics.people` (admin, manager). Without `analytics.people`, analysts see only their own record, workload is grouped by team, and handover signers are hidden. |
| Tests | 10 new tests (38 in total): history well-formed and closed before the live sample, Overview totals derived from the records, Overview and Analytics agree on 7-day volume, shift calendar, filters, per-analyst totals add up, load points, handover carry-over, permissions, every tab and range builds an export. |

Checked in the browser: every tab and range renders with no errors, analyst detail and drill-down, role preview as L2 (own record only, team-level workload) and L1 (no access), Overview comparisons still sensible, phone width with no page overflow.

## Review 2 log

Second-stage review before any new features. Full gap analysis with what
happened, why it mattered, the change, priority and test for each issue:
[review-2.md](review-2.md). Architecture assessment: [architecture.md](architecture.md).

| Area | What changed |
| --- | --- |
| Persistence | Operational state (incidents with notes, evidence, actions, escalations and activity; alerts; automation runs; agents; seating; ID counters) saved as one versioned snapshot and restored on load, validated record by record. Schema version and migration list for all saved data. Damaged saves are set aside, not deleted. "Not saving" indicator when storage is full or blocked. Saves on every change (debounced) and when the tab closes. Preferences → Data & storage with reset options. Links to incidents that no longer exist give a message instead of an empty panel. |
| Protecting work | The simulation no longer advances, reassigns or flags incidents that the viewer has worked on or has open. |
| Notification centre | Needs-attention items derived from the data with stable keys (no repeats, clear themselves), de-duplicated updates, read state kept, links to the right page, permission-aware. |
| Terminal | Incident context (from the workspace's new Terminal button, or `context`), incident IDs in results are links, Find in output, save output as text, `snippets` (saved command sequences, still permission-checked and audited), unknown options reported with the valid list, failures logged. |
| Analytics | Activity timeline per analyst (also a short version in the profile panel), capacity outlook for the next two shifts, where incidents wait (stage medians, approval and ownership waits), open workload trend. |
| Physical SOC | Render on demand, static shadow map, no 3D work while hidden, GPU memory freed on seating changes, pan kept inside the room, arrow-key panning, focus kept in the 2D plan and panel, automatic 2D when WebGL fails or is lost, one definition of "critical" on floor and wall, wall restores your 2D/3D choice and updates in 2D, larger wall text. |
| Tests | 52 tests (was 38): persistence (round trip, IDs, interrupted runs, damaged save, field validation, migration, newer version, full storage, simulation leaves your work alone, reset), the end-to-end scenario, notification centre, terminal options/context/snippets, forecast and bottlenecks. |

Bugs found and fixed during the review are listed in review-2.md section 9.
Still to do: review-2.md section 10.

## Relationship map log

Plan, data model and test approach: [relationship-map.md](relationship-map.md).

| Area | What changed |
| --- | --- |
| Relationship map (new) | `34-relations.js` builds entities and relationships only from records: incident chains, affected hosts and users, IOCs, alert agents and sources, the asset inventory, logs and intel sightings. Each relationship has a type, a status (confirmed, inferred, suspected), a reason and timed evidence with links. Incident-to-incident links: suggested only for a shared malicious/compromised, non-private indicator within 72 hours, labelled suspected with the exact reason; analysts confirm with a reason or dismiss; both are recorded on both incidents and saved. `34b-relmap-view.js`: incident and global views, shapes plus letters per entity type, line styles per status, details and evidence panel, expand, drag, zoom, pan, pinch, search (including entities not yet on the map), filters, path between two entities, list view, legend, reset. Global view hides hosts at first (most servers appear in several incidents) and says so. |
| Investigation timeline | Replaces the activity list in the workspace (nothing removed): first suspicious activity, alerts, creation, assignment, notes and findings, evidence, escalation, response actions and automation runs, containment, resolution; filter by type; links to the alert, the evidence record, the run or the indicator on the map. |
| Evidence | Type, description, collected-at time (validated: not in the future, not more than 30 days before the incident), where the original is kept, related entity, optional MD5/SHA-1/SHA-256 (format checked), analyst and recorded time. Saved and validated on reload. Clearly labelled as metadata only. |
| Notification centre | Kept from review 2, adjusted to this brief: critical incidents plus new P2 incidents only while under an hour old and not yet picked up; unassigned by priority (P1/P2) rather than severity. |
| Quality | Incident IDs instead of repeated titles in map panels; collapsible map filters on phones; response actions wrap on phones; links from other pages open the map with filters reset; a source check test stops the `$(…).forEach` mistake that broke two handlers during this work. |
| Tests | 11 new (63 in total): reasons/status/evidence on every relationship, incident relationships match the records, shared indicators alone do not link, suggestion rules (verdict, time, private IPs), review needs a reason, dismiss hides, confirm persists, viewers cannot review, incident view scope, global view only shared entities, expand/filter/path, timeline coverage and order, evidence validation and reload, notification categories, source check. |

Measured in the browser: incident view renders in about 20 ms, the global view (about 80 entities) in about 190 ms including layout.
Still to do: shared geometry in the 3D floor and the other open items in [review-2.md](review-2.md#10-not-done-in-this-round); relationship map layout is a simple force simulation, so very large global views (hundreds of incidents) would need clustering.

## Relationship map redesign log

Rationale and as-built notes: [relationship-map.md, section 7](relationship-map.md#7-redesign-version-2-of-the-view).

| Area | What changed |
| --- | --- |
| Presentation | Full-bleed, always-dark canvas (radial navy gradient, subtle grid); compact glass toolbar; collapsible details panel; compact legend; zoom controls; count and "to review" pills. Incidents are glowing hexagons with severity colour, a dotted orbit ring and a slow pulse when open and critical/high; other entities have distinct shapes, colours and line icons. |
| Layout | Cluster layout per incident (alerts inner ring, other entities outer ring grouped by type), shared entities between clusters, tinted cluster boundaries with titles, collision-free placement, priority-based label placement with no overlaps. |
| Connections | Curved, directional (arrowheads) where the relationship has a direction; confirmed solid blue-grey, inferred dashed teal, suspected dotted amber with a slow flow; labels on hover, selection and focus. |
| Interaction | Hover highlight of direct connections; selection dims the rest and shows direct and indirect connections; focus mode with fly-to; isolate; collapse and expand clusters; search including entities not yet on the map; filters popover (time, entity types, status, relationship type, severity); reset layout; table view; drag, wheel and pinch zoom; Esc clears. |
| Model | Incident suggestions chained in time order instead of pairwise (79 → 26 in a heavily simulated browser), see the as-built notes. Relationship rules, reasons, evidence, review, permissions and entry points are otherwise unchanged. |
| Tests | 65 in total: chained suggestions, and the layout engine (every entity placed, no overlaps, owners assigned, label collision avoidance). |

## Owner comments (artifact review)

| Comment | Change |
| --- | --- |
| Back button shows the page name | Arrow and "Back"; the destination stays in the tooltip and accessible name |
| Sidebar button in the top bar does not fit | Hidden on wide screens (the rail-edge toggle and `[` remain); on narrow screens it is a menu icon labelled "Open menu" that opens the slide-out navigation |
| Top bar has too many things | Keeps title, search, shift, notifications and profile (plus Back when there is history). Theme is in the profile menu; the terminal stays in the navigation and on Ctrl+`; the "Sample data" chip is gone, and the side rail's "Simulated data" note now shows or hides the explanation banner, so the data is still labelled on every page |
| Dropdown filter field and scrollbar do not fit | Filter row sits flush in the menu with a search icon and divider; thin theme-coloured scrollbar in light and dark |
| Terminal should follow the display mode | Light palette when the app is light (system or manual); dark otherwise |
