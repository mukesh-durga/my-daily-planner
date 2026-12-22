# Progress (persistent project memory)

If context was compacted: re-read BUILD.md, IMPLEMENTATION_PLAN.md (architecture + conventions), this file, then continue from "Current phase". Do not restart.

## Current phase
Phase 5–9 in parallel: Today dashboard (main thread) while Week, Year, Notes, Me/Setup/Theme, Server/launcher and unit tests are built by parallel agents.

## Done
- [x] References + mockups + BUILD.md + reference-state.json inspected (crops in session scratchpad)
- [x] Toolchain: React 19, Vite 8 (+ vite-plugin-singlefile → dist/Planner.html), TS 6, Vitest 5, Playwright 1.66 (uses installed Google Chrome), ESLint 10. `.npmrc legacy-peer-deps=true` (npm 10 peer-resolver crash with vitest 5).
- [x] Domain: types, dates, recurrence, parser (35 parser tests green), stats (score/habits/sleep/wheel/heatmap/goals), themes (8 presets), validate, backup
- [x] Data: Repository contract; IndexedDB, HTTP, memory repositories; PlannerStore (row-level ops, revision check, stale merge, failed-save state); actions (all mutations); hooks (useNow minute tick + wake, view state, hash tabs)
- [x] Design system: src/styles/app.css, ui/primitives, overlays (Modal, dialogs, Menu, Popover, Toasts), fields (Calendar/DateField/TimeField/DayPicker/Stepper), charts (Ring/Bar/Segs), Sortable
- [x] Shell: Header (sliding nav pill, clock, palette), App (theme/motion, fatal + not-saved banner), shared TaskEditor (series scope dialogs)

## Status: complete (2026-12-22)
- [x] All screens, server, launcher, portable file, docs (README, DESIGN_SYSTEM, DATA_MODEL, TEST_REPORT)
- [x] Three visual passes (see TEST_REPORT.md); screenshots in qa/
- [x] `npm run test:all` green: typecheck, lint, 430 unit (+1 documented expected-fail), build, 104 e2e
- [x] Real server started on http://127.0.0.1:4178 (empty database, first-run setup)

## Open items (none blocking; details in TEST_REPORT.md "Known limitations")
- Monthly-on-31st series split with "this and following" on a short month re-anchors to that day (needs a schema field).
- Converting a completed one-off into a repeating item hides its completion.
- A restore attempted from a stale window is refused with a "reload" message and needs a reload.

## Architectural decisions
- One bundle (dist/Planner.html) for both modes. file:// ⇒ IndexedDB; http ⇒ SQLite API (no silent fallback; `?store=browser` forces IndexedDB for dev/tests).
- Storage = row-level records per collection + global revision; SQLite stores each record as JSON in `records(collection,id,json)` (BUILD.md allows a versioned JSON document; row-level gives atomic small writes and multi-tab merge).
- Custom deterministic parser instead of chrono-node (must not read "Call May"/"Read 20 pages" as dates/times; exact control of ambiguity prompts).
- node:sqlite (built into Node ≥ 22.13) instead of better-sqlite3: zero native deps. Server DB default: ~/Library/Application Support/Not Another Planner/planner.sqlite.
- Fixture is never bundled: tests build a backup JSON and restore it through the app (UI or API); clock/zone mocked by Playwright.
- Habit dots on Today show the current week (week-start aligned), matching the reference (Mon dot, larger today dot, future dots).
- Reference screenshot shows "17 logged"; BUILD.md/fixture say 37 → fixture logs 2026-11-09…12-15.

## Layout numbers (reference @1140, 1rem = 13px)
Today grid tracks (fr): 372 80 81 86 78 75 34 212, gap 12px. Rows: 205 / 177 / 206 / ~185px.
today 1/3 · clear 3/7 · top3 7/9 · plan 1/2 (rows 2–3) · water 2/4 · sleep 4/7 · move 7/9 · habits 2/6 · reading 6/9 · list 1/2 · streaks 2/5 · one line 5/8 · check-in 8/9.

## Conventions learned the hard way
- Feature CSS is global: prefix classes per feature (`.wk` in today.css collided with week.css and hid the habit rows).
- E2E: set `E2E_PORT` to run two Playwright sessions at once; tests run the BUILT file, so `npm run build` after any src change.
- Mouse-coordinate tests must wait for entrance animations (`settle()` in tests/e2e/support.ts).
