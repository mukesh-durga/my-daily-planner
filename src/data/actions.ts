// Domain services: every mutation in the app. Views never write records
// directly, so Today, Week, Year, Notes and Me cannot drift apart.
import { addDays, weekday, zoned } from '../domain/dates';
import type { ParsedItem } from '../domain/parser';
import { occKey, ruleMatches, type Occurrence } from '../domain/recurrence';
import { prioritiesOn } from '../domain/stats';
import type {
  Book, CivilDate, Counter, Goal, GoalStep, Habit, LifeArea, Note, Op, Priority, Recurrence, Settings, TargetKind, Task, WallTime,
} from '../domain/types';
import type { PlannerStore, Tx } from './store';
import { toast } from './toast';

let store: PlannerStore;

export function bindStore(s: PlannerStore) {
  store = s;
}

export function getStore(): PlannerStore {
  return store;
}

export function uid(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, '').slice(0, 20);
  const a = new Uint8Array(10);
  c.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Today's civil date in the user's zone. */
export function todayOf(t: { now: Date; db: { settings: Record<string, Settings> } }): CivilDate {
  return zoned(t.now, t.db.settings.main?.timeZone ?? 'UTC').date;
}

/** Run a mutation and offer Undo in a toast. */
export function withUndo<T>(message: string, fn: (t: Tx) => T): T {
  const { result, inverse } = store.tx(fn);
  if (inverse.length) {
    toast(message, { actionLabel: 'Undo', action: () => store.apply(inverse) });
  }
  return result;
}

export function undoOps(inverse: Op[]) {
  store.apply(inverse);
}

const run = <T,>(fn: (t: Tx) => T): T => store.tx(fn).result;

// ───────────── settings ─────────────

export function updateSettings(patch: Partial<Settings>) {
  run((t) => t.patch('settings', 'main', { ...patch, updatedAt: t.nowIso }));
}

export function setTarget(kind: TargetKind, value: number, enabled = true, from?: CivilDate) {
  run((t) => {
    const f = from ?? todayOf(t);
    t.put('targets', { id: `${kind}@${f}`, kind, from: f, value, enabled });
  });
}

// ───────────── tasks ─────────────

export interface TaskInput {
  title: string;
  notes?: string;
  date: CivilDate | null;
  time: WallTime | null;
  durationMin: number | null;
  rrule: Recurrence | null;
  source?: string;
}

function nextListOrder(t: Tx): number {
  let max = 0;
  for (const task of t.all('tasks')) if (task.order > max) max = task.order;
  return max + 1;
}

function makeTask(t: Tx, input: TaskInput): Task {
  return {
    id: uid(),
    title: input.title.trim().slice(0, 300) || 'Untitled',
    notes: input.notes ?? '',
    date: input.date,
    time: input.date ? input.time : null,
    durationMin: input.date && input.time ? input.durationMin : null,
    rrule: input.date ? input.rrule : null,
    order: nextListOrder(t),
    source: (input.source ?? '').slice(0, 500),
    createdAt: t.nowIso,
    updatedAt: t.nowIso,
  };
}

export function addTask(input: TaskInput): string {
  return run((t) => t.put('tasks', makeTask(t, input)).id);
}

let lastBatch = { sig: '', at: 0 };

/**
 * Create several tasks atomically (one transaction, one commit).
 * Returns inverse ops for a safe batch undo, or null when the same batch was
 * submitted twice in quick succession (double-click / key repeat guard).
 */
export function addParsedBatch(items: ParsedItem[], alsoPatchSettings?: Partial<Settings>): { ids: string[]; inverse: Op[] } | null {
  const sig = JSON.stringify(items.map((i) => [i.raw, i.title, i.date, i.time, i.durationMin, i.rrule]));
  const at = Date.now();
  if (sig === lastBatch.sig && at - lastBatch.at < 1500) return null;
  lastBatch = { sig, at };
  const { result, inverse } = store.tx((t) => {
    const ids: string[] = [];
    let order = nextListOrder(t);
    for (const item of items) {
      const task = makeTask(t, { title: item.title, date: item.date, time: item.time, durationMin: item.durationMin, rrule: item.rrule, source: item.raw });
      task.order = order++;
      t.put('tasks', task);
      ids.push(task.id);
    }
    if (alsoPatchSettings) t.patch('settings', 'main', { ...alsoPatchSettings, updatedAt: t.nowIso });
    return ids;
  });
  return { ids: result, inverse };
}

export function updateTask(id: string, patch: Partial<TaskInput>) {
  run((t) => {
    const cur = t.get('tasks', id);
    if (!cur) return;
    const next: Task = { ...cur, ...patch, updatedAt: t.nowIso } as Task;
    next.title = next.title.trim().slice(0, 300) || cur.title;
    if (!next.date) {
      next.time = null;
      next.durationMin = null;
      next.rrule = null;
    }
    if (!next.time) next.durationMin = null;
    t.put('tasks', next);
  });
}

function deleteTaskIn(t: Tx, id: string) {
  for (const ex of t.all('exceptions')) if (ex.taskId === id) t.del('exceptions', ex.id);
  for (const c of t.all('completions')) if (c.taskId === id) t.del('completions', c.id);
  for (const p of t.all('priorities')) if (p.taskId === id) t.del('priorities', p.id);
  t.del('tasks', id);
}

export function deleteTask(id: string, label = 'Task deleted') {
  withUndo(label, (t) => deleteTaskIn(t, id));
}

/** Tick or untick an occurrence. Works for list items, single tasks and series occurrences. */
export function toggleDone(taskId: string, occ: string, day?: CivilDate) {
  run((t) => {
    const task = t.get('tasks', taskId);
    if (!task) return;
    const id = occKey(taskId, occ);
    if (t.get('completions', id)) t.del('completions', id);
    else t.put('completions', { id, taskId, occ, day: day ?? (task.date && !task.rrule ? task.date : todayOf(t)), doneAt: t.nowIso });
  });
}

export function toggleOccurrence(o: Occurrence) {
  toggleDone(o.taskId, o.occ, o.date || undefined);
}

export type Scope = 'one' | 'following' | 'all';

export interface OccurrencePatch {
  title?: string;
  notes?: string;
  date?: CivilDate;
  time?: WallTime | null;
  durationMin?: number | null;
  rrule?: Recurrence | null;
}

/** Split a series at `fromDate`: the original ends the day before, a new series continues. */
function splitSeries(t: Tx, task: Task, fromDate: CivilDate): Task {
  const tail: Task = { ...task, id: uid(), date: fromDate, createdAt: t.nowIso, updatedAt: t.nowIso, rrule: task.rrule ? { ...task.rrule } : null };
  t.put('tasks', tail);
  t.put('tasks', { ...task, rrule: { ...task.rrule!, until: addDays(fromDate, -1) }, updatedAt: t.nowIso });
  // carry later exceptions and completions over to the new series
  for (const ex of t.all('exceptions')) {
    if (ex.taskId === task.id && ex.origDate >= fromDate) {
      t.del('exceptions', ex.id);
      t.put('exceptions', { ...ex, id: occKey(tail.id, ex.origDate), taskId: tail.id });
    }
  }
  for (const c of t.all('completions')) {
    if (c.taskId === task.id && c.occ !== 'once' && c.occ >= fromDate) {
      t.del('completions', c.id);
      t.put('completions', { ...c, id: occKey(tail.id, c.occ), taskId: tail.id });
    }
  }
  for (const p of t.all('priorities')) {
    if (p.taskId === task.id && p.occ && p.occ !== 'once' && p.occ >= fromDate) t.put('priorities', { ...p, taskId: tail.id });
  }
  return tail;
}

function editOccurrenceIn(t: Tx, o: Pick<Occurrence, 'taskId' | 'occ'>, patch: OccurrencePatch, scope: Scope) {
  const task = t.get('tasks', o.taskId);
  if (!task) return;
  const single = !task.rrule || o.occ === 'once';
  if (single) {
    const next: Task = { ...task, updatedAt: t.nowIso };
    if (patch.title !== undefined) next.title = patch.title.trim().slice(0, 300) || task.title;
    if (patch.notes !== undefined) next.notes = patch.notes;
    if (patch.date !== undefined) next.date = patch.date;
    if (patch.time !== undefined) next.time = patch.time;
    if (patch.durationMin !== undefined) next.durationMin = patch.durationMin;
    if (patch.rrule !== undefined) next.rrule = patch.rrule;
    if (!next.time) next.durationMin = null;
    // a completed single task keeps counting toward the day it now sits on
    const c = t.get('completions', occKey(task.id, 'once'));
    if (c && next.date && next.date !== task.date) t.put('completions', { ...c, day: next.date });
    t.put('tasks', next);
    return;
  }
  if (scope === 'one') {
    const id = occKey(task.id, o.occ);
    const cur = t.get('exceptions', id) ?? { id, taskId: task.id, origDate: o.occ, cancelled: false, updatedAt: t.nowIso };
    const ex = { ...cur, cancelled: false, updatedAt: t.nowIso };
    if (patch.title !== undefined && patch.title.trim() && patch.title.trim() !== task.title) ex.title = patch.title.trim().slice(0, 300);
    if (patch.date !== undefined) ex.date = patch.date;
    if (patch.time !== undefined) ex.time = patch.time;
    if (patch.durationMin !== undefined) ex.durationMin = patch.durationMin;
    if ((ex.time === null || (ex.time === undefined && !task.time)) && ex.durationMin !== undefined) ex.durationMin = null;
    t.put('exceptions', ex);
    const c = t.get('completions', id);
    if (c && ex.date && c.day !== ex.date) t.put('completions', { ...c, day: ex.date });
    return;
  }
  const target = scope === 'following' && o.occ > task.date! ? splitSeries(t, task, o.occ) : task;
  const next: Task = { ...target, updatedAt: t.nowIso };
  if (patch.title !== undefined) next.title = patch.title.trim().slice(0, 300) || target.title;
  if (patch.notes !== undefined) next.notes = patch.notes;
  if (patch.time !== undefined) next.time = patch.time;
  if (patch.durationMin !== undefined) next.durationMin = patch.durationMin;
  if (patch.rrule !== undefined) next.rrule = patch.rrule ? { ...patch.rrule, until: patch.rrule.until ?? target.rrule?.until ?? null } : null;
  if (patch.date !== undefined && patch.date !== o.occ) {
    // shifting the anchor: move the series start by the same number of days for "all"
    if (scope === 'following' || o.occ === target.date) next.date = patch.date;
    else next.date = patch.date < target.date! ? patch.date : target.date;
    // A weekly rule with explicit weekdays must follow the move, otherwise the
    // occurrence being edited would not exist on the date it was moved to.
    const by = next.rrule?.freq === 'weekly' ? next.rrule.byDay : undefined;
    if (next.date === patch.date && patch.rrule === undefined && next.rrule && by && by.length) {
      const fromDay = weekday(o.occ);
      const toDay = weekday(patch.date);
      if (fromDay !== toDay && by.includes(fromDay)) {
        next.rrule = { ...next.rrule, byDay: [...new Set(by.map((d) => (d === fromDay ? toDay : d)))].sort((a, b) => a - b) };
      }
    }
  }
  if (!next.time) next.durationMin = null;
  // a weekly rule must still include its (possibly new) start weekday pattern; drop stale per-day overrides of edited fields
  for (const ex of t.all('exceptions')) {
    if (ex.taskId !== next.id || ex.cancelled) continue;
    if (scope === 'following' && ex.origDate < o.occ) continue;
    const cleaned = { ...ex };
    if (patch.time !== undefined) delete cleaned.time;
    if (patch.durationMin !== undefined) delete cleaned.durationMin;
    if (patch.title !== undefined) delete cleaned.title;
    if (cleaned.date === undefined && cleaned.time === undefined && cleaned.durationMin === undefined && cleaned.title === undefined) t.del('exceptions', ex.id);
    else t.put('exceptions', cleaned);
  }
  t.put('tasks', next);
  // completions on dates the rule no longer produces would be orphaned — leave them: history is never destroyed.
}

export function editOccurrence(o: Pick<Occurrence, 'taskId' | 'occ'>, patch: OccurrencePatch, scope: Scope = 'one') {
  run((t) => editOccurrenceIn(t, o, patch, scope));
}

export function deleteOccurrence(o: Pick<Occurrence, 'taskId' | 'occ'>, scope: Scope = 'one') {
  withUndo(scope === 'one' ? 'Removed' : scope === 'following' ? 'Removed this and following' : 'Series deleted', (t) => {
    const task = t.get('tasks', o.taskId);
    if (!task) return;
    if (!task.rrule || o.occ === 'once' || scope === 'all') {
      deleteTaskIn(t, task.id);
      return;
    }
    if (scope === 'one') {
      const id = occKey(task.id, o.occ);
      t.put('exceptions', { id, taskId: task.id, origDate: o.occ, cancelled: true, updatedAt: t.nowIso });
      t.del('completions', id);
      for (const p of t.all('priorities')) if (p.taskId === task.id && p.occ === o.occ) t.del('priorities', p.id);
      return;
    }
    // this and following
    if (o.occ <= task.date!) {
      deleteTaskIn(t, task.id);
      return;
    }
    t.put('tasks', { ...task, rrule: { ...task.rrule, until: addDays(o.occ, -1) }, updatedAt: t.nowIso });
    for (const ex of t.all('exceptions')) if (ex.taskId === task.id && ex.origDate >= o.occ) t.del('exceptions', ex.id);
    for (const c of t.all('completions')) if (c.taskId === task.id && c.occ !== 'once' && c.occ >= o.occ) t.del('completions', c.id);
    for (const p of t.all('priorities')) if (p.taskId === task.id && p.occ && p.occ !== 'once' && p.occ >= o.occ) t.del('priorities', p.id);
  });
}

/** Drag / keyboard move on the calendar. Series occurrences move individually. */
export function moveOccurrence(o: Pick<Occurrence, 'taskId' | 'occ'>, date: CivilDate, time: WallTime | null) {
  run((t) => editOccurrenceIn(t, o, { date, time }, 'one'));
}

export function resizeOccurrence(o: Pick<Occurrence, 'taskId' | 'occ'>, durationMin: number) {
  run((t) => editOccurrenceIn(t, o, { durationMin: Math.max(15, Math.min(1440, Math.round(durationMin))) }, 'one'));
}

export function scheduleTask(id: string, date: CivilDate, time: WallTime | null, durationMin: number | null = null) {
  run((t) => editOccurrenceIn(t, { taskId: id, occ: 'once' }, { date, time, durationMin }, 'one'));
}

/** Send a single scheduled task back to The List. */
export function unscheduleTask(id: string) {
  run((t) => {
    const task = t.get('tasks', id);
    if (!task || task.rrule) return;
    t.put('tasks', { ...task, date: null, time: null, durationMin: null, order: nextListOrder(t), updatedAt: t.nowIso });
  });
}

export function reorderList(ids: string[]) {
  run((t) => ids.forEach((id, i) => t.patch('tasks', id, { order: i + 1 })));
}

/** Move unfinished single tasks from earlier days onto `today` (keeps their times). */
export function moveOverdueToToday(taskIds: string[], today: CivilDate) {
  withUndo(`Moved ${taskIds.length} to today`, (t) => {
    for (const id of taskIds) t.patch('tasks', id, { date: today, updatedAt: t.nowIso });
  });
}

// ───────────── priorities (Top 3) ─────────────

export const MAX_PRIORITIES = 3;

export function addPriority(date: CivilDate, input: { title: string } | { taskId: string; occ: string; title: string }): boolean {
  return run((t) => {
    const existing = prioritiesOn(t.db, date);
    if (existing.length >= MAX_PRIORITIES) return false;
    if ('taskId' in input && existing.some((p) => p.taskId === input.taskId && p.occ === input.occ)) return false;
    const title = input.title.trim().slice(0, 300);
    if (!title) return false;
    const p: Priority = {
      id: uid(), date, order: (existing[existing.length - 1]?.order ?? 0) + 1, title,
      taskId: 'taskId' in input ? input.taskId : null, occ: 'taskId' in input ? input.occ : null,
      done: false, doneAt: null, createdAt: t.nowIso,
    };
    t.put('priorities', p);
    return true;
  });
}

export function togglePriority(id: string) {
  run((t) => {
    const p = t.get('priorities', id);
    if (!p) return;
    if (p.taskId && t.get('tasks', p.taskId)) {
      const cid = occKey(p.taskId, p.occ ?? 'once');
      if (t.get('completions', cid)) t.del('completions', cid);
      else {
        const task = t.get('tasks', p.taskId)!;
        const ex = t.get('exceptions', cid);
        const day = p.occ && p.occ !== 'once' ? ex?.date ?? p.occ : task.date ?? todayOf(t);
        t.put('completions', { id: cid, taskId: p.taskId, occ: p.occ ?? 'once', day, doneAt: t.nowIso });
      }
    } else {
      t.put('priorities', { ...p, done: !p.done, doneAt: p.done ? null : t.nowIso });
    }
  });
}

export function renamePriority(id: string, title: string) {
  run((t) => {
    const p = t.get('priorities', id);
    const clean = title.trim().slice(0, 300);
    if (!p || !clean) return;
    t.put('priorities', { ...p, title: clean });
    // a linked priority renames the task itself — one record, one title
    if (p.taskId && t.get('tasks', p.taskId)) t.patch('tasks', p.taskId, { title: clean, updatedAt: t.nowIso });
  });
}

export function removePriority(id: string) {
  withUndo('Removed from Top 3', (t) => t.del('priorities', id));
}

export function reorderPriorities(ids: string[]) {
  run((t) => ids.forEach((id, i) => t.patch('priorities', id, { order: i + 1 })));
}

// ───────────── habits ─────────────

export function addHabit(title: string, days: number[] = [0, 1, 2, 3, 4, 5, 6], startDate?: CivilDate): string {
  return run((t) => {
    const start = startDate ?? todayOf(t);
    const order = Math.max(0, ...t.all('habits').map((h) => h.order)) + 1;
    const h: Habit = { id: uid(), title: title.trim().slice(0, 200), schedules: [{ from: start, days: [...days].sort() }], order, startDate: start, archivedAt: null, createdAt: t.nowIso };
    return t.put('habits', h).id;
  });
}

/** Rename and/or reschedule. A schedule change takes effect today; earlier results keep their old schedule. */
export function updateHabit(id: string, patch: { title?: string; days?: number[] }) {
  run((t) => {
    const h = t.get('habits', id);
    if (!h) return;
    const next: Habit = { ...h, schedules: [...h.schedules] };
    if (patch.title !== undefined && patch.title.trim()) next.title = patch.title.trim().slice(0, 200);
    if (patch.days) {
      const today = todayOf(t);
      const days = [...new Set(patch.days)].sort();
      const last = next.schedules[next.schedules.length - 1];
      if (!last || last.days.join() !== days.join()) {
        if (last && last.from === today) next.schedules[next.schedules.length - 1] = { from: today, days };
        else next.schedules.push({ from: today, days });
      }
    }
    t.put('habits', next);
  });
}

export function toggleHabit(habitId: string, date: CivilDate) {
  run((t) => {
    const id = `${habitId}@${date}`;
    if (t.get('habitLogs', id)) t.del('habitLogs', id);
    else if (t.get('habits', habitId)) t.put('habitLogs', { id, habitId, date, at: t.nowIso });
  });
}

export function archiveHabit(id: string, archived = true) {
  if (archived) withUndo('Habit archived', (t) => t.patch('habits', id, { archivedAt: t.nowIso }));
  else run((t) => t.patch('habits', id, { archivedAt: null }));
}

export function deleteHabit(id: string) {
  withUndo('Habit deleted', (t) => {
    for (const l of t.all('habitLogs')) if (l.habitId === id) t.del('habitLogs', l.id);
    t.del('habits', id);
  });
}

export function reorderHabits(ids: string[]) {
  run((t) => ids.forEach((id, i) => t.patch('habits', id, { order: i + 1 })));
}

// ───────────── trackers ─────────────

export function addWater(date: CivilDate, delta: number) {
  run((t) => {
    const cur = t.get('water', date)?.count ?? 0;
    const count = Math.max(0, Math.min(200, cur + delta));
    if (count === cur) return;
    t.put('water', { id: date, date, count, updatedAt: t.nowIso });
  });
}

export function setSleep(date: CivilDate, hours: number | null) {
  run((t) => {
    if (hours === null) t.del('sleep', date);
    else t.put('sleep', { id: date, date, hours: Math.max(0, Math.min(24, Math.round(hours * 100) / 100)), updatedAt: t.nowIso });
  });
}

export function addMove(date: CivilDate, minutes: number) {
  const m = Math.round(minutes);
  if (!(m >= 1 && m <= 1440)) return;
  run((t) => t.put('moves', { id: uid(), date, minutes: m, at: t.nowIso }));
}

/** Remove the most recent movement entry for the date. */
export function undoMove(date: CivilDate) {
  run((t) => {
    const entries = t.all('moves').filter((m) => m.date === date).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const last = entries[entries.length - 1];
    if (last) t.del('moves', last.id);
  });
}

export function deleteMove(id: string) {
  run((t) => t.del('moves', id));
}

export function setCheckin(date: CivilDate, patch: { mood?: number | null; energy?: number | null }) {
  run((t) => {
    const cur = t.get('checkins', date) ?? { id: date, date, mood: null, energy: null, updatedAt: t.nowIso };
    const next = { ...cur, ...patch, updatedAt: t.nowIso };
    if (next.mood === null && next.energy === null) t.del('checkins', date);
    else t.put('checkins', next);
  });
}

// ───────────── reading ─────────────

export function addBook(title: string, author = '', totalPages: number | null = null, makeCurrent = true): string {
  return run((t) => {
    const b: Book = { id: uid(), title: title.trim().slice(0, 300), author: author.trim().slice(0, 200), totalPages, startedOn: todayOf(t), finishedOn: null, createdAt: t.nowIso };
    t.put('books', b);
    if (makeCurrent) t.patch('settings', 'main', { currentBookId: b.id, updatedAt: t.nowIso });
    return b.id;
  });
}

export function updateBook(id: string, patch: Partial<Pick<Book, 'title' | 'author' | 'totalPages'>>) {
  run((t) => t.patch('books', id, patch));
}

export function setCurrentBook(id: string | null) {
  run((t) => {
    if (id) t.patch('books', id, { finishedOn: null });
    t.patch('settings', 'main', { currentBookId: id, updatedAt: t.nowIso });
  });
}

export function finishBook(id: string) {
  withUndo('Book finished. Nice.', (t) => {
    t.patch('books', id, { finishedOn: todayOf(t) });
    if (t.get('settings', 'main')?.currentBookId === id) t.patch('settings', 'main', { currentBookId: null, updatedAt: t.nowIso });
  });
}

export function deleteBook(id: string) {
  withUndo('Book deleted', (t) => {
    for (const r of t.all('reading')) if (r.bookId === id) t.del('reading', r.id);
    if (t.get('settings', 'main')?.currentBookId === id) t.patch('settings', 'main', { currentBookId: null, updatedAt: t.nowIso });
    t.del('books', id);
  });
}

/** Adjust pages read on a date for a book (creates an "Untitled book" if none is set). */
export function addPages(date: CivilDate, delta: number, bookId?: string | null) {
  run((t) => {
    let bid = bookId ?? t.get('settings', 'main')?.currentBookId ?? null;
    if (!bid || !t.get('books', bid)) {
      if (delta <= 0) return;
      const b: Book = { id: uid(), title: 'Untitled book', author: '', totalPages: null, startedOn: date, finishedOn: null, createdAt: t.nowIso };
      t.put('books', b);
      t.patch('settings', 'main', { currentBookId: b.id, updatedAt: t.nowIso });
      bid = b.id;
    }
    const id = `${bid}@${date}`;
    const cur = t.get('reading', id)?.pages ?? 0;
    const pages = Math.max(0, Math.min(10000, cur + Math.round(delta)));
    if (pages === cur) return;
    if (pages === 0) t.del('reading', id);
    else t.put('reading', { id, bookId: bid, date, pages, updatedAt: t.nowIso });
  });
}

export function setPages(date: CivilDate, pages: number, bookId: string) {
  run((t) => {
    const id = `${bookId}@${date}`;
    const p = Math.max(0, Math.min(10000, Math.round(pages)));
    if (p === 0) t.del('reading', id);
    else t.put('reading', { id, bookId, date, pages: p, updatedAt: t.nowIso });
  });
}

// ───────────── streak counters ─────────────

export function addCounter(name: string, startDate: CivilDate): string {
  return run((t) => {
    const order = Math.max(0, ...t.all('counters').map((c) => c.order)) + 1;
    const c: Counter = { id: uid(), name: name.trim().slice(0, 200), startDate, order, archivedAt: null, createdAt: t.nowIso };
    return t.put('counters', c).id;
  });
}

export function updateCounter(id: string, patch: Partial<Pick<Counter, 'name' | 'startDate'>>) {
  run((t) => t.patch('counters', id, patch));
}

export function resetCounter(id: string) {
  withUndo('Streak reset. Day zero is still a start.', (t) => {
    const c = t.get('counters', id);
    if (!c) return;
    const today = todayOf(t);
    const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(c.startDate)) / 86_400_000));
    t.put('counterResets', { id: uid(), counterId: id, date: today, previousStart: c.startDate, days, at: t.nowIso });
    t.put('counters', { ...c, startDate: today });
  });
}

export function archiveCounter(id: string, archived = true) {
  if (archived) withUndo('Streak archived', (t) => t.patch('counters', id, { archivedAt: t.nowIso }));
  else run((t) => t.patch('counters', id, { archivedAt: null }));
}

export function deleteCounter(id: string) {
  withUndo('Streak deleted', (t) => {
    for (const r of t.all('counterResets')) if (r.counterId === id) t.del('counterResets', r.id);
    t.del('counters', id);
  });
}

// ───────────── journal & notes ─────────────

export function setJournal(date: CivilDate, text: string) {
  run((t) => {
    const clean = text.slice(0, 20000);
    const cur = t.get('journal', date);
    if (!clean.trim()) {
      if (cur) t.del('journal', date);
      return;
    }
    if (cur?.text === clean) return;
    t.put('journal', { id: date, date, text: clean, updatedAt: t.nowIso });
  });
}

export function createNote(title = '', body = ''): string {
  return run((t) => {
    const n: Note = { id: uid(), title, body, pinned: false, createdAt: t.nowIso, updatedAt: t.nowIso, deletedAt: null };
    return t.put('notes', n).id;
  });
}

export function updateNote(id: string, patch: Partial<Pick<Note, 'title' | 'body' | 'pinned'>>) {
  run((t) => {
    const n = t.get('notes', id);
    if (!n) return;
    const next = { ...n, ...patch };
    if (next.title === n.title && next.body === n.body && next.pinned === n.pinned) return;
    const contentChanged = next.title !== n.title || next.body !== n.body;
    t.put('notes', { ...next, updatedAt: contentChanged ? t.nowIso : n.updatedAt });
  });
}

export function trashNote(id: string) {
  withUndo('Note moved to trash', (t) => t.patch('notes', id, { deletedAt: t.nowIso, pinned: false }));
}

export function restoreNote(id: string) {
  run((t) => t.patch('notes', id, { deletedAt: null }));
}

export function deleteNoteForever(id: string) {
  run((t) => t.del('notes', id));
}

// ───────────── year ─────────────

export function setYearPlan(year: number, patch: { word?: string; line?: string; reflection?: string }) {
  run((t) => {
    const cur = t.get('yearPlans', String(year)) ?? { id: String(year), year, word: '', line: '', reflection: '', updatedAt: t.nowIso };
    t.put('yearPlans', { ...cur, ...patch, updatedAt: t.nowIso });
  });
}

export function setRating(year: number, area: LifeArea, value: number | null) {
  run((t) => {
    const id = `${year}@${area}`;
    if (value === null) t.del('ratings', id);
    else t.put('ratings', { id, year, area, value: Math.max(1, Math.min(10, Math.round(value))), updatedAt: t.nowIso });
  });
}

export function addGoal(year: number, input: { title: string; description?: string; area?: LifeArea | null; steps?: string[] }): string {
  return run((t) => {
    const order = Math.max(0, ...t.all('goals').filter((g) => g.year === year).map((g) => g.order)) + 1;
    const g: Goal = { id: uid(), year, title: input.title.trim().slice(0, 300), description: input.description ?? '', area: input.area ?? null, order, done: false, completedAt: null, createdAt: t.nowIso };
    t.put('goals', g);
    (input.steps ?? []).filter((s) => s.trim()).forEach((s, i) => t.put('goalSteps', { id: uid(), goalId: g.id, title: s.trim().slice(0, 300), done: false, doneAt: null, order: i + 1 }));
    return g.id;
  });
}

export function updateGoal(id: string, patch: Partial<Pick<Goal, 'title' | 'description' | 'area' | 'done'>>) {
  run((t) => {
    const g = t.get('goals', id);
    if (!g) return;
    const next = { ...g, ...patch };
    if (patch.done !== undefined) next.completedAt = patch.done ? t.nowIso : null;
    t.put('goals', next);
  });
}

export function deleteGoal(id: string) {
  withUndo('Goal deleted', (t) => {
    for (const s of t.all('goalSteps')) if (s.goalId === id) t.del('goalSteps', s.id);
    t.del('goals', id);
  });
}

export function reorderGoals(ids: string[]) {
  run((t) => ids.forEach((id, i) => t.patch('goals', id, { order: i + 1 })));
}

function syncGoalCompletion(t: Tx, goalId: string) {
  const g = t.get('goals', goalId);
  if (!g) return;
  const steps = t.all('goalSteps').filter((s) => s.goalId === goalId);
  if (!steps.length) return;
  const complete = steps.every((s) => s.done);
  if (complete && !g.completedAt) t.put('goals', { ...g, completedAt: t.nowIso });
  else if (!complete && g.completedAt) t.put('goals', { ...g, completedAt: null, done: false });
}

export function addStep(goalId: string, title: string): string | null {
  return run((t) => {
    if (!t.get('goals', goalId) || !title.trim()) return null;
    const order = Math.max(0, ...t.all('goalSteps').filter((s) => s.goalId === goalId).map((s) => s.order)) + 1;
    const s: GoalStep = { id: uid(), goalId, title: title.trim().slice(0, 300), done: false, doneAt: null, order };
    t.put('goalSteps', s);
    syncGoalCompletion(t, goalId);
    return s.id;
  });
}

export function updateStep(id: string, patch: Partial<Pick<GoalStep, 'title' | 'done'>>) {
  run((t) => {
    const s = t.get('goalSteps', id);
    if (!s) return;
    const next = { ...s, ...patch };
    if (patch.done !== undefined) next.doneAt = patch.done ? t.nowIso : null;
    t.put('goalSteps', next);
    syncGoalCompletion(t, s.goalId);
  });
}

export function deleteStep(id: string) {
  run((t) => {
    const s = t.get('goalSteps', id);
    if (!s) return;
    t.del('goalSteps', id);
    syncGoalCompletion(t, s.goalId);
  });
}

export function reorderSteps(ids: string[]) {
  run((t) => ids.forEach((id, i) => t.patch('goalSteps', id, { order: i + 1 })));
}

// re-export for callers that only need rule checks
export { ruleMatches };
