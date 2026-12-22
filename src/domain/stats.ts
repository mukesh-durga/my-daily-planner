// Derived figures. Nothing here is stored: every number shown in the UI is
// recomputed from records.
import { addDays, parts, timeToMin, weekday, ymd, daysInYear, diffDays } from './dates';
import { occurrencesOn, findOccurrence, type Occurrence } from './recurrence';
import {
  DEFAULT_TARGETS, LIFE_AREAS,
  type CivilDate, type Db, type Habit, type LifeArea, type Priority, type TargetKind,
} from './types';

// ---------- targets ----------

export interface ResolvedTarget {
  value: number;
  enabled: boolean;
}

export function targetFor(db: Db, kind: TargetKind, date: CivilDate): ResolvedTarget {
  let best: { from: string; value: number; enabled: boolean } | null = null;
  for (const t of Object.values(db.targets)) {
    if (t.kind !== kind || t.from > date) continue;
    if (!best || t.from > best.from) best = t;
  }
  return best ? { value: best.value, enabled: best.enabled } : { value: DEFAULT_TARGETS[kind], enabled: true };
}

// ---------- habits ----------

export function habitDaysOn(habit: Habit, date: CivilDate): number[] {
  let days: number[] = habit.schedules[0]?.days ?? [0, 1, 2, 3, 4, 5, 6];
  for (const s of habit.schedules) {
    if (s.from <= date) days = s.days;
    else break;
  }
  return days;
}

export function habitDue(habit: Habit, date: CivilDate): boolean {
  if (date < habit.startDate) return false;
  if (habit.archivedAt && habit.archivedAt.slice(0, 10) < date) return false;
  return habitDaysOn(habit, date).includes(weekday(date));
}

export function habitDone(db: Db, habitId: string, date: CivilDate): boolean {
  return !!db.habitLogs[`${habitId}@${date}`];
}

/**
 * Current streak in scheduled days. Off days are neutral, a missed scheduled day
 * breaks the streak, and today only counts against you once it is over.
 */
export function habitStreak(db: Db, habit: Habit, today: CivilDate): number {
  let n = 0;
  if (habitDone(db, habit.id, today)) n++;
  for (let d = addDays(today, -1); d >= habit.startDate; d = addDays(d, -1)) {
    const done = habitDone(db, habit.id, d);
    if (done) n++;
    else if (habitDue(habit, d)) break;
  }
  return n;
}

export function habitLongest(db: Db, habit: Habit, today: CivilDate): number {
  let best = 0;
  let run = 0;
  for (let d = habit.startDate; d <= today; d = addDays(d, 1)) {
    if (habitDone(db, habit.id, d)) {
      run++;
      if (run > best) best = run;
    } else if (habitDue(habit, d) && d !== today) {
      run = 0;
    }
  }
  return best;
}

export function activeHabits(db: Db): Habit[] {
  return Object.values(db.habits).filter((h) => !h.archivedAt).sort((a, b) => a.order - b.order);
}

export function habitsDueOn(db: Db, date: CivilDate): Habit[] {
  return activeHabits(db).filter((h) => habitDue(h, date));
}

// ---------- priorities ----------

export function prioritiesOn(db: Db, date: CivilDate): Priority[] {
  return Object.values(db.priorities).filter((p) => p.date === date).sort((a, b) => a.order - b.order);
}

export interface ResolvedPriority {
  priority: Priority;
  title: string;
  done: boolean;
  linked: Occurrence | null;
}

export function resolvePriority(db: Db, p: Priority): ResolvedPriority {
  if (p.taskId) {
    const occ = findOccurrence(db, p.taskId, p.occ ?? 'once');
    if (occ) return { priority: p, title: occ.title, done: occ.done, linked: occ };
  }
  return { priority: p, title: p.title, done: p.done, linked: null };
}

// ---------- trackers ----------

export function waterOn(db: Db, date: CivilDate): number {
  return db.water[date]?.count ?? 0;
}

export function sleepOn(db: Db, date: CivilDate): number | null {
  const s = db.sleep[date];
  return s ? s.hours : null;
}

export function moveEntriesOn(db: Db, date: CivilDate) {
  return Object.values(db.moves).filter((m) => m.date === date).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
}

export function moveOn(db: Db, date: CivilDate): number {
  let n = 0;
  for (const m of Object.values(db.moves)) if (m.date === date) n += m.minutes;
  return n;
}

export function pagesOn(db: Db, date: CivilDate): number {
  let n = 0;
  for (const r of Object.values(db.reading)) if (r.date === date) n += r.pages;
  return n;
}

export function bookPages(db: Db, bookId: string): number {
  let n = 0;
  for (const r of Object.values(db.reading)) if (r.bookId === bookId) n += r.pages;
  return n;
}

export interface SleepDay {
  date: CivilDate;
  hours: number | null;
  label: string;
}

/** The seven local dates ending on `today`, oldest first. */
export function sleepWeek(db: Db, today: CivilDate): SleepDay[] {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    return { date, hours: sleepOn(db, date), label: 'SMTWTFS'[weekday(date)] };
  });
}

/** Mean of the logged nights only; null when nothing is logged. */
export function sleepMean(days: SleepDay[]): number | null {
  const logged = days.filter((d) => d.hours !== null);
  if (!logged.length) return null;
  return logged.reduce((s, d) => s + (d.hours as number), 0) / logged.length;
}

// ---------- daily score ----------

export interface ScorePart {
  key: 'plan' | 'top3' | 'habits' | 'water' | 'sleep' | 'move' | 'read';
  label: string;
  value: number;
  total: number;
  unit: string;
  /** capped 0..1 */
  fraction: number;
  included: boolean;
}

export interface DayScore {
  percent: number;
  parts: ScorePart[];
}

const cap = (n: number) => Math.max(0, Math.min(1, n));

/** Pure scoring rule: mean of the included fractions (each capped at 1), rounded. */
export function scoreFrom(parts: Array<{ value: number; total: number; included: boolean }>): number {
  const inc = parts.filter((p) => p.included && p.total > 0);
  if (!inc.length) return 0;
  const mean = inc.reduce((s, p) => s + cap(p.value / p.total), 0) / inc.length;
  return Math.round(mean * 100);
}

export function dayScore(db: Db, date: CivilDate): DayScore {
  const occs = occurrencesOn(db, date);
  const pri = prioritiesOn(db, date).map((p) => resolvePriority(db, p));
  const due = habitsDueOn(db, date);
  const tWater = targetFor(db, 'water', date);
  const tSleep = targetFor(db, 'sleep', date);
  const tMove = targetFor(db, 'move', date);
  const tRead = targetFor(db, 'read', date);
  const mk = (key: ScorePart['key'], label: string, value: number, total: number, unit: string, included: boolean): ScorePart => ({
    key, label, value, total, unit, included: included && total > 0, fraction: total > 0 ? cap(value / total) : 0,
  });
  const partsList: ScorePart[] = [
    mk('plan', 'Plan', occs.filter((o) => o.done).length, occs.length, 'done', true),
    mk('top3', 'Top 3', pri.filter((p) => p.done).length, pri.length, 'done', true),
    mk('habits', 'Habits', due.filter((h) => habitDone(db, h.id, date)).length, due.length, 'done', true),
    mk('water', 'Water', waterOn(db, date), tWater.value, 'glasses', tWater.enabled),
    mk('sleep', 'Sleep', sleepOn(db, date) ?? 0, tSleep.value, 'h', tSleep.enabled),
    mk('move', 'Move', moveOn(db, date), tMove.value, 'min', tMove.enabled),
    mk('read', 'Reading', pagesOn(db, date), tRead.value, 'pages', tRead.enabled),
  ];
  return { percent: scoreFrom(partsList), parts: partsList };
}

/** Next unfinished timed occurrence today whose start is still ahead. */
export function nextUp(db: Db, date: CivilDate, nowMinutes: number): Occurrence | null {
  for (const o of occurrencesOn(db, date)) {
    if (!o.done && o.time && timeToMin(o.time) > nowMinutes) return o;
  }
  return null;
}

// ---------- life wheel ----------

export interface WheelStats {
  values: Record<LifeArea, number | null>;
  rated: number;
  mean: number | null;
  lowest: LifeArea[];
}

export function wheelStats(db: Db, year: number): WheelStats {
  const values = {} as Record<LifeArea, number | null>;
  let sum = 0;
  let rated = 0;
  let min = Infinity;
  for (const area of LIFE_AREAS) {
    const r = db.ratings[`${year}@${area}`];
    const v = r && r.value >= 1 && r.value <= 10 ? r.value : null;
    values[area] = v;
    if (v !== null) {
      sum += v;
      rated++;
      if (v < min) min = v;
    }
  }
  return {
    values,
    rated,
    mean: rated ? sum / rated : null,
    lowest: rated ? LIFE_AREAS.filter((a) => values[a] === min) : [],
  };
}

// ---------- year heatmap ----------

export interface DayActivity {
  /** distinct kinds of things logged that day */
  kinds: string[];
  /** 0 (nothing) .. 4 (full day) */
  level: number;
}

/** Activity per civil date. A day is "logged" if it has a completion, tracker log, check-in or journal entry. */
export function activityByDay(db: Db): Map<CivilDate, Set<string>> {
  const map = new Map<CivilDate, Set<string>>();
  const add = (date: CivilDate, kind: string) => {
    let s = map.get(date);
    if (!s) map.set(date, (s = new Set()));
    s.add(kind);
  };
  for (const c of Object.values(db.completions)) add(c.day, 'tasks');
  for (const p of Object.values(db.priorities)) if (!p.taskId && p.done) add(p.date, 'top 3');
  for (const h of Object.values(db.habitLogs)) add(h.date, 'habits');
  for (const w of Object.values(db.water)) if (w.count > 0) add(w.date, 'water');
  for (const s of Object.values(db.sleep)) add(s.date, 'sleep');
  for (const m of Object.values(db.moves)) if (m.minutes > 0) add(m.date, 'move');
  for (const r of Object.values(db.reading)) if (r.pages > 0) add(r.date, 'reading');
  for (const c of Object.values(db.checkins)) if (c.mood !== null || c.energy !== null) add(c.date, 'check-in');
  for (const j of Object.values(db.journal)) if (j.text.trim()) add(j.date, 'journal');
  return map;
}

export function levelFor(kinds: number): number {
  if (kinds <= 0) return 0;
  if (kinds <= 2) return 1;
  if (kinds <= 4) return 2;
  if (kinds <= 6) return 3;
  return 4;
}

export interface HeatCell {
  date: CivilDate;
  /** 0-based week column and weekday row (row 0 = first day of week) */
  col: number;
  row: number;
  kinds: string[];
  level: number;
  future: boolean;
  today: boolean;
}

export interface Heatmap {
  cells: HeatCell[];
  columns: number;
  logged: number;
}

export function yearHeatmap(db: Db, year: number, today: CivilDate, weekStart: number): Heatmap {
  const activity = activityByDay(db);
  const first = ymd(year, 1, 1);
  const offset = (weekday(first) - weekStart + 7) % 7;
  const cells: HeatCell[] = [];
  let logged = 0;
  const n = daysInYear(year);
  for (let i = 0; i < n; i++) {
    const date = addDays(first, i);
    const kinds = [...(activity.get(date) ?? [])];
    if (kinds.length) logged++;
    cells.push({
      date,
      col: Math.floor((i + offset) / 7),
      row: (i + offset) % 7,
      kinds,
      level: levelFor(kinds.length),
      future: date > today,
      today: date === today,
    });
  }
  return { cells, columns: Math.floor((n - 1 + offset) / 7) + 1, logged };
}

// ---------- goals ----------

export interface GoalProgress {
  done: number;
  total: number;
  fraction: number;
  complete: boolean;
}

export function goalProgress(db: Db, goalId: string): GoalProgress {
  const goal = db.goals[goalId];
  const steps = Object.values(db.goalSteps).filter((s) => s.goalId === goalId);
  if (!steps.length) {
    const done = goal?.done ? 1 : 0;
    return { done, total: 1, fraction: done, complete: !!goal?.done };
  }
  const done = steps.filter((s) => s.done).length;
  return { done, total: steps.length, fraction: done / steps.length, complete: done === steps.length };
}

// ---------- counters ----------

export function counterDays(startDate: CivilDate, today: CivilDate): number {
  return Math.max(0, diffDays(today, startDate));
}

/** Suggested planning year: next year during December, otherwise the current year. */
export function suggestedPlanningYear(today: CivilDate): number {
  const { y, m } = parts(today);
  return m === 12 ? y + 1 : y;
}
