# Relationship map, investigation timeline and evidence: plan and model

## 1. What already exists and is reused

| Need | Already in Watchfloor | Reused as |
| --- | --- | --- |
| Incidents, their alerts, hosts, users, indicators | Incident records: \`chain\` (correlated alerts with a "linked because" reason), \`host\`, \`systems\`, \`users\`, \`iocs\` (type, value, verdict, note, first seen) | The confirmed edges of the graph |
| Alert details | Alert stream: rule, level, agent, source IP, time | Alert nodes and their host/IP edges |
| Threat intelligence | Sample feed plus incident IOCs, verdict, confidence, sightings (\`buildIndicators\`, \`intelSightings\`) | Indicator node details; sightings as inferred edges |
| Host and user reference data | \`HOST_USER\` (primary user per device), \`PEOPLE\`, \`AGENTS\`, asset labels and tiers | Inferred "primary user" edges, node details |
| Host network and DNS activity | Hunting event store (\`EVENTS\`) | "Observed in logs" edges when a node is expanded |
| Incident activity | Per-incident \`timeline\` (who, what, when), \`notes\`, \`evidence\`, \`actions\`, automation \`RUNS\` | The investigation timeline |
| Notifications | Notification centre from review 2 (needs-attention items, updates, read state, grouping, links) | Kept; adjusted to the brief's categories (section 6) rather than rebuilt |
| Permissions, audit, persistence | \`can()\`, incident activity log, audit log, validated snapshot | New actions use them; new fields added to the snapshot validator |
| Charts and styling | Cards, chips, drawers, SVG conventions, chart tokens | The map uses the same design language |

## 2. What is new

- **Relationship model** (\`34-relations.js\`): builds nodes and edges from the
  data above. Every edge carries a reason, a status and evidence.
- **Relationship map view** (\`34b-relmap-view.js\`, page "Relationship map"
  under Investigate): SVG graph with a small built-in force layout (no library),
  incident view and global view, filters, search, path finding, details panel.
- **Analyst review of suggested links**: confirm or dismiss a suspected link
  between two incidents, with a reason. Stored on the incident and in its
  activity log.
- **Investigation timeline** in the workspace, replacing the "Activity and notes"
  list (same entries plus alerts, evidence, automation and containment).
- **Richer evidence records**: description, type, collected-at time, source or
  location, linked entity, optional hash, analyst.

## 3. Files affected

New: \`34-relations.js\`, \`34b-relmap-view.js\`, \`styles/13-relmap.css\`,
\`tests/relations.test.mjs\`. Changed: \`12b-case.js\` (timeline, evidence,
map button), \`05c-world-store.js\` (validation of the new incident fields),
\`09-router.js\` and \`index.html\` (route and nav), \`20b-intel.js\` (show on
map), \`32-terminal.js\` (\`map\` command), \`13-alerts.js\` (search by alert
number for timeline links), \`25-profile-notifications.js\` (categories).

## 4. Graph model

**Node**: \`{id: "<type>:<key>", type, label, sev?, t?, ref}\` with types
incident, alert, user, host, ip, domain (domains and URL paths), hash (file
hashes, file names and paths), other (registry keys, processes …).

**Edge**: \`{id, a, b, rel, status, reason, evidence:[{t, text, inc?, alert?}], t}\`

| Relationship | Between | Status | Reason shown | Evidence |
| --- | --- | --- | --- | --- |
| \`contains\` | incident → alert | Confirmed | The correlator's "linked because" text | The alert (time, rule, description) |
| \`affects\` | incident → host | Confirmed | Recorded as the affected host or a system in scope | The incident record |
| \`involves\` | incident → user | Confirmed | Recorded as an affected user | The incident record |
| \`indicator\` | incident → IP / domain / hash … | Confirmed | Recorded as an IOC, with its verdict and note | The IOC record and first-seen time |
| \`raised on\` | alert → host | Confirmed | Agent that produced the alert | The alert |
| \`source\` | alert → IP | Confirmed | Source IP in the alert | The alert |
| \`primary user\` | host → user | Inferred | Asset inventory (sample) lists the user as the device's primary user | Inventory entry |
| \`seen on\` | indicator → host | Inferred | The value appears in an alert or log event on that host | The sightings, with times |
| \`connected to\` | host → IP / domain | Inferred | Network or DNS events in the logs | The events |
| \`related (suggested)\` | incident ↔ incident | **Suspected** | Only when they share a malicious or compromised indicator **and** were opened within 72 hours of each other; both conditions are listed | The shared indicators and the two times |
| \`related (confirmed)\` | incident ↔ incident | Confirmed | An analyst confirmed it and wrote why | The analyst, time and reason |

Rules that keep it honest:

- Nothing is drawn without a record behind it. Sharing an indicator alone never
  creates an incident-to-incident link; a suggestion needs a malicious verdict
  **and** time proximity, and it stays "suspected" until an analyst confirms it.
  Dismissed suggestions are not shown again.
- Benign or internal shared values (for example a private IP) do not produce
  suggestions.
- Status is always visible: solid line = confirmed, dashed = inferred, dotted
  amber = suspected.

**Views**
- *Incident view*: the incident, its alerts (grouped as in the workspace), hosts,
  users and indicators, plus suggested or confirmed related incidents.
- *Global view*: all incidents in the time range plus only the entities shared by
  two or more of them, so common infrastructure stands out without hundreds of
  alert nodes.
- *Expand*: adds the selected node's neighbours from the full index (for example
  every incident and alert that mentions an IP, or a host's logged connections),
  capped and reported when capped.

## 5. Testing

- Unit tests (\`tests/relations.test.mjs\`): every edge has a reason, status and
  evidence; incident edges match the incident records; shared indicators alone
  do not link incidents; suggestions require malicious verdict and time; dismissed
  suggestions disappear; confirmed links persist through a reload; filters,
  expansion and shortest path; permissions (viewers cannot confirm links).
- Timeline and evidence: entries for every event type in order; evidence
  validation (hash format, time not in the future); evidence survives a reload.
- Browser: the map at desktop and phone width, drag, zoom, search, path, edge
  evidence, links into workspaces; console clean.

## 6. As built

Implemented as planned, with these choices made during testing:

- The incident view includes only that incident's alerts; alerts from other
  incidents on the same host appear when the host is expanded. (The first
  version pulled them in and made the picture misleading.)
- The global view hides hosts at first; the filter turns them on.
- Alerts are labelled by rule number on the map; the full description is in the
  tooltip and the panel.
- Opening the map from another page resets its filters, so the selected entity
  is never hidden by an earlier filter.
- Limits: expansion adds up to 25 known connections and 10 derived ones per
  entity and says when it is limited.

## 7. Redesign (version 2 of the view)

### Why the first version looked basic

| Problem | Effect |
| --- | --- |
| Generic force layout with no structure | Everything drifts into one tangle; you cannot see which entities belong to which incident |
| Every entity the same size, thin outline, flat fill | No visual hierarchy: an incident looks as important as an alert |
| Straight grey lines, labels only on some edges | Direction and meaning of a connection are invisible; parallel lines blur together |
| Labels drawn for everything | Overlapping, unreadable text at every zoom level |
| Graph boxed inside a card next to a second card | Small canvas, heavy chrome, does not feel like an investigation tool |
| Selection only outlines one node | The analyst cannot see direct versus indirect connections, nor isolate a neighbourhood |
| No motion | Nothing says "this link is unresolved" or "this incident is active" |

### What changes (view only; the model, rules, permissions and entry points stay as they are)

- **Full-bleed dark canvas** (always dark, like the terminal) with a subtle grid, a compact
  floating toolbar, a collapsible right-hand details panel, a compact legend and zoom controls.
- **Cluster layout**: every entity is assigned to the incident(s) it belongs to. Each incident is
  the centre of its own cluster with alerts on an inner ring and hosts, users and indicators on an
  outer ring grouped by type; entities shared by several incidents sit between their clusters, so
  shared infrastructure literally bridges them. Clusters get a soft tinted boundary and a title.
- **Distinct node identities**: size by importance (incidents largest), type colour, gradient fill,
  line icon, severity ring and soft glow for incidents, a slow pulse for open critical/high ones.
- **Curved, directional edges** with arrowheads, coloured and styled by status (confirmed solid,
  inferred dashed teal, suspected amber with a slow flowing dash). Edge labels appear on hover,
  selection and focus instead of everywhere.
- **Label placement**: labels are placed by priority (selection, incidents, neighbours, then the rest)
  and skipped when they would overlap; zooming in reveals more.
- **Highlighting**: hovering lights a node's direct connections; selecting dims the graph and shows
  direct (bright) and indirect (two-step, softer) connections.
- **Focus mode** (zoom to and emphasise a node's neighbourhood), **isolate** (show only a node and
  its neighbours), **collapse/expand clusters**, **smooth fly-to** on search and selection,
  **reset layout**.
- **Details panel**: identity and status, key facts, associated incidents, relationships grouped by
  type with status and time, evidence for a selected connection, and investigation actions.

### As built

- Rendering stays SVG (accessible, testable, fast enough at this scale): incident view about 20 ms,
  global view with about 80 entities and 50 clusters about 250 ms including layout.
- `34a-relmap-layout.js` holds the layout engine (ownership, cluster placement, collision relaxation,
  curved edges, label placement) with no DOM code, and is unit-tested.
- Layout responds to the map's own width (container queries): wide = side panel beside the graph,
  medium = panel over the graph, narrow = bottom sheet; the camera keeps the selection in the visible area.
- **Model change found during testing**: in the global view, a simulated campaign of many account-takeover
  incidents sharing one compromised account produced 79 pairwise suggestions. Suggestions are now
  chained in time order (each incident to the nearest earlier one sharing the indicator within 72 hours):
  the campaign stays connected with n-1 suggestions instead of n(n-1)/2, each still stating its reason.
- Motion: slow dash flow on suspected links, a slow pulse on open critical/high incidents, a rotating ring on
  the selection; all off when the system asks for reduced motion.

## 8. Version 3: the 3D investigation space

### Why

Version 2 was still a flat node-and-edge drawing: clusters had no depth, everything competed for
the same plane, and the always-dark canvas ignored the light theme.

### What it is (view only; the model, rules, permissions and entry points are unchanged)

- **Layout** (`src/domain/relmap-space.js`, no DOM, unit-tested in `tests/relmap-space.test.mjs`):
  incidents are raised anchors on a spiral with a fixed gap between clusters, placed next to
  incidents they share entities or a link with. Their entities sit on rings at heights that mean
  something: alerts low, hosts and users in the middle, IPs, domains and files higher. Entities
  shared by several incidents float above the clusters they join. A relaxation pass keeps every
  pair of entities apart; dragged entities stay put; the same data always gives the same layout.
- **Meaning without colour alone**: each type has its own shape (faceted gem with a severity
  ring and a stem for incidents, tetrahedron for alerts, block for hosts, sphere for users,
  dodecahedron for IPs, octahedron for domains, hexagonal token for files) and an icon on its
  label. Size carries severity (incidents) or how connected an entity is (others).
- **Links**: curved; solid for confirmed, dashed teal for inferred, dotted amber for suspected;
  arrowheads only for relationships that have a direction in the data; highlighted links are drawn
  as tubes. Pulses run only along links of open critical or high incidents and along what is
  selected, and stop when the system asks for reduced motion. Nothing new is inferred for the
  picture: every line is an edge from the model, with its reason and evidence.
- **Rendering** (`src/js/34c-relmap-3d.js`): three.js r128, already loaded for the 3D floor, so no new
  dependency. One renderer is kept between clicks, so the camera never jumps; frames are drawn only
  when something changes. Soft key light with shadows on a ground plane, depth haze scaled to the
  picture, and HTML labels placed without overlaps (open incidents and highlighted entities first,
  closed history incidents only up close, at most 24 others).
- **Interaction**: rotate, pan, zoom; hover lights direct connections with a tooltip; click selects
  (entity or link) and opens the existing details panel; drag moves an entity; double-click adds
  more connections. Focus, isolate, collapse and expand clusters, paths, search and reset fly the
  camera to the result.
- **2D**: the toolbar switches to the version 2 map, kept as it was. Without WebGL or the 3D library
  the page uses 2D and says so once.
- **Themes**: light and dark each have their own canvas, entity colours, link colours, labels and
  panel. The 2D map follows the theme too now.
