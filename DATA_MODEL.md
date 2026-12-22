# Data model

Source of truth: [src/domain/types.ts](src/domain/types.ts). Validation: [src/domain/validate.ts](src/domain/validate.ts). Backup format: [src/domain/backup.ts](src/domain/backup.ts).

## Conventions

- Every record has a string `id`. Records are grouped in named **collections**.
- Calendar dates are `YYYY-MM-DD`, wall-clock times are `HH:MM` (24-hour), durations are minutes. These carry no time zone: "9am on Dec 15" stays that across daylight-saving changes and zone changes.
- Audit timestamps (`createdAt`, `updatedAt`, `doneAt`, …) are ISO-8601 UTC.
- "Today" is computed from the time zone in settings, never from the device clock's zone.
- Nothing is derived and stored: scores, streaks, averages and progress are computed from the logs when shown ([src/domain/stats.ts](src/domain/stats.ts)).

## Collections

| Collection | Record | Id | Notes |
|---|---|---|---|
| `settings` | Settings | `settings` | Single record: name, time zone, date/time format, week start, planning year (or automatic), theme preset + overrides, motion, capture draft, current book, last backup time, setup done |
| `tasks` | Task | random | `date` null → item in The List. `time` null → all-day. `rrule` set → a repeating series starting at `date` |
| `exceptions` | TaskException | `taskId@origDate` | One changed or cancelled occurrence of a series |
| `completions` | Completion | `taskId@origDate` or `taskId@once` | One per completed occurrence; `day` is the date it counts toward |
| `priorities` | Priority | random | Top 3 entries per date; either standalone or linked to a task occurrence |
| `habits` | Habit | random | `schedules` is effective-dated, so changing the days keeps earlier results intact |
| `habitLogs` | HabitLog | `habitId@date` | Presence means done that day |
| `water` | WaterLog | date | Glasses that day |
| `sleep` | SleepLog | date | Hours, keyed by the morning the sleep ended |
| `moves` | MoveEntry | random | Minutes per entry; several per day (enables Undo) |
| `checkins` | Checkin | date | Mood and energy, 1–5 |
| `books` | Book | random | |
| `reading` | ReadingLog | `bookId@date` | Pages read that day |
| `targets` | Target | `kind@from` | Effective-dated daily targets (water, sleep, move, read). The target for a date is the latest record with `from` ≤ date, so past days keep the target they had |
| `counters` | Counter | random | Streak counters ("No soda") |
| `counterResets` | CounterReset | random | History of resets |
| `journal` | JournalEntry | date | One Line a Day |
| `notes` | Note | random | `deletedAt` set → in Trash |
| `yearPlans` | YearPlan | year | Word, line, reflection |
| `ratings` | LifeRating | `year@area` | Life wheel, 1–10, eight fixed areas |
| `goals` | Goal | random | Per year |
| `goalSteps` | GoalStep | random | Progress = done steps / steps |

## Repeating items

A series is one `tasks` record with an `rrule` (`freq` daily/weekly/monthly/yearly, `interval`, weekly `byDay`, optional `until`). Occurrences are generated on demand for the visible range ([src/domain/recurrence.ts](src/domain/recurrence.ts)).

- **Only this one**: writes an `exceptions` record keyed by the original date (new date/time/duration/title, or `cancelled`).
- **This and following**: ends the series the day before (`until`) and creates a new series from that date.
- **Whole series**: edits the task record.
- Monthly on the 29th–31st skips months without that day; Feb 29 yearly skips non-leap years.

## Writes, revisions and conflicts

All changes go through [src/data/actions.ts](src/data/actions.ts) → `PlannerStore` → a `Repository`. A change is a list of row operations (`put` / `delete` on one collection + id) applied in one transaction.

The store has one global **revision** number. Each write sends the revision it was based on. If another tab wrote in between, the repository reports "stale"; the store reloads, re-applies its row operations on top, and retries. Because operations are row-level, two tabs editing different things both succeed. Other tabs are told to reload through a `BroadcastChannel`.

If a write fails, the header shows "not saved", the in-memory change is kept, and the store retries. A saved indicator is only shown after the repository confirms.

## Storage

| Mode | Implementation | Layout |
|---|---|---|
| Local server | [server/db.ts](server/db.ts), SQLite via Node's built-in `node:sqlite`, WAL mode | Table `records(collection, id, json)`, `meta(key, value)` holding the revision and last save time, and `schema_migrations(version, applied_at)` |
| Portable file | [src/data/idbRepository.ts](src/data/idbRepository.ts), IndexedDB | Object stores `records` (keyed by collection + id), `meta`, and `snapshots` (pre-restore safety copies) |
| Tests | [src/data/memoryRepository.ts](src/data/memoryRepository.ts) | In memory |

Default server location: `~/Library/Application Support/Not Another Planner/planner.sqlite`, with snapshots in `backups/` beside it.

### Migrations

`SCHEMA_VERSION` (currently 1) is written into every backup. The SQLite database records applied migrations in `schema_migrations`; on open, missing steps run in order inside a transaction ([server/db.ts](server/db.ts), `MIGRATIONS`). A database written by a **newer** app is refused rather than guessed at, and the server does not fall back to another file. Backups from an older schema are upgraded on restore (`MIGRATIONS` in [src/domain/backup.ts](src/domain/backup.ts)); to change the schema, add a step in both places and bump `SCHEMA_VERSION`.

## Backup file

```json
{
  "app": "not-another-planner",
  "kind": "backup",
  "schemaVersion": 1,
  "exportedAt": "2026-12-15T18:27:00.000Z",
  "mode": "sqlite",
  "counts": { "tasks": 12, "…": 0 },
  "data": { "settings": [ … ], "tasks": [ … ], "…": [] }
}
```

Restore checks, in order: valid JSON, right `app` and `kind`, supported `schemaVersion`, every collection is an array, every record passes validation (types, date/time formats, ranges, references such as an exception pointing at an existing task). Any failure rejects the whole file with a reason and changes nothing. A valid file is shown as a preview with counts; after confirmation a snapshot of the current data is taken and the replacement happens in one transaction.

## Server API

Loopback only. Mutations require the `X-Planner: 1` header and a same-origin (or absent) `Origin`; unexpected `Host` values are refused.

| Method and path | Purpose |
|---|---|
| `GET /api/health`, `GET /api/info` | Liveness; mode, paths, size, counts |
| `GET /api/state`, `GET /api/revision` | Everything; current revision |
| `POST /api/commit` | Apply row operations at a base revision (refused when stale) |
| `POST /api/replace` | Replace everything (restore / reset); snapshots first |
| `GET /api/snapshots`, `POST /api/snapshots`, `GET /api/snapshots/:id` | List, create, download snapshots |

Snapshot ids are matched against a fixed filename pattern; no other path can be read.
