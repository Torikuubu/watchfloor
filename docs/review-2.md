# Second-stage review: gap analysis

Review of Watchfloor after the Analytics and terminal work, before adding any
more features. Each issue lists what happens now, why it matters, the proposed
change, its priority and how it is tested. **P1** = fix now (data loss,
incorrect information, broken flows), **P2** = do in this round if time allows,
**P3** = recorded for later.

Status column: ✅ done in this round, ◐ partly done, ☐ not done (see section 9).

## 1. Data persistence

What persists today (browser `localStorage`, one key each, each with its own
ad-hoc validation): preferences, users/roles/audit, playbooks, handovers and the
handover draft, threat-intel status changes, saved hunts and findings, terminal
history, overview filter, sidebar and banner state.

What does **not** persist: incidents (status, owner, notes, evidence, response
actions, escalations, activity), alerts, automation runs, notifications, agent
state, seating, analytics filters. A reload regenerates the sample with new times.

| # | What happens now | Why it is a problem | Proposed change | Pri | Test | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1.1 | A page reload throws away every incident change: notes, evidence, owners, actions, escalations, closures | Investigation work is lost in normal use | Save the operational state (incidents, alerts, runs, agents, seating, counters) as one versioned snapshot; restore it on load instead of regenerating | P1 | Unit: save → reload → identical incident, notes and runs. Browser: add a note, reload, note is there | ✅ |
| 1.2 | Things that *are* saved point at things that are not: a hunting finding links to `INC-4143`, a handover lists incidents from the previous load | Dangling links; inconsistent records | Fixed by 1.1; any remaining missing ID shows "not in the current data" instead of an empty panel | P1 | Unit + browser: click a missing ID | ✅ |
| 1.3 | Clicking a link to an incident that does not exist opens the side panel with stale content | Looks broken; can show the wrong incident | `openDrawer` refuses unknown IDs with a message | P1 | Browser | ✅ |
| 1.4 | The live simulation advances and resolves random assigned incidents, including one the user is working on | The user's investigation can be closed under them | The simulation never changes incidents the viewer has touched or has open | P1 | Unit: touched incident unchanged after many ticks | ✅ |
| 1.5 | Each key has its own validation; no schema version; one-off migrations scattered in the code | Hard to change shapes safely | One schema version for all data, a migration list, the snapshot validated record by record; damaged data is set aside (not deleted) and the sample is used | P1 | Unit: v1 data migrates; corrupt snapshot falls back and is kept as `world.damaged` | ✅ |
| 1.6 | Resetting means clearing users, playbooks or preferences one at a time; no way to start the sample over | Demos and testing need a clean start | Preferences → Data & storage: what is stored and how big, "Reset sample data" (keeps settings and users), "Reset everything" | P1 | Browser + unit | ✅ |
| 1.7 | A full or blocked storage shows one toast, then nothing | People think work is saved when it is not | Persistent "Not saving" indicator in the side rail and in Data & storage | P2 | Unit with a throwing storage | ✅ |
| 1.8 | Restoring a snapshot from days ago makes every SLA look breached | Confusing after a long break | Restore always, but say how old the restored session is and offer a fresh sample | P2 | Browser | ✅ |

## 2. End-to-end consistency

Scenario tested: password spraying on a Linux server → successful login → `sudo`
→ correlated incident → assignment → investigation in workspace and terminal →
note and evidence → escalation and simulated containment with approval →
closure → Analytics, handover and terminal all reflect it → reload keeps it.

| # | What happens now | Why it is a problem | Proposed change | Pri | Test | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 2.1 | There is no automated check that the sections agree | Regressions go unnoticed | An end-to-end test drives the scenario through the real functions and checks every view's data source | P1 | `tests/scenario.test.mjs` | ✅ |
| 2.2 | Toasts and the bell repeat the same event (severity raised, help requested) | Noise | Notification centre with de-duplication (section 4) | P1 | Unit | ✅ |
| 2.3 | The terminal does not know which incident you are working on | Re-typing IDs; context switching | Incident context (section 5) | P2 | Unit | ✅ |
| 2.4 | The analyst profile and Analytics show counts but not what someone actually did | Managers cannot check the story behind a number | Activity timeline (section 3) | P2 | Unit | ✅ |

## 3. Analyst activity and analytics

| # | What happens now | Why it is a problem | Proposed change | Pri | Test | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 3.1 | No chronological record per analyst | See 2.4 | Timeline built from incident activity, notes, escalations, response actions, closures, automation requests and approvals, hunting findings, handovers and terminal use; filter by type | P2 | Unit: a new note appears | ✅ |
| 3.2 | No view of whether the next shift can cope | Staffing decisions are guesswork | Capacity forecast for the next two shifts from the last 7 days of the same shift, plus current carry-over; worded as an average, not a prediction | P2 | Unit: figures equal the averages | ✅ |
| 3.3 | Unassigned critical incidents are only on the Workload tab | Easy to miss | Also in the notification centre | P1 | Unit | ✅ |
| 3.4 | No view of where incidents wait | Cannot see bottlenecks | Median time in each stage (waiting for an owner, until containment, until resolution, waiting for automation approval) by severity | P2 | Unit | ✅ |
| 3.5 | Workload is a snapshot only | Trends invisible | Open load per team at the end of each day for 7 days | P3 | Browser | ✅ |

## 4. Notification centre

Today: `notify()` appends to an in-memory list of 30 events and shows a toast;
opening the bell marks everything read; nothing is kept across reloads; the
same event can fire repeatedly.

| # | Proposed change | Pri | Test | Status |
| --- | --- | --- | --- | --- |
| 4.1 | "Needs attention" items computed from the data: critical incidents, unassigned critical/high, overdue, pending approvals, help requests, handover reminder. Each has a stable key, so it appears once and disappears when resolved | P1 | Unit: keys, de-duplication, clears | ✅ |
| 4.2 | Event history de-duplicated (same title and incident within 10 minutes) | P1 | Unit | ✅ |
| 4.3 | Read / unread per item, "Mark all read", saved across reloads; every item links to the right page | P1 | Unit + browser | ✅ |
| 4.4 | Items respect permissions (approvals only for approvers, handover reminder only for people who can write it) | P1 | Unit | ✅ |

## 5. Analyst terminal

| # | What happens now | Proposed change | Pri | Status |
| --- | --- | --- | --- | --- |
| 5.1 | No incident context | "Terminal" button in the investigation workspace opens the panel with that incident as context; commands that take an ID use it when you leave it out; `context` command | P2 | ✅ |
| 5.2 | Incident IDs in results are plain text | IDs in tables and details are links | P2 | ✅ |
| 5.3 | No way to search output | Find box (Ctrl+F in the terminal) highlights matches and dims the rest | P2 | ✅ |
| 5.4 | No export | Save or copy a session as text | P2 | ✅ |
| 5.5 | No saved sequences | `snippets`: save, run, delete named command sequences; each command still goes through the permission check and audit | P2 | ✅ |
| 5.6 | Unknown options are silently ignored (`incidents --severity high` does nothing) | Each command declares its options; unknown ones are reported with the valid list; missing arguments show usage | P1 | ✅ |

## 6. Physical SOC

Findings from a separate read-only code review of `16-floor.js`, `17-floor-3d.js`,
`23-wall.js` and `07b-floor-model.js`. Already fine: pixel-ratio cap, pause when the
tab is hidden, stop when leaving the floor, renderer reuse, WebGL try/catch,
consistent workload counts between 3D, 2D and the side panel.

| # | What happens now | Why it is a problem | Change | Pri | Status |
| --- | --- | --- | --- | --- | --- |
| 6.1 | The scene is drawn 60 times a second even when nothing moves (~1,500 draw calls plus the shadow pass) | Battery and fan on ordinary laptops | Render on demand: when the camera moves, data changes or the view resizes; pulsing desks and rack lights at about 12 frames a second | P1 | ✅ |
| 6.2 | The 2048² soft shadow map is redrawn every frame although the scene is static | Wasted GPU time | Shadow map updates only when the scene changes | P2 | ✅ |
| 6.3 | Every simulation tick redraws the 3D wall canvas and labels while you are on other pages or in 2D | Wasted work | Marked stale and redrawn when the 3D view starts | P2 | ✅ |
| 6.4 | Changing seating rebuilds desks without freeing their GPU memory | Memory grows | Geometries, materials and canvas textures disposed | P2 | ✅ |
| 6.5 | Each desk part creates its own geometry; ~50 meshes per desk | Draw calls | Share geometries, instance chairs and monitors | P2 | ☐ |
| 6.6 | Panning is unlimited (target can go under the floor or into the fog) | Easy to get lost | Target kept inside the room | P2 | ✅ |
| 6.7 | No keyboard camera control in 3D | Accessibility | Arrow keys pan when the canvas has focus | P2 | ✅ |
| 6.8 | 2D plan and side panel lose keyboard focus on every refresh | Keyboard users get thrown out | Focus restored on the 2D desk; panel not re-rendered while in use | P1 | ✅ |
| 6.9 | Empty desks unreachable by keyboard in 3D | Accessibility | Use the 2D plan (keyboard accessible) | P2 | ☐ |
| 6.10 | WebGL unavailable or lost: the failure message repeats / blank canvas | Broken view | Switch to the 2D plan automatically, with a message | P2 | ✅ |
| 6.11 | No pinch zoom in 2D on touch screens | Tablets | Two-pointer zoom | P2 | ☐ |
| 6.12 | "Critical" on the wall sidebar, "P1" in the 3D wall screen and zone panel, "Critical & high" on the Overview | Same screen, different numbers | Floor and wall all count open critical incidents; the Overview keeps its labelled "Critical & high" | P2 | ✅ |
| 6.13 | Opening the wall display switches your floor to 3D for good | Overrides a choice | Previous 2D/3D choice restored on exit | P2 | ✅ |
| 6.14 | A 2D wall display stops updating when opened from another page | Stale wall | Refreshed every tick while open | P2 | ✅ |
| 6.15 | Small text and a 25%-opacity exit button on the wall; not marked modal | Readability, accessibility | Larger text on big screens, clearer exit, `aria-modal` | P3 | ✅ |
| 6.16 | Hover can stick after releasing the mouse outside the canvas; hover rebuilds the tooltip on every move | Minor | Clear on pointer leave; throttle | P3 | ☐ |

Not measured: real frame rates. The browser pane used for testing pauses
animation while hidden, so the render-on-demand change was checked
functionally (the camera and zoom still redraw) rather than with a frame counter.

## 7. Quality assurance

| # | Area | Approach | Status |
| --- | --- | --- | --- |
| 7.1 | Navigation, buttons, filters, forms | Automated click pass in the browser over every view, plus form and filter checks | ✅ |
| 7.2 | Terminal, permissions, analytics, exports, lifecycle, handover, approvals | Unit and scenario tests | ✅ |
| 7.3 | Storage and reload | Unit tests plus a real reload in the browser | ✅ |
| 7.4 | Mobile | 375 px pass on every view | ✅ |
| 7.5 | Console errors and performance | Checked during each pass | ✅ |

## 8. Architecture

See [architecture.md](architecture.md): current structure, what works, what
does not, and a step-by-step path to ES modules and a single state store that
does not require a rewrite.

## 9. Bugs found while doing this review

| Bug | How it was found | Fixed |
| --- | --- | --- |
| The snapshot validator used a constant from a later file, so every response action was silently dropped on reload | Persistence test | ✅ Own constant; programming errors are no longer swallowed |
| The Preferences page crashed (new Data & storage pane used a helper local to another function) | Browser click pass | ✅ |
| The terminal ran the text in the Find box instead of the command line | Browser pass of the new Find box | ✅ Command input selected by id |
| "Resolved and closed" entries filed as investigation in the activity timeline | Browser check | ✅ |
| The new bottleneck table ran off the screen on phones | 375 px pass | ✅ |

## 10. Not done in this round

- 6.5, 6.9, 6.11, 6.16 above.
- The ES-module and single-store steps in [architecture.md](architecture.md): planned, not started (they need a decision about a bundler).
- Real frame-rate measurement on a laptop.
- Notifications are per browser; there is no shared or server-side notification state.
