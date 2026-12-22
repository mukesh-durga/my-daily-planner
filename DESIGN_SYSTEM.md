# Design system

Dark, warm, glassy. One accent colour does the talking; everything else is near-black and off-white. Tokens live at the top of [src/styles/app.css](src/styles/app.css); themes overwrite the colour tokens at runtime ([src/domain/themes.ts](src/domain/themes.ts)). Feature CSS uses tokens only — no hex values outside `app.css` and `themes.ts`.

## Tokens

### Colour (Ember Orange, the default)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#090807` | Page |
| `--card` | `#151412` | Card surface (drawn at `--glass` opacity over the backdrop) |
| `--raised` | `#211F1D` | Inputs, chips, secondary buttons |
| `--border` | `#34302C` | Hairlines |
| `--text` | `#F8F5F1` | Primary text |
| `--muted` | `#A39C94` | Labels, meta, placeholders |
| `--accent` | `#FF560D` | Primary action, today, progress |
| `--chart`, `--chart-muted` | `#FF560D`, `#4A4541` | Data marks and their tracks |
| `--danger` | `#ff6b5e` | Destructive actions, errors |

Each colour also has an `-rgb` triple (`--accent-rgb: 255 86 13`) so CSS can write `rgb(var(--accent-rgb) / .4)`.

### Surface

| Token | Default | Range in the editor |
|---|---|---|
| `--glass` | `.72` | Card opacity |
| `--blur` | `14px` | Backdrop blur behind cards |
| `--glow` | `1` | Strength of accent glows and the backdrop light (0–1.5) |
| `--radius` | `18px` | Card radius; `--r-md` = 70%, `--r-sm` = 45% |
| `--texture` | `1` | Dot-grid texture on/off |

### Type

| Token | Family | Use |
|---|---|---|
| `--font-display` | Bebas Neue | Dates, big numbers, wordmark, screen titles |
| `--font-cond` | Oswald | Condensed secondary figures |
| `--font-body` | Inter 400/500/600 | Everything readable |
| `--font-mono` | IBM Plex Mono 400/500 | Card labels (uppercase, wide tracking), meta, times |

All fonts are bundled (`@fontsource/*`, latin subset) and inlined into `Planner.html`. Nothing is fetched at runtime.

### Size, space, motion

- Everything is in `rem`. The root size is `clamp(13px, 8.25px + .417vw, 16px)`, so the 1140px reference proportions (1rem = 13px) scale up smoothly to 16px at about 1860px. Below 1140px it is 13.5px; on phones 15px.
- `--gap: .9rem` between cards, `--pad: 1.25rem` inside them.
- `--t-fast: 150ms` (hover, press), `--t: 200ms` (state changes, overlays), `--t-slow: 420ms` (theme change, ring/bar fills). Easing `--ease`; `--spring` for the check pop and the nav capsule.
- Reduced motion (system setting, or Me → Appearance → Motion) removes transitions and animations app-wide.

## Themes

Eight presets: Ember Orange, Amber Gold, Emerald Green, Arctic Blue, Royal Violet, Rose Pink, Ocean Teal, Monochrome. Each defines bg, card, raised, border, text, muted, accent, chart and chart-muted.

**Customize** edits any of those plus glass, blur, glow and radius with live preview. Apply stores only the values that differ from the preset; Cancel (or Escape) restores what was saved; Reset returns to Ember Orange. The editor warns when a text/surface pair falls below its WCAG contrast threshold (4.5:1 for main text).

`--on-accent` (text on accent-coloured buttons) is chosen automatically, black or white, from the accent's luminance.

## Components

Shared components are in [src/ui/](src/ui/).

| Component | File | Notes |
|---|---|---|
| `Card` | primitives.tsx | Icon tile + mono label + right-aligned meta; `hero` variant carries the accent wash |
| `Button`, `IconButton` | primitives.tsx | Variants: default (raised), primary (accent, glow), ghost, danger; `sm` and `block` modifiers. Icon buttons need a `label` |
| `Check` | primitives.tsx | Round (tasks, habits) or square (goal steps); pops on check |
| `Strike` | primitives.tsx | Animated strikethrough for completed titles |
| `Switch`, `Seg` | primitives.tsx | Toggle; segmented control with sliding thumb |
| `InlineEdit` | primitives.tsx | Click-to-edit text; Enter saves, Escape cancels |
| `Empty` | primitives.tsx | Empty state: icon, one line, optional action |
| `Ring`, `Bar`, `Segs` | charts.tsx | SVG progress ring; linear bar; segmented bar (goals, ratings) |
| `Modal` | overlays.tsx | Focus trap, Escape, scrim click, returns focus |
| `confirmDialog`, `promptDialog`, `chooseDialog` | overlays.tsx | Promise-based dialogs; danger variant; typed confirmation |
| `openMenu` | overlays.tsx | Context / dropdown menu with arrow-key navigation |
| `Popover` | overlays.tsx | Anchored floating panel (pickers) |
| `Toasts` | overlays.tsx | Bottom-centre; optional Undo action; errors stay longer |
| `DateField`, `TimeField`, `Calendar`, `DayPicker`, `Stepper` | fields.tsx | Date and time pickers respect the date format, 12/24-hour and week-start settings |
| `Sortable` | Sortable.tsx | Drag-to-reorder lists; grip is keyboard operable (arrow keys) |
| Tooltips | app.css | `data-tip="…"` on any element; shown on hover and keyboard focus |

Feature-specific visuals: the life-wheel radar ([Wheel.tsx](src/features/year/Wheel.tsx)), the year heatmap ([Heatmap.tsx](src/features/year/Heatmap.tsx)), the sleep bars and water glass ([Trackers.tsx](src/features/today/Trackers.tsx)), the week grid ([WeekView.tsx](src/features/week/WeekView.tsx)). All charts are hand-written SVG or CSS.

Icons are from lucide-react; the sparkle mark in the header is a custom SVG.

## Layout

- **Header**: mark + wordmark left; floating segmented nav centred, with a light capsule that slides to the active tab; clock, date, save dot and palette button right.
- **Today**: an 8-track grid (`372 80 81 86 78 75 50 196` fr) with four rows. Cards span tracks so the three rows keep the reference's uneven rhythm. Below 1024px it becomes two columns, below 640px one.
- **Week**: one card; sticky day header, hour gutter, 24 hours at `--hh` per hour, scrolled to 7am on open.
- **Year**: word + ratings left, wheel right; heatmap and goals full width.
- **Notes**: list column + editor.
- **Me**: card grid that narrows to two columns below 1024px and one below 640px.

Checked at 1920×1080, 1728×1117, 1512×982, 1440×900, 1366×768, 1280×800, 1140×750, 1024×768, 768×1024 and 390×844.

## Accessibility

- Every interactive element is a real button, input or link with a visible focus ring (`:focus-visible`, 2px text-colour outline).
- Icon-only buttons carry `aria-label`; charts carry text equivalents (the ring's value; the wheel's `aria-label` summarises every rating).
- Dialogs trap focus and restore it; menus are arrow-key navigable; drag interactions (reorder, calendar move/resize) have keyboard equivalents.
- Saving state and calendar moves are announced through `aria-live` regions.

## Class-name rule

Feature styles are global CSS, so each feature prefixes its classes (`wk-` week, `year-`/`heat-` year, `note-`/`notes-`/`journal-`/`md-` notes, `me-`/`theme-`/`setup-` settings, `c-<card>` for Today cards). A short unprefixed name in one feature has already collided with another once (`.wk`), so keep to the prefixes.
