# Architecture: current state and path forward

## How it works today

- **One page, one dev dependency.** `scripts/build.mjs` bundles the ES modules in
  `src/domain` with esbuild, then concatenates `src/styles/*.css` and `src/js/*.js`
  in file-name order into `dist/index.html`. Every `src/domain` export is declared
  by name at the top of the shared scope, so the scripts use it without imports. The JavaScript
  runs inside one function (an IIFE), so every top-level name is shared by all
  files but nothing leaks into `window`.
- **Load order is the module system.** The number prefix decides order:
  `00–07` utilities, validation, data and derived values; `08–09` access model
  and router; `10–33` views and features; `99-boot.js` starts the app.
- **State** is a set of module-level variables: `incidents`, `alerts`, `RUNS`,
  `AGENTS`, `ANALYSTS`, `prefs`, `ROLES`/`USERS`/`audit`, `handovers`, and so on.
  Most changes go through named functions (`assign`, `setStatus`, `escalate`,
  `logActivity`, `requestRun`, `closeIncident`), which record activity and
  call `refresh()`.
- **Rendering**: each view builds HTML with template strings, escapes values with
  `esc()`, assigns `innerHTML` and binds its events. `refresh()` re-renders the
  current view after changes and on every simulation tick.
- **Persistence** (since review 2): one versioned snapshot for operational data
  plus per-key stores for settings, all validated when read
  (`05c-world-store.js`, `01b-validate.js`).
- **Tests** load the real source into a Node VM with a stub DOM
  (`tests/harness.mjs`) and reach private names through a direct `eval`.

## What works well

- Zero install, fast build, a single file to publish.
- The trickier logic is already separated from its screens in the newer areas:
  analytics (`33-analytics-data.js` vs `33b-analytics-view.js`), the terminal
  (interpreter in `32-terminal.js`, UI in `32b-terminal-ui.js`), validation
  and persistence. These are the parts with the most tests.
- One source of truth per concept now: one shift calendar, one incident record
  list behind the Overview and Analytics, one definition of "critical" on the
  floor and wall.

## What makes it hard to maintain

| Problem | Example from this review |
| --- | --- |
| Hidden load-order dependencies | Twice a `const` was used before its file had run (`scenariosReady` earlier; `ACTION_STATE` in the snapshot validator this round). The second one silently dropped every response action on reload until a test caught it. |
| Implicit sharing | Any file can read or change any variable; there is no list of what a file needs. A view-local helper (`set`) was assumed to exist elsewhere and broke the Preferences page. |
| Changes made in place in several places | Notes are pushed in the drawer, evidence in the workspace, actions in three places. Each has to remember to log, mark the incident as touched and save. |
| Whole-view re-rendering | Re-rendering on every tick loses focus and scroll unless each view guards against it (2D floor, floor panel, handover). |
| Manual escaping | Every interpolation needs `esc()`; the Phase 6 review found the ones that were missed. |
| Large files | `17-floor-3d.js` (~670 lines) mixes scene building, updates, interaction and the render loop. |
| Test access through `eval` | Works, but tests depend on internal names rather than a published interface. |

## Path forward (incremental, no rewrite, no framework)

Each step leaves the app working and publishable.

1. **ES modules for the pure parts first.** *In progress.* `src/domain` now holds:
   formatting (`esc`, `fmtDur`, ...); validation primitives (`cleanText`,
   `clampInt`, `httpUrl`, ...); analytics statistics (`mean`, `median`,
   `backlogAt`, ...); shift arithmetic with the shift start and reference time
   passed in (`shiftStartAt`, `shiftKeyAt`, `shiftWindowAt`; the app keeps
   `shiftOf` and friends as thin wrappers over Preferences); the terminal parser
   and secret redaction; the relationship vocabulary and graph operations
   (`relFilter`, `relPath`); and the relationship-map layout engine.
   `tests/domain.test.mjs` imports them directly and checks they stay free of
   browser and app globals. Still in `src/js` because they read app state: the
   sample-data generators, the analytics record builders, the terminal command
   registry and the code that builds the relationship graph from incidents.
   Those move with step 2 (one state store), when state is passed in rather
   than read from globals. Turn `01-utils`, `01b-validate`,
   `05b-roster`, `06-data-history`, `33-analytics-data` and the terminal
   interpreter into modules with explicit `import`/`export`. Tests import them
   directly; `eval` is no longer needed for them. Publishing still needs one
   file, so the build would bundle modules. The owner chose esbuild as a dev
   dependency ([ADR-0001](adr/0001-full-stack-technology.md)).
2. **One state store with named mutations.** A `state.js` that owns incidents,
   alerts, runs and the rest, and is the only place that changes them:
   `assignIncident`, `addNote`, `addEvidence`, `setActionState`, `escalate`,
   `setStatus`, `closeIncident`, `requestRun`. Each logs activity, marks user
   work, saves and emits one `change` event. Views subscribe instead of every
   feature calling `refresh()`. Replace the direct `push` calls first.
3. **A persistence adapter** with `load()` and `save()`. Today it is
   `localStorage`; later it is the backend API from
   [security.md](security.md#3-design-for-a-real-deployment), with no change to
   views.
4. **An escaping template tag.** `html\`…${value}…\`` escapes every value by
   default and allows trusted fragments explicitly. Convert view by view.
5. **Smaller render updates where it matters.** Keep full re-renders for most
   views, but update rows and counters in place for the views that refresh every
   tick (incidents table, floor panel, wall), as the 2D floor already does for
   focus.
6. **Split the 3D floor** into scene construction, per-tick updates, interaction
   and the render loop; cache shared geometries and materials (see review 2,
   section 6).

## Rules until then

- A new top-level `const` that another file uses must be in a file that loads
  earlier, or be read only inside functions that run after boot.
- Validators and anything else that runs during load must not rely on later
  files; they use their own constants (see `ACTION_STATES` in
  `05c-world-store.js`).
- Data changes go through the named mutation functions where one exists, so
  activity, user-work marking and saving stay consistent.
- `npm run check` (build, syntax check and all tests) before every commit.
