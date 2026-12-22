# Test report

Date of last full run: 2026-12-22, macOS, Node 23.11, Google Chrome (installed, driven by Playwright).

Command: `npm run test:all` (typecheck → lint → unit → build → e2e). Everything below is from that run unless marked otherwise.

## Summary

| Check | Result |
|---|---|
| `tsc --noEmit` | no errors |
| `eslint src server tests scripts` | no errors, no warnings |
| Unit and integration (Vitest) | 11 files, **430 passed**, 1 expected failure (a documented known issue, below) |
| Production build | `dist/Planner.html` 743 kB (297 kB gzipped), `build/server.mjs` 39 kB |
| End-to-end (Playwright, real Chrome) | 11 files, **104 passed**, 0 failed, 0 skipped |

One earlier full e2e run had 2 failures, both the same cause: two test files still expected the old snapshot label text after it was changed to "Before a restore". The assertions were updated and the next full run was clean. One keyboard test failed once during development (it pressed Escape within ~20 ms of a menu opening, before the menu listened for it); the test now retries Escape. It has passed in every run since, but the suite has had two clean full runs, not dozens.

## What the unit tests cover

| File | Tests | Area |
|---|---|---|
| parser.test.ts | 35 | Natural-language input: dates, times, durations, repeats, all-day, ambiguity, things that must not be read as dates ("Call May", "Read 20 pages") |
| dates.test.ts | 36 | Calendar arithmetic, leap years, month/year rollover, time zones, DST days |
| recurrence.test.ts | 39 | Daily/weekly/monthly/yearly expansion, intervals, until, exceptions, 31st and Feb 29 |
| stats.test.ts | 70 | Day score, habit streaks, sleep average, wheel, heatmap, goal progress, effective-dated targets |
| actions.test.ts | 86 | Every mutation, edit scopes (this / following / series), undo, duplicate-submit guard |
| store.test.ts | 41 | Revisions, stale-write merge, failed-save state, multi-tab channel |
| idb.test.ts | 22 | IndexedDB repository (fake-indexeddb): persistence, transactions, snapshots |
| backup.test.ts | 46 | Backup creation, validation, rejection of damaged/foreign/newer files, round trip |
| themes.test.ts | 21 | Presets, overrides, contrast |
| server.test.ts | 24 | SQLite server: migrations, commits, stale rejection, snapshots, origin/host checks |
| fixture.test.ts | 11 | Reference fixture produces the reference numbers |

Reference numbers asserted from records, not hard-coded in the UI: 3 of 6 plan items, Top 3 1/3, habits 1/4, score 54%, sleep average 7.8 h, next up "Pick up the dry cleaning" 4:30pm, 17 days to 2027, life wheel average 6.6 with Fun lowest, 37 logged days, counters 16 and 42 days.

## What the browser tests cover

| File | Tests | Covers |
|---|---|---|
| workflow.spec.ts | 10 | Type a task → appears on Today and Week → add to Top 3 → complete → reflected everywhere and in the score → reopen → reschedule → reload → still there. Multi-line capture, ambiguity prompt keeps the text, double-submit, repeat edit scopes, delete one occurrence, undo |
| today.spec.ts | 15 | Every Today card against the fixture numbers and by interaction; day navigation |
| week.spec.ts | 11 | Navigation across the year boundary, typed entry, click to create/edit, mouse drag move and resize with 15-minute snap, keyboard move, all-day items, sync with Today |
| year-notes.spec.ts | 12 | Word, ratings, wheel, heatmap, goals and steps, Plan with Claude copy with no network request; notes create/autosave/rename/pin/search/trash/restore/checklists; journal history |
| settings.spec.ts | 16 | First-run setup on an empty database (suggested name "Mukesh", skippable), profile settings taking effect, targets, theme presets and editor (preview, cancel, apply, reset, persistence), backup download, restore with preview, damaged file rejected, reset needs typed confirmation |
| responsive.spec.ts | 13 | No horizontal overflow, header visible and no console errors on all five tabs at 1920×1080, 1728×1117, 1512×982, 1440×900, 1366×768, 1280×800, 1140×750, 1024×768, 768×1024, 390×844; keyboard navigation and focus trapping; every request stays on the local origin |
| portable.spec.ts | 5 | `dist/Planner.html` opened from `file://` in a real Chrome profile: first run, zero network requests, bundled fonts loaded, data survives closing and reopening the browser, works offline, export, restore of the fixture (54%, 3 of 6), eight kinds of bad file rejected with nothing changed |
| transfer.spec.ts | 3 | Browser → SQLite and SQLite → browser through the same backup file, record sets compared exactly; export → restore into a fresh database → identical, also after a server restart |
| restart.spec.ts | 6 | Data survives a clean stop and a hard kill; a write while the server is down shows "not saved" and never "saved", then recovers; daily and pre-restore snapshots, retention (14 daily, 10 other); loopback-only listener and 17 kinds of rejected request; two tabs stay in sync, stale writes merge or are refused; the launcher detects an already-running planner |
| screenshots.spec.ts, screenshots-states.spec.ts | 13 | Produce `qa/*.png` |

All browser tests run against a throwaway data folder on port 4190 (or temporary ports for the restart tests). The real data folder and port 4178 are never used by tests.

### Offline and privacy

- The portable-file test records every request: only `file:`, `data:` and `blob:` URLs. The server-mode tour test sees only `127.0.0.1`.
- The bundle contains five distinct `http(s)://` strings, all inert identifiers: XML/SVG/MathML namespaces and React's error-message URL prefix. Nothing fetches them.

## Bugs found by testing and fixed

| Where | Problem | Fix |
|---|---|---|
| today.css / week.css | Habit rows invisible: a `.wk` class in both stylesheets | Renamed; class prefixes documented |
| TaskEditor | "Only this one" never offered when editing a repeating item (rule comparison treated `until: null` and missing `until` as different) | Canonical rule comparison |
| today.css | Previous-day arrow partly covered by the big date, so the fifth click opened the calendar | Stacking order; regression test walks back seven days |
| actions | "This and following" with a new weekday left the weekly pattern on the old day | Pattern follows the moved day |
| actions | Over-long title threw on edit | Clipped to 300 characters like other paths |
| validate | Records with fields or ids named like `__proto__` / `constructor` passed validation and could vanish on restore | Own-property checks; such ids rejected |
| server snapshots | A burst of snapshots could reuse a freed timestamp and delete the snapshot just written | New snapshot is always newer than the newest |
| store | Undo toasts survived a restore/reset and could apply stale changes | Toasts cleared on replace |
| store | Restore from a stale window showed "stale revision" | Plain-language message |
| overlays | Keyboard-opened menus did not focus their first item | Focus once visible |
| app.css | Hidden tooltips widened the page at 390px | Tooltips not laid out until shown |
| themes | White text on Amber, Emerald and Teal buttons was about 2:1 | Text colour chosen to keep at least 3:1 |
| StorageCards | Safety snapshots labelled with raw text | Labels added |
| idbRepository | "No IndexedDB" message unreachable | Uses `globalThis.indexedDB` |

## Visual verification

Screenshots are generated from the reference fixture with the clock fixed at Tue Dec 15 2026, 1:27pm New York, and stored in `qa/` (31 files): Today, Week, Year, Notes and Me at 1140×750, 1440×900, 768×1024 and 390×844 (Notes and Me at 1440, 768 and 390), plus theme editor, task creation, task editing, habit creation, goal creation, backup/restore, Plan with Claude, and two alternative themes.

Three refinement passes were made by comparing these against the original design references (not kept in this repository):

1. **Pass 1** — Habits card had no rows (class collision); Water and Sleep figures were the wrong size; Today card and Today's plan were too tall for their rows (sixth plan row clipped); "One Line a Day" label truncated; heatmap stretched to full height on the Year screen; week hours too tall to show a working day.
2. **Pass 2** — Compared with the three mockups: progress ring enlarged; life wheel enlarged; habit rows tightened so four fit; tooltips; button text contrast on light accents.
3. **Pass 3** — Water drops laid out as two rows of four; verified alternative themes, dialogs and the phone layouts.

### Remaining visual differences

This is a close reimplementation, not a pixel-identical copy; no pixel-diff was run.

- Fonts are open substitutes (Bebas Neue, Inter, IBM Plex Mono), so letter widths and the display numerals differ slightly from the reference.
- Completed items on Week are dimmed and struck through; the mockup shows them like open items.
- The Week day header is a slightly darker blurred band because events scroll beneath it; the reference is transparent.
- The backdrop glow is somewhat less saturated than the mockups, and cards are a touch more opaque.
- The reference Move card shows only "Undo" under the buttons; this one has "Custom" and "Undo".
- Year goals show three columns with all steps listed; the mockup crops to two steps per goal.
- The reference screenshot's heatmap reads "17 logged" while BUILD.md and the fixture say 37; the app follows the fixture.
- Icons are from lucide; a few differ in shape from the reference glyphs (Move, Habits, year tab).

## Known limitations

- **Monthly on the 29th–31st, split mid-series**: choosing "this and following" on an occurrence that fell on a shorter month's last day continues on that day (the 28th), not the 31st. Fixing it needs a new field in the repeat rule. Recorded as the one expected-failure unit test.
- **Converting a completed one-off into a repeating item (or back)** hides its completion mark.
- **"Whole series" with a new date** changes time and details but does not shift the series start when edited from a later occurrence.
- **Restore from a stale window** (the planner changed in another tab) is refused with a message asking to reload; it does not retry on its own.
- **Same line submitted twice within about a second and a half** is treated as an accidental double submit and added once.
- **Voice input** appears only where the browser offers on-device speech recognition; elsewhere the button is hidden. Not covered by automated tests.
- **Touch**: calendar blocks open on tap but do not drag on touch screens (so the grid can scroll). Not tested on a physical phone or tablet; phone and tablet sizes were tested in desktop Chrome.
- **Browsers**: tested in Chrome only. Safari and Firefox were not run.
- **Not exercised by automated tests**: a non-Monday week start on the Week grid, cancelling a calendar drag with Escape, auto-scroll while dragging near the grid edge, and real wall-clock midnight rollover (date logic is unit-tested with fixed clocks).
- **Dev server**: `npm run dev` needs `PLANNER_DEV_PORTS=5178` on the server, or `?store=browser`, as described in the README.
