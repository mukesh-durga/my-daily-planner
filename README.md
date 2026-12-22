# My Daily Planner

A personal daily planner that runs entirely on this Mac. No account, no cloud, no subscription, no API key, no analytics. It works offline.

Five screens: **Today** (dashboard of 14 cards), **Week** (24-hour calendar), the **planning year** (word, life wheel, year in days, goals), **Notes**, and **Me** (settings, themes, backup).

## Start it

There are two ways to use it. They look and behave the same; they differ only in where the data is kept.

| | How to open | Where data lives | Use it when |
|---|---|---|---|
| **Local server** (recommended) | Double-click **`Start Planner.command`** | A SQLite file in `~/Library/Application Support/Not Another Planner/` | Everyday use on this Mac |
| **Portable file** | Double-click **`dist/Planner.html`** | The browser's own storage (IndexedDB) for that file, in that browser | You want one file with no server, or Node is not installed |

The two stores are separate. To move data from one to the other, use **Me → Backup & restore**: download a backup in one, restore it in the other. The file format is the same.

Me → Storage always shows which mode is active, where the data is, and when it was last saved.

### Mac app

`npm run app` builds three things into `release/`:

- **`My Daily Planner.app`** — drag it to Applications and open it like any app. It starts the local server in the background if it is not already running and opens the planner in its own window (Chrome's app window when Chrome is installed, otherwise the default browser). It uses the same SQLite data as `Start Planner.command`. It needs Node.js 22.13 or newer on the Mac. The server keeps running quietly after the window is closed (loopback only); it stops at logout, or end the `node … server.mjs` process in Activity Monitor. Log: `~/Library/Logs/My Daily Planner/server.log`.
- **`My Daily Planner for Mac.zip`** — the app to give to someone else on a Mac (about 75 MB). Same app with Node.js included for Apple silicon and Intel, so nothing has to be installed, plus a note explaining the one-time macOS "Open Anyway" step (the app is not notarised by Apple). It contains none of your data. Building it downloads the official Node.js binaries once and checks them against the published checksums.
- **`My Daily Planner - share.zip`** — the copy to give to someone else: the single portable HTML file and a short note. No install, no Node, works on Mac and Windows, starts empty, and contains none of your data.

After changing the code, run `npm run app` again and replace the copy in Applications.

### Local server

`Start Planner.command` builds the app if needed, starts the server and opens `http://127.0.0.1:4178`. If the planner is already running it only opens the browser. Keep the Terminal window open while you use it; close it (or press Ctrl+C) to stop.

The first time, macOS may ask you to confirm opening the file (right-click → Open). It needs Node.js 22.13 or newer.

From a terminal the same thing is `npm run planner`.

Settings (environment variables, all optional):

- `PLANNER_PORT` — port, default `4178`
- `PLANNER_DATA_DIR` — data folder, default `~/Library/Application Support/Not Another Planner`

The server listens on `127.0.0.1` only. It is not reachable from other devices.

### Portable file

`dist/Planner.html` is a single self-contained file (fonts and icons are inside it). Copy it anywhere and double-click it. Data is tied to the browser and the file's location: if you move the file, switch browser, or clear site data, the planner there starts empty. Download a backup first.

Browsers can evict storage for local files when disk space is low. Me → Storage offers "Ask the browser to keep it", and the app reminds you to back up.

## Using it

- **Clear your head / Add to today / Week entry**: type the way you would say it. `dentist tue 4pm`, `gym every mon wed fri 7am`, `team call thu 11am for 45 min`, `mom's birthday jan 20`, `pay rent on the 1st every month`, `buy flowers`. One thought per line. Anything without a date goes to The List. If something is ambiguous you are asked; your text is never thrown away.
- **Repeating items**: editing or deleting asks whether you mean only this one, this and following, or the whole series.
- **Week**: click empty space to add, click a block to edit, drag to move, drag the bottom edge to resize (15-minute steps). With a block focused: Alt+arrows move it, Shift+Alt+↑/↓ resize, Enter edits, Delete removes.
- **Today score**: the mean of up to seven parts, each capped at 100%: scheduled items, Top 3, habits due today, water, sleep, movement, reading. Targets you switch off in Me are left out.
- **Plan with Claude** (year screen): builds a text prompt from your word, wheel and goals and copies it. Nothing is sent anywhere; you paste it yourself if you want to.
- **Voice** (microphone button in Clear your head): only shown when the browser can transcribe on this device. It never uses a network speech service. In most browsers today that means the button is absent; typing always works.
- **Themes**: eight presets in Me → Appearance or the palette button, plus Customize (colours, glass, blur, glow, corner radius) with live preview, Apply, Cancel and Reset.

## Backup and recovery

- **Download backup** (Me → Backup & restore) saves one dated JSON file, `planner-backup-YYYY-MM-DD-<mode>.json`, with everything in it.
- **Restore from file** checks the file, shows what it contains, and asks before replacing anything. A damaged or foreign file is rejected and nothing changes. A safety snapshot of the current data is taken first.
- **Automatic snapshots** (server mode): the server writes snapshot files to `~/Library/Application Support/Not Another Planner/backups/` — one per day it is used (the last 14 are kept) and one before every restore or reset (the last 10 are kept). They are listed in Me → Backup & restore with Restore and Download buttons.
- **Recovering by hand**: every snapshot is an ordinary backup file. Open the planner (either mode) and restore it with Restore from file. If the database file itself is damaged, stop the server, move `planner.sqlite` aside, start again and restore the newest snapshot.
- **Reset planner** (Me → Danger zone) erases everything only after you type `RESET`; a snapshot is taken first.

The planner never resets or replaces your data on start, and it does not ship with sample data.

## Development

```
npm install          # once
npm run dev          # Vite dev server (browser storage; see note below)
npm run build        # dist/Planner.html + build/server.mjs
npm run planner      # build if needed, start the server, open the browser
npm run serve        # start the server only (expects a build)
npm run typecheck    # tsc
npm run lint         # eslint
npm test             # unit and integration tests (Vitest)
npm run test:e2e     # browser tests (Playwright, uses installed Google Chrome)
npm run test:all     # typecheck, lint, unit, build, e2e
npm run qa:screens   # regenerate qa/*.png from the reference fixture
```

Dev note: `npm run dev` proxies `/api` to the local server. The server refuses unknown origins, so start it with `PLANNER_DEV_PORTS=5178 npm run serve` if you want the dev page to use SQLite, or open the dev page with `?store=browser` to use IndexedDB.

Tests never touch your real data. Browser tests start their own server on port 4190 with a throwaway data folder and load the reference fixture (`reference-state.json`) through the normal restore path.

## What is where

```
src/domain/     pure logic: dates, recurrence, parser, statistics, themes, validation, backup format
src/data/       storage: one Repository interface; IndexedDB, HTTP (SQLite) and in-memory implementations; store; actions
src/ui/         shared components
src/features/   today, week, year, notes, me, setup, theme, tasks, shell
src/styles/     CSS (tokens in app.css)
server/         local server (Node, built-in node:sqlite), snapshots
scripts/        launcher and server bundling
tests/          unit (Vitest) and e2e (Playwright); tests/fixture.ts builds the reference fixture
qa/             screenshots from the last QA run
```

More detail: [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md), [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md), [DATA_MODEL.md](DATA_MODEL.md), [TEST_REPORT.md](TEST_REPORT.md), [PROGRESS.md](PROGRESS.md).

## Assumptions and limits

- Built for one person on one Mac. No sync between devices; move data with a backup file.
- Time zone comes from Me → Profile (defaults to the device). Dates are stored as calendar dates and wall-clock times, so a 9am item stays 9am across daylight-saving changes.
- The natural-language parser is deterministic and local. It understands the forms listed above and asks when unsure; it is not a general language model.
- No notifications or reminders.
- The look follows a commercial planner design supplied as reference screenshots. This is a personal reimplementation; do not redistribute it.
