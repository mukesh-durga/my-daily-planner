// Logical data model. Every record has a stable string `id`.
// Civil dates are 'YYYY-MM-DD', wall times 'HH:MM' (24h), durations are minutes,
// audit timestamps are ISO-8601 UTC strings.

export const SCHEMA_VERSION = 1;
export const APP_ID = 'not-another-planner';

export type CivilDate = string; // YYYY-MM-DD
export type WallTime = string; // HH:MM
export type Iso = string;

export type Freq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Recurrence {
  freq: Freq;
  /** every N units, default 1 */
  interval: number;
  /** weekly only: weekdays 0=Sun..6=Sat. Empty/undefined → weekday of start date */
  byDay?: number[];
  /** inclusive last date of the series */
  until?: CivilDate | null;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  /** null → unscheduled item living in The List. For a series this is the first occurrence. */
  date: CivilDate | null;
  /** null → all-day / untimed */
  time: WallTime | null;
  /** null → no explicit duration (timed items render as a 60 minute block) */
  durationMin: number | null;
  rrule: Recurrence | null;
  /** manual order inside The List */
  order: number;
  /** original text typed by the user, kept for corrections */
  source: string;
  createdAt: Iso;
  updatedAt: Iso;
}

/** Override for one occurrence of a recurring task, keyed by its original date. */
export interface TaskException {
  id: string; // `${taskId}@${origDate}`
  taskId: string;
  origDate: CivilDate;
  cancelled: boolean;
  date?: CivilDate;
  time?: WallTime | null;
  durationMin?: number | null;
  title?: string;
  updatedAt: Iso;
}

/** Completion log. One per occurrence. */
export interface Completion {
  id: string; // `${taskId}@${origDate}` for series, `${taskId}@once` otherwise
  taskId: string;
  /** original occurrence date for a series, 'once' for single tasks */
  occ: string;
  /** civil date the completion counts toward (occurrence date, or the day a list item was ticked) */
  day: CivilDate;
  doneAt: Iso;
}

export interface Priority {
  id: string;
  date: CivilDate;
  order: number;
  /** standalone title, or cached title of the linked task */
  title: string;
  taskId: string | null;
  /** occurrence key of the linked task ('once' or original date) */
  occ: string | null;
  /** completion state for standalone priorities only */
  done: boolean;
  doneAt: Iso | null;
  createdAt: Iso;
}

export interface HabitSchedule {
  from: CivilDate;
  days: number[]; // weekdays 0..6
}

export interface Habit {
  id: string;
  title: string;
  /** effective-dated schedules, ascending by `from`; the last one is current */
  schedules: HabitSchedule[];
  order: number;
  startDate: CivilDate;
  archivedAt: Iso | null;
  createdAt: Iso;
}

export interface HabitLog {
  id: string; // `${habitId}@${date}`
  habitId: string;
  date: CivilDate;
  at: Iso;
}

export interface WaterLog {
  id: CivilDate;
  date: CivilDate;
  count: number;
  updatedAt: Iso;
}

export interface SleepLog {
  id: CivilDate; // the morning the sleep ended on
  date: CivilDate;
  hours: number;
  updatedAt: Iso;
}

export interface MoveEntry {
  id: string;
  date: CivilDate;
  minutes: number;
  at: Iso;
}

export interface Checkin {
  id: CivilDate;
  date: CivilDate;
  mood: number | null; // 1..5
  energy: number | null; // 1..5
  updatedAt: Iso;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  totalPages: number | null;
  startedOn: CivilDate;
  finishedOn: CivilDate | null;
  createdAt: Iso;
}

export interface ReadingLog {
  id: string; // `${bookId}@${date}`
  bookId: string;
  date: CivilDate;
  pages: number;
  updatedAt: Iso;
}

export type TargetKind = 'water' | 'sleep' | 'move' | 'read';

/** Effective-dated goal. The target for a date is the latest record with from <= date. */
export interface Target {
  id: string; // `${kind}@${from}`
  kind: TargetKind;
  from: CivilDate;
  value: number;
  enabled: boolean;
}

export interface Counter {
  id: string;
  name: string;
  startDate: CivilDate;
  order: number;
  archivedAt: Iso | null;
  createdAt: Iso;
}

export interface CounterReset {
  id: string;
  counterId: string;
  /** the day the reset happened */
  date: CivilDate;
  previousStart: CivilDate;
  days: number;
  at: Iso;
}

export interface JournalEntry {
  id: CivilDate;
  date: CivilDate;
  text: string;
  updatedAt: Iso;
}

export interface Note {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  createdAt: Iso;
  updatedAt: Iso;
  deletedAt: Iso | null;
}

export const LIFE_AREAS = ['Body', 'Mind', 'Work', 'Money', 'Love', 'Family', 'Fun', 'Growth'] as const;
export type LifeArea = (typeof LIFE_AREAS)[number];

export interface YearPlan {
  id: string; // String(year)
  year: number;
  word: string;
  line: string;
  reflection: string;
  updatedAt: Iso;
}

export interface LifeRating {
  id: string; // `${year}@${area}`
  year: number;
  area: LifeArea;
  value: number; // 1..10
  updatedAt: Iso;
}

export interface Goal {
  id: string;
  year: number;
  title: string;
  description: string;
  area: LifeArea | null;
  order: number;
  /** only used for goals without steps */
  done: boolean;
  completedAt: Iso | null;
  createdAt: Iso;
}

export interface GoalStep {
  id: string;
  goalId: string;
  title: string;
  done: boolean;
  doneAt: Iso | null;
  order: number;
}

export interface ThemeTokens {
  bg: string;
  card: string;
  raised: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  chart: string;
  chartMuted: string;
  /** 0..1 card opacity */
  glass: number;
  /** px */
  blur: number;
  /** 0..1.5 */
  glow: number;
  /** px */
  radius: number;
  texture: boolean;
}

export interface Settings {
  id: 'main';
  name: string;
  timeZone: string;
  dateFormat: 'mdy' | 'dmy' | 'ymd';
  hour12: boolean;
  /** 0=Sun..6=Sat */
  weekStart: number;
  planningYear: number | null;
  historyYear: number | null;
  onboardingDone: boolean;
  motion: 'system' | 'reduced' | 'full';
  currentBookId: string | null;
  captureDraft: string;
  themePreset: string;
  themeOverrides: Partial<ThemeTokens>;
  lastBackupAt: Iso | null;
  /** dates for which the overdue prompt was dismissed */
  overdueDismissed: CivilDate | null;
  updatedAt: Iso;
}

export interface Collections {
  settings: Settings;
  tasks: Task;
  exceptions: TaskException;
  completions: Completion;
  priorities: Priority;
  habits: Habit;
  habitLogs: HabitLog;
  water: WaterLog;
  sleep: SleepLog;
  moves: MoveEntry;
  checkins: Checkin;
  books: Book;
  reading: ReadingLog;
  targets: Target;
  counters: Counter;
  counterResets: CounterReset;
  journal: JournalEntry;
  notes: Note;
  yearPlans: YearPlan;
  ratings: LifeRating;
  goals: Goal;
  goalSteps: GoalStep;
}

export type CollectionName = keyof Collections;

export const COLLECTIONS: CollectionName[] = [
  'settings', 'tasks', 'exceptions', 'completions', 'priorities', 'habits', 'habitLogs',
  'water', 'sleep', 'moves', 'checkins', 'books', 'reading', 'targets', 'counters',
  'counterResets', 'journal', 'notes', 'yearPlans', 'ratings', 'goals', 'goalSteps',
];

/** In-memory database: each collection is a map id → record. Treated as immutable. */
export type Db = { [K in CollectionName]: Record<string, Collections[K]> };

export function emptyDb(): Db {
  const db = {} as Record<string, Record<string, unknown>>;
  for (const c of COLLECTIONS) db[c] = {};
  return db as Db;
}

/** A row-level write. value === null deletes. */
export interface Op {
  c: CollectionName;
  id: string;
  v: unknown | null;
}

export const DEFAULT_TARGETS: Record<TargetKind, number> = { water: 8, sleep: 8, move: 30, read: 20 };
