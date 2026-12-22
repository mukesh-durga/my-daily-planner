// Shared builders for the unit tests. Records are built by hand so the domain
// functions are exercised without going through the action layer.
import { bindStore } from '../../src/data/actions';
import { MemoryRepository } from '../../src/data/memoryRepository';
import { PlannerStore } from '../../src/data/store';
import { dismissToast, toastStore } from '../../src/data/toast';
import { addDays } from '../../src/domain/dates';
import {
  emptyDb, type CivilDate, type Completion, type Db, type Habit, type HabitSchedule, type LifeArea, type Priority,
  type Recurrence, type Task, type TaskException,
} from '../../src/domain/types';

export const NY = 'America/New_York';
/** Tue 2026-12-15 13:27 in New York */
export const FIXTURE_INSTANT = '2026-12-15T18:27:00Z';
export const TODAY = '2026-12-15';
export const ISO = '2026-12-01T12:00:00.000Z';

export function mkTask(id: string, patch: Partial<Task> = {}): Task {
  return {
    id, title: id, notes: '', date: null, time: null, durationMin: null, rrule: null, order: 1, source: '',
    createdAt: ISO, updatedAt: ISO, ...patch,
  };
}

export function rule(freq: Recurrence['freq'], extra: Partial<Recurrence> = {}): Recurrence {
  return { freq, interval: 1, ...extra };
}

export function putTask(db: Db, id: string, patch: Partial<Task> = {}): Task {
  return (db.tasks[id] = mkTask(id, patch));
}

export function putException(db: Db, taskId: string, origDate: CivilDate, patch: Partial<TaskException> = {}): TaskException {
  const id = `${taskId}@${origDate}`;
  const ex: TaskException = { id, taskId, origDate, cancelled: false, updatedAt: ISO, ...patch };
  // The store treats collections as immutable (copy on write) and recurrence.ts
  // caches an index per `exceptions` object, so replace the map like the store does.
  db.exceptions = { ...db.exceptions, [id]: ex };
  return ex;
}

export function putCompletion(db: Db, taskId: string, occ: string, day: CivilDate): Completion {
  const id = `${taskId}@${occ}`;
  return (db.completions[id] = { id, taskId, occ, day, doneAt: ISO });
}

export function putPriority(db: Db, id: string, date: CivilDate, patch: Partial<Priority> = {}): Priority {
  return (db.priorities[id] = { id, date, order: 1, title: id, taskId: null, occ: null, done: false, doneAt: null, createdAt: ISO, ...patch });
}

export function putHabit(db: Db, id: string, startDate: CivilDate, schedules?: HabitSchedule[], patch: Partial<Habit> = {}): Habit {
  return (db.habits[id] = {
    id, title: id, schedules: schedules ?? [{ from: startDate, days: [0, 1, 2, 3, 4, 5, 6] }], order: 1, startDate,
    archivedAt: null, createdAt: ISO, ...patch,
  });
}

export function logHabit(db: Db, habitId: string, ...dates: CivilDate[]) {
  for (const date of dates) db.habitLogs[`${habitId}@${date}`] = { id: `${habitId}@${date}`, habitId, date, at: ISO };
}

export function unlogHabit(db: Db, habitId: string, date: CivilDate) {
  delete db.habitLogs[`${habitId}@${date}`];
}

/** inclusive list of civil dates */
export function dateRange(from: CivilDate, to: CivilDate): CivilDate[] {
  const out: CivilDate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function putRating(db: Db, year: number, area: LifeArea, value: number) {
  db.ratings[`${year}@${area}`] = { id: `${year}@${area}`, year, area, value, updatedAt: ISO };
}

export { emptyDb };

/** A ready PlannerStore on a MemoryRepository, bound to the action layer, with a movable clock. */
export async function makeStore(opts: { repo?: MemoryRepository; instant?: string; timeZone?: string | null } = {}) {
  const repo = opts.repo ?? new MemoryRepository();
  const clock = { now: new Date(opts.instant ?? FIXTURE_INSTANT) };
  const store = new PlannerStore(repo, { now: () => clock.now, flushDelay: 0, retryDelay: 0 });
  bindStore(store);
  await store.init();
  if (opts.timeZone !== null) {
    store.tx((t) => t.patch('settings', 'main', { timeZone: opts.timeZone ?? NY }));
  }
  await store.flush();
  return { repo, store, clock, setClock: (iso: string) => { clock.now = new Date(iso); } };
}

/** Dismiss every toast (and its timer) so no handles outlive a test. */
export function clearToasts() {
  const all = toastStore.get();
  const maxId = all.length ? all[all.length - 1].id : 0;
  for (let id = 1; id <= maxId; id++) dismissToast(id);
}

/** Invoke the Undo action of the most recent toast. */
export function undoLastToast() {
  const all = toastStore.get();
  const last = all[all.length - 1];
  if (!last?.action) throw new Error('No undoable toast');
  last.action();
  dismissToast(last.id);
}

/** Compare two record lists ignoring order. */
export function byId<T extends { id: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
