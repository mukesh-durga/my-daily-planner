// Recurring series are stored once (Task.rrule) and expanded on demand for a
// requested date range. Exceptions and completions are keyed by the ORIGINAL
// occurrence date, so moving one occurrence never disturbs the rest.
import { addDays, DAYS_SHORT, diffDays, daysInMonth, parts, startOfWeek, timeToMin, toDayNum, weekday } from './dates';
import type { CivilDate, Completion, Db, Iso, Recurrence, Task, TaskException, WallTime } from './types';

export interface Occurrence {
  /** `${taskId}@${occ}` — also the completion / exception id */
  key: string;
  task: Task;
  taskId: string;
  /** 'once' for single tasks, original date for a series occurrence */
  occ: string;
  date: CivilDate;
  time: WallTime | null;
  durationMin: number | null;
  title: string;
  recurring: boolean;
  moved: boolean;
  done: boolean;
  doneAt: Iso | null;
}

export const DEFAULT_BLOCK_MIN = 60;

export function occKey(taskId: string, occ: string): string {
  return `${taskId}@${occ}`;
}

/** Does the bare rule (ignoring exceptions) produce an occurrence on `date`? */
export function ruleMatches(start: CivilDate, rule: Recurrence, date: CivilDate): boolean {
  if (date < start) return false;
  if (rule.until && date > rule.until) return false;
  const interval = Math.max(1, rule.interval || 1);
  switch (rule.freq) {
    case 'daily':
      return diffDays(date, start) % interval === 0;
    case 'weekly': {
      const days = rule.byDay && rule.byDay.length ? rule.byDay : [weekday(start)];
      if (!days.includes(weekday(date))) return false;
      if (interval === 1) return true;
      const weeks = Math.round((toDayNum(startOfWeek(date, 1)) - toDayNum(startOfWeek(start, 1))) / 7);
      return weeks % interval === 0;
    }
    case 'monthly': {
      const s = parts(start);
      const d = parts(date);
      const months = (d.y - s.y) * 12 + (d.m - s.m);
      if (months % interval !== 0) return false;
      return d.d === Math.min(s.d, daysInMonth(d.y, d.m));
    }
    case 'yearly': {
      const s = parts(start);
      const d = parts(date);
      if ((d.y - s.y) % interval !== 0) return false;
      return d.m === s.m && d.d === Math.min(s.d, daysInMonth(d.y, d.m));
    }
  }
}

/** First rule date on or after `from` (searches up to ~5 years). */
export function nextRuleDate(start: CivilDate, rule: Recurrence, from: CivilDate): CivilDate | null {
  let d = from < start ? start : from;
  for (let i = 0; i < 366 * 5; i++) {
    if (rule.until && d > rule.until) return null;
    if (ruleMatches(start, rule, d)) return d;
    d = addDays(d, 1);
  }
  return null;
}

interface Index {
  exByTask: Map<string, TaskException[]>;
}

const indexCache = new WeakMap<object, Index>();
function indexOf(db: Db): Index {
  let ix = indexCache.get(db.exceptions);
  if (!ix) {
    const exByTask = new Map<string, TaskException[]>();
    for (const ex of Object.values(db.exceptions)) {
      const list = exByTask.get(ex.taskId);
      if (list) list.push(ex);
      else exByTask.set(ex.taskId, [ex]);
    }
    ix = { exByTask };
    indexCache.set(db.exceptions, ix);
  }
  return ix;
}

function build(task: Task, occ: string, date: CivilDate, ex: TaskException | undefined, completions: Record<string, Completion>): Occurrence {
  const key = occKey(task.id, occ);
  const c = completions[key];
  return {
    key,
    task,
    taskId: task.id,
    occ,
    date,
    time: ex && ex.time !== undefined ? ex.time : task.time,
    durationMin: ex && ex.durationMin !== undefined ? ex.durationMin : task.durationMin,
    title: ex?.title ?? task.title,
    recurring: !!task.rrule,
    moved: !!ex && ((ex.date !== undefined && ex.date !== occ) || ex.time !== undefined),
    done: !!c,
    doneAt: c ? c.doneAt : null,
  };
}

/** All occurrences whose effective date falls inside [from, to], sorted by date then time. */
export function occurrencesInRange(db: Db, from: CivilDate, to: CivilDate): Occurrence[] {
  const out: Occurrence[] = [];
  const { exByTask } = indexOf(db);
  for (const task of Object.values(db.tasks)) {
    if (!task.date) continue;
    if (!task.rrule) {
      if (task.date >= from && task.date <= to) out.push(build(task, 'once', task.date, undefined, db.completions));
      continue;
    }
    const exs = exByTask.get(task.id) ?? [];
    const exMap = new Map(exs.map((e) => [e.origDate, e]));
    const start = task.date > from ? task.date : from;
    const end = task.rrule.until && task.rrule.until < to ? task.rrule.until : to;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (!ruleMatches(task.date, task.rrule, d)) continue;
      const ex = exMap.get(d);
      if (ex) {
        if (ex.cancelled) continue;
        if (ex.date && ex.date !== d) continue; // moved away — handled below
      }
      out.push(build(task, d, d, ex, db.completions));
    }
    for (const ex of exs) {
      if (ex.cancelled || !ex.date || ex.date === ex.origDate) continue;
      if (ex.date >= from && ex.date <= to && ruleMatches(task.date, { ...task.rrule, until: task.rrule.until }, ex.origDate)) {
        out.push(build(task, ex.origDate, ex.date, ex, db.completions));
      }
    }
  }
  return out.sort(compareOcc);
}

export function compareOcc(a: Occurrence, b: Occurrence): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const at = a.time ? timeToMin(a.time) : -1;
  const bt = b.time ? timeToMin(b.time) : -1;
  if (at !== bt) return at - bt;
  return a.task.createdAt < b.task.createdAt ? -1 : a.task.createdAt > b.task.createdAt ? 1 : a.key < b.key ? -1 : 1;
}

export function occurrencesOn(db: Db, date: CivilDate): Occurrence[] {
  return occurrencesInRange(db, date, date);
}

/** Resolve a single occurrence by task + occ key (used by linked priorities). */
export function findOccurrence(db: Db, taskId: string, occ: string): Occurrence | null {
  const task = db.tasks[taskId];
  if (!task) return null;
  if (occ === 'once' || !task.rrule) {
    return build(task, 'once', task.date ?? '', undefined, db.completions);
  }
  const ex = db.exceptions[occKey(taskId, occ)];
  if (ex?.cancelled) return null;
  return build(task, occ, ex?.date ?? occ, ex, db.completions);
}

export function effectiveDuration(o: { time: WallTime | null; durationMin: number | null }): number {
  return o.durationMin ?? DEFAULT_BLOCK_MIN;
}

/** Human label: "repeats daily", "Mon Wed Fri", "weekdays", "monthly" … */
export function repeatLabel(rule: Recurrence, start?: CivilDate | null): string {
  const n = Math.max(1, rule.interval || 1);
  switch (rule.freq) {
    case 'daily':
      return n === 1 ? 'repeats daily' : `every ${n} days`;
    case 'weekly': {
      const days = [...(rule.byDay && rule.byDay.length ? rule.byDay : start ? [weekday(start)] : [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      const key = days.join(',');
      let label: string;
      if (key === '1,2,3,4,5') label = 'weekdays';
      else if (key === '6,0') label = 'weekends';
      else if (days.length === 7) label = 'every day';
      else label = days.map((d) => DAYS_SHORT[d]).join(' ');
      return n === 1 ? `repeats ${label}` : `every ${n} weeks · ${label}`;
    }
    case 'monthly':
      return n === 1 ? 'repeats monthly' : `every ${n} months`;
    case 'yearly':
      return n === 1 ? 'repeats yearly' : `every ${n} years`;
  }
}

export function shortRepeat(rule: Recurrence): string {
  return rule.freq === 'daily' && rule.interval <= 1 ? 'repeats' : repeatLabel(rule).replace('repeats ', '');
}
