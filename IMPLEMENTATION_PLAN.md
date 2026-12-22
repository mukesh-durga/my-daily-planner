# Implementation plan

Personal, local-first planner. One UI bundle, two storage modes.

## Architecture

```
src/domain/      pure logic, no React, no I/O  (types, dates, recurrence, parser, stats, themes, validate, backup)
src/data/        repository contract + IndexedDB / HTTP / memory implementations, store, actions (all mutations), hooks, toast
src/ui/          design-system components (primitives, overlays, fields, charts, Sortable)
src/features/    shell (header), today, week, year, notes, me, setup, theme, tasks (shared editor)
src/styles/      app.css (tokens + shared components) and one css file per feature
server/          loopback HTTP API on node:sqlite (bundled to build/server.mjs)
scripts/         build-server.mjs, planner.mjs (build-if-needed → serve → open browser)
tests/unit       vitest      tests/e2e  playwright (real Chrome)      tests/fixture.ts  reference fixture
dist/Planner.html   the single-file build used by BOTH modes (file:// → IndexedDB, http://127.0.0.1:4178 → SQLite)
```

- **One source of truth**: `PlannerStore.state.db` (`Db` = map of collections, immutable). Views read it with `useDb()` and derive everything with `domain/stats.ts` + `domain/recurrence.ts`. Nothing derived is stored.
- **All writes** go through `data/actions.ts` → `store.tx()` → row-level ops → `Repository.commit(baseRevision, ops)` (atomic, revision-checked). Stale commit ⇒ reload + re-apply pending rows + retry. Failed commit ⇒ `save: 'error'` banner with Retry / Download backup; never shows "saved".
- **Recurrence**: series stored once (`Task.rrule`); occurrences generated for the requested range only; `exceptions` and `completions` keyed by original occurrence date (`taskId@YYYY-MM-DD`, or `taskId@once`).
- **Time**: civil dates + wall times; "now" projected into `settings.timeZone` with `Intl` (`useNow()`), ticking each minute and on wake/focus. DST never moves wall times.
- **Themes**: tokens → CSS variables on `:root` (`domain/themes.ts`), root font-size scales with viewport so layouts are authored in `rem` at the 1140px reference (1rem = 13px there).

## Phases

1. Reference analysis, architecture, toolchain ✔
2. Domain (dates, recurrence, parser, stats, validate, backup) ✔
3. Data layer (repositories, store, actions, hooks) ✔
4. Design system + shell + shared task editor ✔
5. Today dashboard (14 cards)
6. Week calendar
7. Year (word, ratings, wheel, heatmap, goals, Claude prompt)
8. Notes, Me, Setup, Theme editor, Backup/Restore UI
9. SQLite server, launcher, single-file build
10. Unit + e2e tests, fixture
11. Visual comparison passes (≥3) against references/mockups
12. Docs, final verification, leave server running

## Conventions for every contributor (read before writing code)

**Do not edit** `src/domain/*`, `src/data/*`, `src/ui/*`, `src/styles/app.css`, `src/App.tsx`, `src/main.tsx`, `package.json` unless your brief says you own them. If something is missing there, work around it inside your own files and mention it in your final report.

**Imports you will use**

```ts
import { useDb, useNow, useSettings, useView, setView, openEditor, openDay, useStoreState } from '../../data/hooks';
import * as actions from '../../data/actions';          // every mutation lives here — read the file
import { toast, toastError } from '../../data/toast';
import { Card, Check, IconButton, Button, Strike, Empty, Switch, Seg, InlineEdit, cx, leaveThen } from '../../ui/primitives';
import { Modal, confirmDialog, promptDialog, chooseDialog, openMenu, Popover } from '../../ui/overlays';
import { DateField, TimeField, DayPicker, Stepper, Calendar } from '../../ui/fields';
import { Ring, Bar, Segs } from '../../ui/charts';
import { Sortable } from '../../ui/Sortable';
import { ... } from 'lucide-react';                      // icons, outline style, sized by CSS
```

- `useNow()` → `{ date: 'YYYY-MM-DD', time: 'HH:MM', minutes }` in the user's zone. Never call `new Date()` for "today" in views; never hard-code a year.
- `useSettings()` → `hour12`, `weekStart` (0=Sun), `dateFormat`, `timeZone`, `name`, …
- Formatting helpers are in `domain/dates.ts` (`fmtTime`, `fmtClock`, `fmtDuration`, `fmtDayShort`, `fmtDateLong`, `fmtWeekRange`, `fmtHourLabel`, `addDays`, `weekDates`, `weekday`, `timeToMin`, `minToTime`, …).
- Occurrences: `occurrencesInRange(db, from, to)` / `occurrencesOn(db, date)` from `domain/recurrence.ts`. Open the shared editor with `openEditor({ kind: 'occurrence', occ })` or `openEditor({ kind: 'new', date, time, durationMin })`.
- Parser: `parseLine(text, ctx)` / `parseDraft` / `describeParsed` in `domain/parser.ts`; create with `actions.addParsedBatch(items)` (returns `null` on rapid duplicate submit; returns `inverse` ops for undo via `actions.undoOps`).
- Undo: destructive actions in `actions.ts` already raise an Undo toast. For custom ones use `actions.withUndo('Message', (t) => …)`.

**CSS / visual rules**

- Use the tokens and classes in `src/styles/app.css`: `.card` (+ `.warm`), `.card-head`, `.tile`, `.label`, `.meta`, `.muted`, `.display`, `.figure`, `.btn(.primary|.ghost|.danger|.sm)`, `.chip`, `.icon-btn(.accent|.plain|.sm)`, `.input(.pill|.sm)`, `.textarea`, `.select`, `.field`, `.field-row`, `.hint`, `.check`, `.row`, `.row-title`, `.row-actions`, `.bar`, `.segs`, `.seg`, `.switch`, `.banner`, `.empty`, `.scroll-y`, `.hr`.
- Colours only via variables: `var(--accent)`, `rgb(var(--accent-rgb) / .2)`, `--text`, `--muted`, `--card`, `--raised`, `--border`, `--bg`, `--chart`, `--chart-muted`, `--on-accent`, `--radius`, `--glow`. No hex colours in feature CSS (themes must restyle everything).
- Sizes in `rem` (1rem = 13px at the 1140px reference width, up to 16px on wide screens). Gaps `var(--gap)`, card padding `var(--pad)`.
- Fonts: `var(--font-display)` (Bebas Neue: dates, big numbers, headings), `var(--font-body)` (Inter), `var(--font-mono)` (IBM Plex Mono: small uppercase labels, metadata, times), `var(--font-cond)` (Oswald: small unit suffixes).
- Transitions 150–250ms with `var(--ease)`; spring (`var(--spring)`) only for small pops. Reduced motion is handled globally.
- Dense, quiet, near-black. Orange only for active elements and data. No extra page headings, sidebars or hero sections.
- Every control needs an accessible name, keyboard operation, visible focus, and must do something real. No placeholder buttons. Render user text as text (never `dangerouslySetInnerHTML`).
- Responsive: desktop first; ≤ 1023px two columns; ≤ 640px one column; no horizontal page overflow at 390px.

**Before reporting done**: `npx tsc --noEmit -p tsconfig.json` and `npx eslint <your files>` must be clean.
