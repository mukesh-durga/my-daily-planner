import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as actions from '../../src/data/actions';
import type { MemoryRepository } from '../../src/data/memoryRepository';
import type { PlannerStore } from '../../src/data/store';
import { toastStore } from '../../src/data/toast';
import { daysToNewYear, zoned } from '../../src/domain/dates';
import { parseDraft, type ParseContext } from '../../src/domain/parser';
import { findOccurrence, occurrencesInRange, occurrencesOn } from '../../src/domain/recurrence';
import {
  activeHabits, activityByDay, bookPages, counterDays, dayScore, goalProgress, habitDone, habitDue, habitStreak, moveEntriesOn,
  moveOn, pagesOn, prioritiesOn, resolvePriority, sleepMean, sleepOn, sleepWeek, targetFor, waterOn, wheelStats,
} from '../../src/domain/stats';
import type { Db, Recurrence, Task } from '../../src/domain/types';
import { clearToasts, dateRange, makeStore, NY, TODAY, undoLastToast } from './helpers';

// Fixture clock: Tue 2026-12-15 13:27 America/New_York
const ctx: ParseContext = { today: TODAY, nowMinutes: 13 * 60 + 27, mode: 'capture', weekStart: 1 };
const DAILY: Recurrence = { freq: 'daily', interval: 1 };

let store: PlannerStore;
let repo: MemoryRepository;
let setClock: (iso: string) => void;

const db = (): Db => store.db;
const tasks = (): Task[] => Object.values(db().tasks);
const listItems = (): Task[] => tasks().filter((t) => !t.date).sort((a, b) => a.order - b.order);
const taskByTitle = (title: string): Task => {
  const t = tasks().find((x) => x.title === title);
  if (!t) throw new Error(`no task titled ${title}`);
  return t;
};
const today = () => actions.todayOf({ now: store.now(), db: db() });
const snapshot = () => structuredClone(db());
const walkSeries = (start = '2026-12-10') => actions.addTask({ title: 'Walk', date: start, time: '18:00', durationMin: 30, rrule: DAILY });
const timesIn = (from: string, to: string, taskId?: string) =>
  occurrencesInRange(db(), from, to).filter((o) => !taskId || o.taskId === taskId).map((o) => `${o.date} ${o.time}`);

beforeEach(async () => {
  ({ store, repo, setClock } = await makeStore());
});

afterEach(async () => {
  await store.flush();
  clearToasts();
  store.dispose();
});

describe('setup', () => {
  it('the fixture clock is Tue Dec 15 2026, 1:27pm in New York', () => {
    expect(db().settings.main.timeZone).toBe(NY);
    expect(today()).toBe(TODAY);
    expect(zoned(store.now(), NY)).toMatchObject({ time: '13:27', minutes: 807 });
    expect(actions.getStore()).toBe(store);
  });
  it('uid() gives distinct 20-character ids that are valid record ids', () => {
    const ids = new Set(Array.from({ length: 200 }, () => actions.uid()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{20}$/);
  });
});

describe('capture → list → calendar → done → reopen → reschedule', () => {
  it('moves one item through the whole workflow without duplicates or broken links', async () => {
    const items = parseDraft('dentist tue 4pm\ngym every mon wed fri 7am\nbuy flowers', ctx);
    expect(items).toHaveLength(3);
    const before = snapshot();
    await store.flush();
    const commits = repo.commits;

    // ── capture: one atomic batch
    const res = actions.addParsedBatch(items);
    expect(res).not.toBeNull();
    await store.flush();
    expect(repo.commits - commits).toBe(1);
    expect(tasks()).toHaveLength(3);
    expect(res!.ids).toHaveLength(3);
    expect(res!.ids.map((id) => db().tasks[id].title)).toEqual(['Dentist', 'Gym', 'Buy flowers']);
    expect(db().tasks[res!.ids[0]]).toMatchObject({ date: TODAY, time: '16:00', rrule: null, source: 'dentist tue 4pm' });
    expect(db().tasks[res!.ids[1]]).toMatchObject({ date: '2026-12-16', time: '07:00', rrule: { freq: 'weekly', byDay: [1, 3, 5] } });
    expect(db().tasks[res!.ids[2]]).toMatchObject({ date: null, time: null, rrule: null, source: 'buy flowers' });
    expect(listItems().map((t) => t.title)).toEqual(['Buy flowers']);
    expect(occurrencesOn(db(), TODAY).map((o) => o.title)).toEqual(['Dentist']);
    expect(timesIn('2026-12-14', '2026-12-20', res!.ids[1])).toEqual(['2026-12-16 07:00', '2026-12-18 07:00']);

    // ── rapid double submit of the same batch creates nothing
    expect(actions.addParsedBatch(items)).toBeNull();
    expect(tasks()).toHaveLength(3);

    // ── batch undo removes all three and nothing else
    actions.undoOps(res!.inverse);
    expect(db()).toEqual(before);
    expect(tasks()).toEqual([]);
    expect(actions.addParsedBatch(items)).toBeNull(); // still inside the double-submit window

    // carry on with the same two kinds of item, created one by one
    const flowers = actions.addTask({ title: 'Buy flowers', date: null, time: null, durationMin: null, rrule: null });
    const dentist = actions.addTask({ title: 'Dentist', date: TODAY, time: '16:00', durationMin: null, rrule: null });
    expect(tasks()).toHaveLength(2);

    // ── list → calendar: the SAME record moves into the plan
    actions.scheduleTask(flowers, TODAY, '17:00');
    expect(tasks()).toHaveLength(2);
    expect(listItems()).toEqual([]);
    expect(occurrencesOn(db(), TODAY).map((o) => [o.taskId, o.time])).toEqual([[dentist, '16:00'], [flowers, '17:00']]);
    expect(db().tasks[flowers]).toMatchObject({ id: flowers, date: TODAY, time: '17:00' });

    // ── calendar → list
    actions.unscheduleTask(flowers);
    expect(db().tasks[flowers]).toMatchObject({ date: null, time: null, durationMin: null });
    expect(listItems().map((t) => t.id)).toEqual([flowers]);
    expect(occurrencesOn(db(), TODAY).map((o) => o.taskId)).toEqual([dentist]);
    expect(tasks()).toHaveLength(2);

    // ── back on the calendar, pinned to Top 3: a link, not a copy
    actions.scheduleTask(flowers, TODAY, '17:00', 30);
    expect(actions.addPriority(TODAY, { taskId: flowers, occ: 'once', title: 'Buy flowers' })).toBe(true);
    expect(tasks()).toHaveLength(2);
    const [pri] = prioritiesOn(db(), TODAY);
    expect(pri).toMatchObject({ taskId: flowers, occ: 'once', done: false });
    expect(resolvePriority(db(), pri)).toMatchObject({ title: 'Buy flowers', done: false });

    // ── done from the Top 3 card completes the shared task everywhere
    actions.togglePriority(pri.id);
    const occ = occurrencesOn(db(), TODAY).find((o) => o.taskId === flowers)!;
    expect(occ.done).toBe(true);
    expect(resolvePriority(db(), prioritiesOn(db(), TODAY)[0]).done).toBe(true);
    expect(db().completions[`${flowers}@once`]).toMatchObject({ taskId: flowers, occ: 'once', day: TODAY });
    expect(Object.keys(db().completions)).toHaveLength(1);
    expect(db().priorities[pri.id].done).toBe(false); // the flag on a linked priority is not the source of truth

    // ── reopen from the Top 3 card
    actions.togglePriority(pri.id);
    expect(occurrencesOn(db(), TODAY).find((o) => o.taskId === flowers)!.done).toBe(false);
    expect(resolvePriority(db(), db().priorities[pri.id]).done).toBe(false);
    expect(db().completions).toEqual({});

    // ── done from the plan shows in the Top 3 as well
    actions.toggleOccurrence(occurrencesOn(db(), TODAY).find((o) => o.taskId === flowers)!);
    expect(resolvePriority(db(), db().priorities[pri.id]).done).toBe(true);

    // ── reschedule the finished item: same record, completion follows it
    actions.scheduleTask(flowers, '2026-12-17', '09:00');
    expect(tasks()).toHaveLength(2);
    expect(occurrencesOn(db(), TODAY).map((o) => o.taskId)).toEqual([dentist]);
    expect(occurrencesOn(db(), '2026-12-17')[0]).toMatchObject({ taskId: flowers, time: '09:00', done: true });
    expect(db().completions[`${flowers}@once`].day).toBe('2026-12-17');
    expect(resolvePriority(db(), db().priorities[pri.id])).toMatchObject({ done: true, title: 'Buy flowers' });
    expect(Object.keys(db().priorities)).toHaveLength(1);

    // everything above reached storage
    await store.flush();
    expect(store.getState()).toMatchObject({ save: 'saved', pending: 0 });
    expect([...repo.rows.values()].filter((r) => r.c === 'tasks')).toHaveLength(2);
  });

  it('addParsedBatch can clear the capture draft in the same commit, and the undo restores it', async () => {
    actions.updateSettings({ captureDraft: 'call Mom sat 10am\nwater plants' });
    await store.flush();
    const commits = repo.commits;
    const before = snapshot();
    const res = actions.addParsedBatch(parseDraft(db().settings.main.captureDraft, ctx), { captureDraft: '' });
    await store.flush();
    expect(repo.commits - commits).toBe(1);
    expect(db().settings.main.captureDraft).toBe('');
    expect(tasks().map((t) => t.title).sort()).toEqual(['Call Mom', 'Water plants']);
    expect(taskByTitle('Call Mom')).toMatchObject({ date: '2026-12-19', time: '10:00' });
    actions.undoOps(res!.inverse);
    expect(db()).toEqual(before);
    expect(db().settings.main.captureDraft).toBe('call Mom sat 10am\nwater plants');
  });

  it('a different batch right after is not mistaken for a double submit', () => {
    expect(actions.addParsedBatch(parseDraft('alpha', ctx))).not.toBeNull();
    expect(actions.addParsedBatch(parseDraft('beta', ctx))).not.toBeNull();
    expect(actions.addParsedBatch(parseDraft('beta', ctx))).toBeNull();
    expect(tasks().map((t) => t.title).sort()).toEqual(['Alpha', 'Beta']);
  });

  it('batch items keep their order in The List', () => {
    actions.addTask({ title: 'Existing', date: null, time: null, durationMin: null, rrule: null });
    actions.addParsedBatch(parseDraft('one thing\nsecond thing\nthird thing', ctx));
    expect(listItems().map((t) => t.title)).toEqual(['Existing', 'One thing', 'Second thing', 'Third thing']);
    const ids = listItems().map((t) => t.id);
    actions.reorderList([ids[3], ids[0], ids[2], ids[1]]);
    expect(listItems().map((t) => t.title)).toEqual(['Third thing', 'Existing', 'Second thing', 'One thing']);
  });
});

describe('single tasks', () => {
  it('addTask normalises list items: no time, duration or repeat without a date', () => {
    const id = actions.addTask({ title: '  Buy milk  ', date: null, time: '09:00', durationMin: 30, rrule: DAILY });
    expect(db().tasks[id]).toMatchObject({ title: 'Buy milk', date: null, time: null, durationMin: null, rrule: null });
    const untimed = actions.addTask({ title: 'All day', date: TODAY, time: null, durationMin: 45, rrule: null });
    expect(db().tasks[untimed]).toMatchObject({ date: TODAY, time: null, durationMin: null });
  });
  it('ticking a list item counts toward today in the user’s zone, not the UTC date', () => {
    const id = actions.addTask({ title: 'Late errand', date: null, time: null, durationMin: null, rrule: null });
    setClock('2026-12-16T03:00:00Z'); // 10pm on Dec 15 in New York
    actions.toggleDone(id, 'once');
    expect(db().completions[`${id}@once`].day).toBe('2026-12-15');
    expect(findOccurrence(db(), id, 'once')?.done).toBe(true);
    expect(activityByDay(db()).has('2026-12-15')).toBe(true);
    actions.toggleDone(id, 'once');
    expect(db().completions).toEqual({});
  });
  it('toggleDone on an unknown task does nothing', () => {
    actions.toggleDone('missing', 'once');
    expect(db().completions).toEqual({});
  });
  it('rescheduling a completed single task moves its completion day', () => {
    const id = actions.addTask({ title: 'Dentist', date: TODAY, time: '16:00', durationMin: null, rrule: null });
    actions.toggleOccurrence(occurrencesOn(db(), TODAY)[0]);
    expect(db().completions[`${id}@once`].day).toBe(TODAY);
    actions.moveOccurrence({ taskId: id, occ: 'once' }, '2026-12-18', '15:00');
    expect(db().completions[`${id}@once`].day).toBe('2026-12-18');
    expect(occurrencesOn(db(), TODAY)).toEqual([]);
    expect(occurrencesOn(db(), '2026-12-18')[0]).toMatchObject({ taskId: id, time: '15:00', done: true });
    expect([...activityByDay(db()).keys()]).toEqual(['2026-12-18']);
    expect(dayScore(db(), '2026-12-18').parts[0]).toMatchObject({ key: 'plan', value: 1, total: 1 });
  });
  it('updateTask edits fields and clears schedule details when the date is removed', () => {
    const id = actions.addTask({ title: 'Call', date: TODAY, time: '10:00', durationMin: 30, rrule: null });
    actions.updateTask(id, { title: '  Call the bank ', notes: 'ask about fees' });
    expect(db().tasks[id]).toMatchObject({ title: 'Call the bank', notes: 'ask about fees', time: '10:00', durationMin: 30 });
    actions.updateTask(id, { title: '   ' }); // blank titles are ignored
    expect(db().tasks[id].title).toBe('Call the bank');
    actions.updateTask(id, { time: null });
    expect(db().tasks[id]).toMatchObject({ time: null, durationMin: null });
    actions.updateTask(id, { date: null });
    expect(db().tasks[id]).toMatchObject({ date: null, time: null, durationMin: null, rrule: null });
  });
  it('resizeOccurrence clamps to at least 15 minutes and at most a day', () => {
    const id = actions.addTask({ title: 'Call', date: TODAY, time: '10:00', durationMin: 30, rrule: null });
    actions.resizeOccurrence({ taskId: id, occ: 'once' }, 5);
    expect(db().tasks[id].durationMin).toBe(15);
    actions.resizeOccurrence({ taskId: id, occ: 'once' }, 47.4);
    expect(db().tasks[id].durationMin).toBe(47);
    actions.resizeOccurrence({ taskId: id, occ: 'once' }, 5000);
    expect(db().tasks[id].durationMin).toBe(1440);
  });
  it('moveOverdueToToday moves the same records and is undoable', () => {
    const a = actions.addTask({ title: 'A', date: '2026-12-12', time: '09:00', durationMin: null, rrule: null });
    const b = actions.addTask({ title: 'B', date: '2026-12-14', time: null, durationMin: null, rrule: null });
    actions.moveOverdueToToday([a, b], TODAY);
    expect(occurrencesOn(db(), TODAY).map((o) => [o.taskId, o.time])).toEqual([[b, null], [a, '09:00']]);
    expect(tasks()).toHaveLength(2);
    undoLastToast();
    expect(db().tasks[a].date).toBe('2026-12-12');
    expect(db().tasks[b].date).toBe('2026-12-14');
  });
  it('deleting a task removes its completions, exceptions and linked priorities; Undo restores all of them', () => {
    const id = walkSeries();
    const other = actions.addTask({ title: 'Other', date: TODAY, time: '08:00', durationMin: null, rrule: null });
    actions.editOccurrence({ taskId: id, occ: '2026-12-16' }, { time: '19:00' }, 'one');
    actions.toggleDone(id, '2026-12-14', '2026-12-14');
    actions.toggleDone(id, TODAY, TODAY);
    actions.toggleDone(other, 'once');
    actions.addPriority(TODAY, { taskId: id, occ: TODAY, title: 'Walk' });
    actions.addPriority(TODAY, { title: 'Standalone' });
    const before = snapshot();
    expect([Object.keys(before.exceptions).length, Object.keys(before.completions).length, Object.keys(before.priorities).length]).toEqual([1, 3, 2]);

    actions.deleteTask(id);
    expect(db().tasks[id]).toBeUndefined();
    expect(db().exceptions).toEqual({});
    expect(Object.keys(db().completions)).toEqual([`${other}@once`]);
    expect(prioritiesOn(db(), TODAY).map((p) => p.title)).toEqual(['Standalone']);
    expect(db().tasks[other]).toBeDefined();
    expect(toastStore.get().at(-1)).toMatchObject({ message: 'Task deleted', actionLabel: 'Undo' });

    undoLastToast();
    expect(db()).toEqual(before);
    expect(occurrencesOn(db(), '2026-12-16').find((o) => o.taskId === id)?.time).toBe('19:00');
  });
  it('unscheduleTask leaves a repeating series alone', () => {
    const id = walkSeries();
    actions.unscheduleTask(id);
    expect(db().tasks[id]).toMatchObject({ date: '2026-12-10', rrule: DAILY });
  });
});

describe('Top 3 priorities', () => {
  it('a 4th priority is refused', () => {
    expect(actions.addPriority(TODAY, { title: 'One' })).toBe(true);
    expect(actions.addPriority(TODAY, { title: 'Two' })).toBe(true);
    expect(actions.addPriority(TODAY, { title: 'Three' })).toBe(true);
    expect(actions.addPriority(TODAY, { title: 'Four' })).toBe(false);
    expect(prioritiesOn(db(), TODAY).map((p) => p.title)).toEqual(['One', 'Two', 'Three']);
    // the limit is per day
    expect(actions.addPriority('2026-12-16', { title: 'Tomorrow' })).toBe(true);
    expect(actions.MAX_PRIORITIES).toBe(3);
  });
  it('a linked task cannot be pinned twice, and a blank title is refused', () => {
    const id = actions.addTask({ title: 'Call the bank', date: TODAY, time: '10:00', durationMin: null, rrule: null });
    expect(actions.addPriority(TODAY, { taskId: id, occ: 'once', title: 'Call the bank' })).toBe(true);
    expect(actions.addPriority(TODAY, { taskId: id, occ: 'once', title: 'Call the bank' })).toBe(false);
    expect(actions.addPriority(TODAY, { title: '   ' })).toBe(false);
    expect(prioritiesOn(db(), TODAY)).toHaveLength(1);
    expect(tasks()).toHaveLength(1);
  });
  it('renaming a linked priority renames the task itself', () => {
    const id = actions.addTask({ title: 'Call the bank', date: TODAY, time: '10:00', durationMin: null, rrule: null });
    actions.addPriority(TODAY, { taskId: id, occ: 'once', title: 'Call the bank' });
    const [p] = prioritiesOn(db(), TODAY);
    actions.renamePriority(p.id, '  Call the bank about fees ');
    expect(db().tasks[id].title).toBe('Call the bank about fees');
    expect(occurrencesOn(db(), TODAY)[0].title).toBe('Call the bank about fees');
    expect(resolvePriority(db(), db().priorities[p.id]).title).toBe('Call the bank about fees');
    actions.renamePriority(p.id, '  '); // ignored
    expect(db().tasks[id].title).toBe('Call the bank about fees');
  });
  it('standalone priorities keep their own done flag and create no task or completion', () => {
    actions.addPriority(TODAY, { title: 'Finish the proposal' });
    const [p] = prioritiesOn(db(), TODAY);
    actions.togglePriority(p.id);
    expect(db().priorities[p.id]).toMatchObject({ done: true, taskId: null });
    expect(db().priorities[p.id].doneAt).toBe(store.now().toISOString());
    expect(resolvePriority(db(), db().priorities[p.id])).toMatchObject({ done: true, linked: null });
    expect(tasks()).toEqual([]);
    expect(db().completions).toEqual({});
    actions.togglePriority(p.id);
    expect(db().priorities[p.id]).toMatchObject({ done: false, doneAt: null });
    actions.renamePriority(p.id, 'Finish the proposal today');
    expect(db().priorities[p.id].title).toBe('Finish the proposal today');
  });
  it('a priority linked to one occurrence of a series completes only that occurrence', () => {
    const id = walkSeries();
    actions.addPriority(TODAY, { taskId: id, occ: TODAY, title: 'Walk' });
    const [p] = prioritiesOn(db(), TODAY);
    actions.togglePriority(p.id);
    expect(db().completions[`${id}@${TODAY}`]).toMatchObject({ occ: TODAY, day: TODAY });
    expect(occurrencesInRange(db(), '2026-12-14', '2026-12-16').map((o) => o.done)).toEqual([false, true, false]);
    expect(resolvePriority(db(), p).done).toBe(true);
  });
  it('reorder and remove (with Undo)', () => {
    actions.addPriority(TODAY, { title: 'One' });
    actions.addPriority(TODAY, { title: 'Two' });
    actions.addPriority(TODAY, { title: 'Three' });
    const ids = prioritiesOn(db(), TODAY).map((p) => p.id);
    actions.reorderPriorities([ids[2], ids[0], ids[1]]);
    expect(prioritiesOn(db(), TODAY).map((p) => p.title)).toEqual(['Three', 'One', 'Two']);
    actions.removePriority(ids[0]);
    expect(prioritiesOn(db(), TODAY).map((p) => p.title)).toEqual(['Three', 'Two']);
    undoLastToast();
    expect(prioritiesOn(db(), TODAY).map((p) => p.title)).toEqual(['Three', 'One', 'Two']);
    // after removing one there is room again
    actions.removePriority(ids[1]);
    expect(actions.addPriority(TODAY, { title: 'Four' })).toBe(true);
  });
  it('fixture Top 3 scores 1/3', () => {
    actions.addPriority(TODAY, { title: 'Finish the proposal' });
    actions.addPriority(TODAY, { title: '30 minute walk' });
    actions.addPriority(TODAY, { title: 'Call the bank' });
    actions.togglePriority(prioritiesOn(db(), TODAY)[0].id);
    expect(dayScore(db(), TODAY).parts.find((p) => p.key === 'top3')).toMatchObject({ value: 1, total: 3 });
  });
});

describe('recurring series — edit', () => {
  it("scope 'one' creates an exception and leaves the other days alone", () => {
    const id = walkSeries();
    const taskBefore = db().tasks[id];
    actions.editOccurrence({ taskId: id, occ: TODAY }, { time: '19:00' }, 'one');
    expect(db().exceptions[`${id}@${TODAY}`]).toMatchObject({ taskId: id, origDate: TODAY, cancelled: false, time: '19:00' });
    expect(Object.keys(db().exceptions)).toHaveLength(1);
    expect(db().tasks[id]).toEqual(taskBefore);
    expect(tasks()).toHaveLength(1);
    expect(timesIn('2026-12-14', '2026-12-16')).toEqual(['2026-12-14 18:00', '2026-12-15 19:00', '2026-12-16 18:00']);
    // a second edit of the same occurrence updates the same exception
    actions.editOccurrence({ taskId: id, occ: TODAY }, { title: 'Long walk', durationMin: 60 }, 'one');
    expect(Object.keys(db().exceptions)).toHaveLength(1);
    expect(occurrencesOn(db(), TODAY)[0]).toMatchObject({ title: 'Long walk', time: '19:00', durationMin: 60, occ: TODAY });
    expect(occurrencesOn(db(), '2026-12-16')[0]).toMatchObject({ title: 'Walk', time: '18:00', durationMin: 30 });
  });
  it('moveOccurrence moves one occurrence to another date; its completion follows', () => {
    const id = walkSeries();
    actions.toggleDone(id, '2026-12-16', '2026-12-16');
    actions.moveOccurrence({ taskId: id, occ: '2026-12-16' }, '2026-12-18', '08:00');
    expect(occurrencesOn(db(), '2026-12-16')).toEqual([]);
    expect(occurrencesOn(db(), '2026-12-18').map((o) => [o.occ, o.time, o.done, o.moved])).toEqual([
      ['2026-12-16', '08:00', true, true],
      ['2026-12-18', '18:00', false, false],
    ]);
    expect(db().completions[`${id}@2026-12-16`]).toMatchObject({ occ: '2026-12-16', day: '2026-12-18' });
    expect(occurrencesInRange(db(), '2026-12-10', '2026-12-20')).toHaveLength(11);
    expect(tasks()).toHaveLength(1);
    // ticking the moved occurrence off and on keeps using the original key
    const moved = occurrencesOn(db(), '2026-12-18')[0];
    actions.toggleOccurrence(moved);
    expect(db().completions).toEqual({});
    actions.toggleOccurrence({ ...moved, done: false });
    expect(db().completions[`${id}@2026-12-16`].day).toBe('2026-12-18');
    // and it can be moved back
    actions.moveOccurrence({ taskId: id, occ: '2026-12-16' }, '2026-12-16', '18:00');
    expect(occurrencesOn(db(), '2026-12-16').map((o) => o.time)).toEqual(['18:00']);
    expect(occurrencesOn(db(), '2026-12-18')).toHaveLength(1);
  });
  it('resizeOccurrence on a series changes one day only and clamps to ≥ 15', () => {
    const id = walkSeries();
    actions.resizeOccurrence({ taskId: id, occ: TODAY }, 3);
    expect(occurrencesOn(db(), TODAY)[0].durationMin).toBe(15);
    actions.resizeOccurrence({ taskId: id, occ: TODAY }, 75);
    expect(occurrencesOn(db(), TODAY)[0]).toMatchObject({ durationMin: 75, time: '18:00' });
    expect(occurrencesOn(db(), '2026-12-16')[0].durationMin).toBe(30);
    expect(db().tasks[id].durationMin).toBe(30);
  });
  it("scope 'following' splits the series and carries later exceptions, completions and priorities", () => {
    const id = walkSeries('2026-12-10');
    actions.toggleDone(id, '2026-12-11', '2026-12-11'); // earlier completion
    actions.toggleDone(id, '2026-12-16', '2026-12-16'); // later completion
    actions.editOccurrence({ taskId: id, occ: '2026-12-12' }, { time: '07:00' }, 'one'); // earlier exception
    actions.moveOccurrence({ taskId: id, occ: '2026-12-17' }, '2026-12-19', '20:00'); // later, moved
    actions.deleteOccurrence({ taskId: id, occ: '2026-12-18' }, 'one'); // later, cancelled
    actions.addPriority('2026-12-16', { taskId: id, occ: '2026-12-16', title: 'Walk' });
    const total = occurrencesInRange(db(), '2026-12-10', '2026-12-20').length;
    expect(total).toBe(10);

    actions.editOccurrence({ taskId: id, occ: TODAY }, { time: '06:00' }, 'following');

    expect(tasks()).toHaveLength(2);
    const head = db().tasks[id];
    const tail = tasks().find((t) => t.id !== id)!;
    // the old series ends the day before, unchanged otherwise
    expect(head).toMatchObject({ date: '2026-12-10', time: '18:00', rrule: { freq: 'daily', interval: 1, until: '2026-12-14' } });
    // the new one continues from the edited occurrence with the new time
    expect(tail).toMatchObject({ title: 'Walk', date: TODAY, time: '06:00', durationMin: 30 });
    expect(tail.rrule).toMatchObject({ freq: 'daily', interval: 1 });
    expect(tail.rrule!.until ?? null).toBeNull();

    expect(timesIn('2026-12-10', '2026-12-14')).toEqual(['2026-12-10 18:00', '2026-12-11 18:00', '2026-12-12 07:00', '2026-12-13 18:00', '2026-12-14 18:00']);
    const later = occurrencesInRange(db(), TODAY, '2026-12-20');
    expect(later.every((o) => o.taskId === tail.id)).toBe(true);
    expect(later.map((o) => [o.occ, o.date, o.time])).toEqual([
      ['2026-12-15', '2026-12-15', '06:00'],
      ['2026-12-16', '2026-12-16', '06:00'],
      ['2026-12-17', '2026-12-19', '06:00'], // still moved to the 19th, now at the new series time
      ['2026-12-19', '2026-12-19', '06:00'],
      ['2026-12-20', '2026-12-20', '06:00'],
    ]);
    expect(occurrencesInRange(db(), '2026-12-10', '2026-12-20')).toHaveLength(total); // nothing appeared or vanished

    // completions: earlier stay with the old series, later ones are carried over
    expect(Object.keys(db().completions).sort()).toEqual([`${id}@2026-12-11`, `${tail.id}@2026-12-16`].sort());
    expect(occurrencesOn(db(), '2026-12-11')[0].done).toBe(true);
    expect(occurrencesOn(db(), '2026-12-16')[0].done).toBe(true);
    // exceptions: earlier stays, later ones are re-keyed to the new series
    expect(Object.keys(db().exceptions).sort()).toEqual([`${id}@2026-12-12`, `${tail.id}@2026-12-17`, `${tail.id}@2026-12-18`].sort());
    expect(db().exceptions[`${tail.id}@2026-12-18`].cancelled).toBe(true);
    // the linked priority follows its occurrence
    const [p] = prioritiesOn(db(), '2026-12-16');
    expect(p).toMatchObject({ taskId: tail.id, occ: '2026-12-16' });
    expect(resolvePriority(db(), p).done).toBe(true);
  });
  it("scope 'following' on the first occurrence edits the whole series without splitting", () => {
    const id = walkSeries('2026-12-10');
    actions.editOccurrence({ taskId: id, occ: '2026-12-10' }, { time: '06:00' }, 'following');
    expect(tasks()).toHaveLength(1);
    expect(db().tasks[id]).toMatchObject({ time: '06:00', date: '2026-12-10' });
    expect(db().tasks[id].rrule?.until ?? null).toBeNull();
  });
  it("scope 'all' changes every occurrence and keeps completions", () => {
    const id = walkSeries('2026-12-10');
    actions.toggleDone(id, '2026-12-11', '2026-12-11');
    actions.toggleDone(id, TODAY, TODAY);
    actions.editOccurrence({ taskId: id, occ: '2026-12-13' }, { time: '20:00' }, 'one');
    const completions = snapshot().completions;

    actions.editOccurrence({ taskId: id, occ: TODAY }, { time: '07:00', title: 'Morning walk', durationMin: 45 }, 'all');

    expect(tasks()).toHaveLength(1);
    expect(db().tasks[id]).toMatchObject({ id, title: 'Morning walk', time: '07:00', durationMin: 45, date: '2026-12-10', rrule: DAILY });
    const occs = occurrencesInRange(db(), '2026-12-10', '2026-12-20');
    expect(occs).toHaveLength(11);
    expect(occs.every((o) => o.time === '07:00' && o.title === 'Morning walk' && o.durationMin === 45)).toBe(true); // including the old per-day override
    expect(db().completions).toEqual(completions);
    expect(occs.filter((o) => o.done).map((o) => o.date)).toEqual(['2026-12-11', TODAY]);
  });
  it("scope 'all' can change the repeat rule while keeping an existing end date", () => {
    const id = actions.addTask({ title: 'Gym', date: '2026-12-14', time: '07:00', durationMin: 60, rrule: { freq: 'weekly', interval: 1, byDay: [1, 3, 5], until: '2026-12-31' } });
    actions.editOccurrence({ taskId: id, occ: '2026-12-16' }, { rrule: { freq: 'weekly', interval: 1, byDay: [2, 4] } }, 'all');
    expect(db().tasks[id].rrule).toEqual({ freq: 'weekly', interval: 1, byDay: [2, 4], until: '2026-12-31' });
    expect(timesIn('2026-12-14', '2026-12-20')).toEqual(['2026-12-15 07:00', '2026-12-17 07:00']);
  });
  it("scope 'following' with a new date moves the edited occurrence AND the weekday pattern (weekly rule with explicit days)", () => {
    // "every thu" from Dec 10; move Thu Dec 17 and everything after it to Fridays
    const id = actions.addTask({ title: 'Review', date: '2026-12-10', time: '10:00', durationMin: null, rrule: { freq: 'weekly', interval: 1, byDay: [4] } });
    actions.editOccurrence({ taskId: id, occ: '2026-12-17' }, { date: '2026-12-18' }, 'following');
    expect(timesIn('2026-12-10', '2026-12-31')).toEqual(['2026-12-10 10:00', '2026-12-18 10:00', '2026-12-25 10:00']);
    const tail = tasks().find((t) => t.id !== id)!;
    expect(tail).toMatchObject({ date: '2026-12-18', rrule: { freq: 'weekly', interval: 1, byDay: [5] } });
    expect(db().tasks[id].rrule).toEqual({ freq: 'weekly', interval: 1, byDay: [4], until: '2026-12-16' });
  });
  it('only the edited weekday shifts in a multi-day pattern; an explicit new rule wins', () => {
    const id = actions.addTask({ title: 'Gym', date: '2026-12-14', time: '07:00', durationMin: 60, rrule: { freq: 'weekly', interval: 1, byDay: [1, 3, 5] } });
    // first occurrence (Mon Dec 14) → Tue Dec 15, whole series
    actions.editOccurrence({ taskId: id, occ: '2026-12-14' }, { date: '2026-12-15' }, 'all');
    expect(db().tasks[id]).toMatchObject({ date: '2026-12-15', rrule: { byDay: [2, 3, 5] } });
    expect(timesIn('2026-12-14', '2026-12-22')).toEqual(['2026-12-15 07:00', '2026-12-16 07:00', '2026-12-18 07:00', '2026-12-22 07:00']);
    // moving onto a weekday that is already in the pattern does not duplicate it
    actions.editOccurrence({ taskId: id, occ: '2026-12-15' }, { date: '2026-12-16' }, 'all');
    expect(db().tasks[id].rrule!.byDay).toEqual([3, 5]);
    // when the caller supplies a rule, that rule is used as given
    actions.editOccurrence({ taskId: id, occ: '2026-12-16' }, { date: '2026-12-17', rrule: { freq: 'weekly', interval: 1, byDay: [4, 6] } }, 'all');
    expect(db().tasks[id]).toMatchObject({ date: '2026-12-17', rrule: { byDay: [4, 6] } });
  });
  it('a same-weekday move, a daily rule and a weekly rule without explicit days keep their rule', () => {
    const weekly = actions.addTask({ title: 'Call', date: '2026-12-10', time: '10:00', durationMin: null, rrule: { freq: 'weekly', interval: 1 } });
    actions.editOccurrence({ taskId: weekly, occ: '2026-12-10' }, { date: '2026-12-11' }, 'all');
    expect(db().tasks[weekly]).toMatchObject({ date: '2026-12-11', rrule: { freq: 'weekly', interval: 1 } });
    expect(timesIn('2026-12-10', '2026-12-20', weekly)).toEqual(['2026-12-11 10:00', '2026-12-18 10:00']);
    const thu = actions.addTask({ title: 'Thu', date: '2026-12-10', time: '11:00', durationMin: null, rrule: { freq: 'weekly', interval: 1, byDay: [4] } });
    actions.editOccurrence({ taskId: thu, occ: '2026-12-10' }, { date: '2026-12-17' }, 'all');
    expect(db().tasks[thu]).toMatchObject({ date: '2026-12-17', rrule: { byDay: [4] } });
    const daily = walkSeries('2026-12-10');
    actions.editOccurrence({ taskId: daily, occ: '2026-12-10' }, { date: '2026-12-12' }, 'all');
    expect(db().tasks[daily]).toMatchObject({ date: '2026-12-12', rrule: DAILY });
  });
  it('an over-long title is clipped to 300 characters instead of throwing (single, one occurrence, whole series)', () => {
    const long = 'y'.repeat(400);
    const single = actions.addTask({ title: 'Single', date: TODAY, time: '10:00', durationMin: null, rrule: null });
    expect(() => actions.editOccurrence({ taskId: single, occ: 'once' }, { title: long })).not.toThrow();
    expect(db().tasks[single].title).toBe('y'.repeat(300));
    const series = walkSeries();
    expect(() => actions.editOccurrence({ taskId: series, occ: TODAY }, { title: long }, 'one')).not.toThrow();
    expect(occurrencesOn(db(), TODAY).find((o) => o.taskId === series)!.title).toHaveLength(300);
    expect(() => actions.editOccurrence({ taskId: series, occ: TODAY }, { title: long }, 'all')).not.toThrow();
    expect(db().tasks[series].title).toHaveLength(300);
  });
  // KNOWN ISSUE (reported, not fixed: needs a rule anchor such as byMonthDay in the schema).
  // Splitting a "monthly on the 31st" series at a clamped occurrence (Feb 28) re-anchors the
  // rest of the series on the 28th. `it.fails` keeps the intended behaviour on record.
  it.fails("KNOWN ISSUE: 'following' on a clamped monthly occurrence should keep the 31st as the anchor", () => {
    const id = actions.addTask({ title: 'Rent', date: '2026-01-31', time: null, durationMin: null, rrule: { freq: 'monthly', interval: 1 } });
    actions.editOccurrence({ taskId: id, occ: '2026-02-28' }, { title: 'Rent (new landlord)' }, 'following');
    expect(occurrencesInRange(db(), '2026-01-01', '2026-05-31').map((o) => o.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
  });
});

describe('recurring series — delete (each with Undo)', () => {
  it("'one' cancels a single date and removes its completion", () => {
    const id = walkSeries();
    actions.toggleDone(id, TODAY, TODAY);
    actions.toggleDone(id, '2026-12-14', '2026-12-14');
    actions.addPriority(TODAY, { taskId: id, occ: TODAY, title: 'Walk' });
    const before = snapshot();

    actions.deleteOccurrence({ taskId: id, occ: TODAY }, 'one');
    expect(db().exceptions[`${id}@${TODAY}`]).toMatchObject({ cancelled: true, origDate: TODAY });
    expect(timesIn('2026-12-14', '2026-12-16')).toEqual(['2026-12-14 18:00', '2026-12-16 18:00']);
    expect(Object.keys(db().completions)).toEqual([`${id}@2026-12-14`]);
    expect(prioritiesOn(db(), TODAY)).toEqual([]);
    expect(db().tasks[id]).toEqual(before.tasks[id]);
    expect(toastStore.get().at(-1)?.message).toBe('Removed');

    undoLastToast();
    expect(db()).toEqual(before);
    expect(occurrencesOn(db(), TODAY)[0].done).toBe(true);
  });
  it("'following' truncates the series with `until` and removes later records only", () => {
    const id = walkSeries('2026-12-10');
    actions.toggleDone(id, '2026-12-12', '2026-12-12');
    actions.toggleDone(id, '2026-12-16', '2026-12-16');
    actions.editOccurrence({ taskId: id, occ: '2026-12-11' }, { time: '07:00' }, 'one');
    actions.editOccurrence({ taskId: id, occ: '2026-12-17' }, { time: '07:00' }, 'one');
    actions.addPriority('2026-12-16', { taskId: id, occ: '2026-12-16', title: 'Walk' });
    const before = snapshot();

    actions.deleteOccurrence({ taskId: id, occ: TODAY }, 'following');
    expect(db().tasks[id].rrule).toEqual({ freq: 'daily', interval: 1, until: '2026-12-14' });
    expect(timesIn('2026-12-01', '2027-01-31')).toEqual(['2026-12-10 18:00', '2026-12-11 07:00', '2026-12-12 18:00', '2026-12-13 18:00', '2026-12-14 18:00']);
    expect(Object.keys(db().completions)).toEqual([`${id}@2026-12-12`]);
    expect(Object.keys(db().exceptions)).toEqual([`${id}@2026-12-11`]);
    expect(db().priorities).toEqual({});
    expect(toastStore.get().at(-1)?.message).toBe('Removed this and following');

    undoLastToast();
    expect(db()).toEqual(before);
    expect(occurrencesOn(db(), '2026-12-17')[0].time).toBe('07:00');
  });
  it("'following' from the first occurrence removes the whole series", () => {
    const id = walkSeries('2026-12-10');
    actions.toggleDone(id, '2026-12-12', '2026-12-12');
    const before = snapshot();
    actions.deleteOccurrence({ taskId: id, occ: '2026-12-10' }, 'following');
    expect(db().tasks).toEqual({});
    expect(db().completions).toEqual({});
    undoLastToast();
    expect(db()).toEqual(before);
  });
  it("'all' removes the series with its exceptions and completions", () => {
    const id = walkSeries();
    const keep = actions.addTask({ title: 'Keep', date: TODAY, time: '09:00', durationMin: null, rrule: null });
    actions.toggleDone(id, TODAY, TODAY);
    actions.editOccurrence({ taskId: id, occ: '2026-12-16' }, { time: '19:00' }, 'one');
    const before = snapshot();

    actions.deleteOccurrence({ taskId: id, occ: TODAY }, 'all');
    expect(Object.keys(db().tasks)).toEqual([keep]);
    expect(db().exceptions).toEqual({});
    expect(db().completions).toEqual({});
    expect(occurrencesInRange(db(), '2026-12-01', '2026-12-31').map((o) => o.taskId)).toEqual([keep]);
    expect(toastStore.get().at(-1)?.message).toBe('Series deleted');

    undoLastToast();
    expect(db()).toEqual(before);
  });
  it('deleting a single task through deleteOccurrence removes it and is undoable', () => {
    const id = actions.addTask({ title: 'Dentist', date: TODAY, time: '16:00', durationMin: null, rrule: null });
    actions.toggleDone(id, 'once');
    const before = snapshot();
    actions.deleteOccurrence({ taskId: id, occ: 'once' });
    expect(db().tasks).toEqual({});
    expect(db().completions).toEqual({});
    undoLastToast();
    expect(db()).toEqual(before);
  });
  it('an undone delete is persisted like any other change', async () => {
    const id = walkSeries();
    actions.deleteOccurrence({ taskId: id, occ: TODAY }, 'all');
    await store.flush();
    expect([...repo.rows.values()].some((r) => r.c === 'tasks')).toBe(false);
    undoLastToast();
    await store.flush();
    expect(repo.rows.get(`tasks\u0000${id}`)?.v).toEqual(db().tasks[id]);
  });
});

describe('trackers', () => {
  it('water never goes below zero', () => {
    actions.addWater(TODAY, -1);
    expect(db().water[TODAY]).toBeUndefined();
    expect(waterOn(db(), TODAY)).toBe(0);
    actions.addWater(TODAY, 1);
    actions.addWater(TODAY, 1);
    expect(waterOn(db(), TODAY)).toBe(2);
    for (let i = 0; i < 5; i++) actions.addWater(TODAY, -1);
    expect(waterOn(db(), TODAY)).toBe(0);
    actions.addWater(TODAY, -3);
    expect(waterOn(db(), TODAY)).toBe(0);
    // other dates are independent
    actions.addWater('2026-12-14', 3);
    expect([waterOn(db(), '2026-12-14'), waterOn(db(), TODAY)]).toEqual([3, 0]);
  });
  it('water may exceed the target but the score is capped', () => {
    for (let i = 0; i < 12; i++) actions.addWater(TODAY, 1);
    expect(waterOn(db(), TODAY)).toBe(12);
    expect(dayScore(db(), TODAY).parts.find((p) => p.key === 'water')).toMatchObject({ value: 12, total: 8, fraction: 1 });
  });
  it('sleep: a missing entry is not the same as zero', () => {
    expect(sleepOn(db(), TODAY)).toBeNull();
    actions.setSleep(TODAY, 7.5);
    expect(sleepOn(db(), TODAY)).toBe(7.5);
    actions.setSleep(TODAY, 0);
    expect(sleepOn(db(), TODAY)).toBe(0);
    expect(sleepMean(sleepWeek(db(), TODAY))).toBe(0);
    actions.setSleep(TODAY, null);
    expect(db().sleep[TODAY]).toBeUndefined();
    expect(sleepOn(db(), TODAY)).toBeNull();
    expect(sleepMean(sleepWeek(db(), TODAY))).toBeNull();
    actions.setSleep(TODAY, null); // clearing twice is harmless
    expect(db().sleep).toEqual({});
  });
  it('sleep accepts quarter hours and exact values, clamped to 0..24', () => {
    actions.setSleep(TODAY, 7.25);
    expect(sleepOn(db(), TODAY)).toBe(7.25);
    actions.setSleep(TODAY, 7.1);
    expect(sleepOn(db(), TODAY)).toBe(7.1);
    actions.setSleep(TODAY, 7.3333333);
    expect(sleepOn(db(), TODAY)).toBe(7.33);
    actions.setSleep(TODAY, 30);
    expect(sleepOn(db(), TODAY)).toBe(24);
    actions.setSleep(TODAY, -2);
    expect(sleepOn(db(), TODAY)).toBe(0);
  });
  it('fixture sleep week averages 7.8', () => {
    [7.1, 7.8, 8.5, 6.6, 8.1, 9.0, 7.5].forEach((h, i) => actions.setSleep(dateRange('2026-12-09', TODAY)[i], h));
    expect(sleepMean(sleepWeek(db(), TODAY))!.toFixed(1)).toBe('7.8');
  });
  it('move keeps individual entries; Undo removes only the most recent; totals may exceed the goal', () => {
    actions.addMove(TODAY, 10);
    setClock('2026-12-15T18:28:00Z');
    actions.addMove(TODAY, 10);
    setClock('2026-12-15T18:29:00Z');
    actions.addMove(TODAY, 5);
    expect(moveEntriesOn(db(), TODAY).map((m) => m.minutes)).toEqual([10, 10, 5]);
    expect(moveOn(db(), TODAY)).toBe(25);

    actions.undoMove(TODAY);
    expect(moveEntriesOn(db(), TODAY).map((m) => m.minutes)).toEqual([10, 10]);
    expect(moveOn(db(), TODAY)).toBe(20);

    setClock('2026-12-15T18:30:00Z');
    actions.addMove(TODAY, 60);
    expect(moveOn(db(), TODAY)).toBe(80);
    expect(dayScore(db(), TODAY).parts.find((p) => p.key === 'move')).toMatchObject({ value: 80, total: 30, fraction: 1 });

    actions.undoMove(TODAY);
    actions.undoMove(TODAY);
    actions.undoMove(TODAY);
    expect(moveOn(db(), TODAY)).toBe(0);
    actions.undoMove(TODAY); // nothing left to undo
    expect(db().moves).toEqual({});
  });
  it('move ignores nonsense amounts and undo only touches the given date', () => {
    actions.addMove(TODAY, 0);
    actions.addMove(TODAY, -5);
    actions.addMove(TODAY, 2000);
    actions.addMove(TODAY, Number.NaN);
    expect(db().moves).toEqual({});
    actions.addMove('2026-12-14', 20);
    actions.addMove(TODAY, 15);
    actions.undoMove(TODAY);
    expect(moveOn(db(), '2026-12-14')).toBe(20);
    const [entry] = moveEntriesOn(db(), '2026-12-14');
    actions.deleteMove(entry.id);
    expect(db().moves).toEqual({});
  });
  it('check-in sets and clears mood and energy independently and deletes the empty row', () => {
    actions.setCheckin(TODAY, { mood: 4 });
    expect(db().checkins[TODAY]).toMatchObject({ mood: 4, energy: null });
    actions.setCheckin(TODAY, { energy: 2 });
    expect(db().checkins[TODAY]).toMatchObject({ mood: 4, energy: 2 });
    actions.setCheckin(TODAY, { mood: 5 });
    expect(db().checkins[TODAY]).toMatchObject({ mood: 5, energy: 2 });
    actions.setCheckin(TODAY, { mood: null });
    expect(db().checkins[TODAY]).toMatchObject({ mood: null, energy: 2 });
    actions.setCheckin(TODAY, { energy: null });
    expect(db().checkins[TODAY]).toBeUndefined();
    // clearing something that was never set leaves no row behind
    actions.setCheckin('2026-12-14', { mood: null });
    expect(db().checkins).toEqual({});
    // editing an earlier date does not touch today
    actions.setCheckin('2026-12-14', { energy: 1 });
    expect(Object.keys(db().checkins)).toEqual(['2026-12-14']);
  });
});

describe('reading', () => {
  it('creates an "Untitled book" on the first pages when no book exists', () => {
    actions.addPages(TODAY, -5);
    expect(db().books).toEqual({});
    actions.addPages(TODAY, 5);
    const books = Object.values(db().books);
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({ title: 'Untitled book', startedOn: TODAY, finishedOn: null });
    expect(db().settings.main.currentBookId).toBe(books[0].id);
    expect(pagesOn(db(), TODAY)).toBe(5);
    actions.addPages(TODAY, 5);
    expect(Object.values(db().books)).toHaveLength(1); // not another one
    expect(pagesOn(db(), TODAY)).toBe(10);
  });
  it('pages never go negative', () => {
    const book = actions.addBook('Atomic Habits', 'James Clear', 320);
    actions.addPages(TODAY, 10);
    actions.addPages(TODAY, -1);
    expect(pagesOn(db(), TODAY)).toBe(9);
    actions.addPages(TODAY, -20);
    expect(pagesOn(db(), TODAY)).toBe(0);
    expect(db().reading).toEqual({});
    actions.addPages(TODAY, -5);
    expect(pagesOn(db(), TODAY)).toBe(0);
    actions.setPages(TODAY, 42, book);
    expect(pagesOn(db(), TODAY)).toBe(42);
    actions.setPages(TODAY, -3, book);
    expect(pagesOn(db(), TODAY)).toBe(0);
  });
  it('per-book history survives switching the current book', () => {
    const a = actions.addBook('Atomic Habits');
    actions.addPages('2026-12-14', 25);
    actions.addPages(TODAY, 10);
    const b = actions.addBook('Dune');
    expect(db().settings.main.currentBookId).toBe(b);
    actions.addPages(TODAY, 7);
    expect([bookPages(db(), a), bookPages(db(), b)]).toEqual([35, 7]);
    expect(pagesOn(db(), TODAY)).toBe(17);

    actions.setCurrentBook(a);
    expect(db().settings.main.currentBookId).toBe(a);
    actions.addPages(TODAY, 5);
    expect([bookPages(db(), a), bookPages(db(), b)]).toEqual([40, 7]);
    expect(db().reading[`${a}@2026-12-14`].pages).toBe(25);
    expect(db().reading[`${b}@${TODAY}`].pages).toBe(7);
    // pages can still be credited to a specific book
    actions.addPages(TODAY, 3, b);
    expect(bookPages(db(), b)).toBe(10);
  });
  it('finishBook clears the current book but keeps its history; Undo reopens it', () => {
    const a = actions.addBook('Atomic Habits');
    actions.addPages(TODAY, 10);
    actions.finishBook(a);
    expect(db().settings.main.currentBookId).toBeNull();
    expect(db().books[a].finishedOn).toBe(TODAY);
    expect(bookPages(db(), a)).toBe(10);
    undoLastToast();
    expect(db().settings.main.currentBookId).toBe(a);
    expect(db().books[a].finishedOn).toBeNull();
  });
  it('finishing a book that is not current leaves the current one alone; switching back un-finishes it', () => {
    const a = actions.addBook('Atomic Habits');
    const b = actions.addBook('Dune');
    actions.finishBook(a);
    expect(db().settings.main.currentBookId).toBe(b);
    actions.setCurrentBook(a);
    expect(db().books[a].finishedOn).toBeNull();
    actions.updateBook(a, { title: 'Atomic Habits (2nd read)', totalPages: 300 });
    expect(db().books[a]).toMatchObject({ title: 'Atomic Habits (2nd read)', totalPages: 300 });
  });
  it('deleteBook removes its reading log and is undoable', () => {
    const a = actions.addBook('Atomic Habits');
    actions.addPages(TODAY, 10);
    const before = snapshot();
    actions.deleteBook(a);
    expect(db().books).toEqual({});
    expect(db().reading).toEqual({});
    expect(db().settings.main.currentBookId).toBeNull();
    undoLastToast();
    expect(db()).toEqual(before);
  });
});

describe('habits', () => {
  it('toggleHabit works on a past date (correction) and toggles back', () => {
    const id = actions.addHabit('Read before bed', undefined, '2026-12-01');
    const habit = () => db().habits[id];
    actions.toggleHabit(id, '2026-12-13');
    actions.toggleHabit(id, '2026-12-14');
    expect(habitDone(db(), id, '2026-12-13')).toBe(true);
    expect(habitStreak(db(), habit(), TODAY)).toBe(2);
    actions.toggleHabit(id, '2026-12-12'); // correction: I did do it on Saturday
    expect(habitStreak(db(), habit(), TODAY)).toBe(3);
    actions.toggleHabit(id, '2026-12-13'); // correction: but not on Sunday
    expect(habitDone(db(), id, '2026-12-13')).toBe(false);
    expect(habitStreak(db(), habit(), TODAY)).toBe(1);
    actions.toggleHabit(id, TODAY);
    expect(habitStreak(db(), habit(), TODAY)).toBe(2);
  });
  it('toggleHabit ignores an unknown habit', () => {
    actions.toggleHabit('missing', TODAY);
    expect(db().habitLogs).toEqual({});
  });
  it('addHabit defaults to every day starting today, ordered after existing habits', () => {
    const a = actions.addHabit('  Move for 30 minutes ');
    const b = actions.addHabit('Plan tomorrow', [5, 1, 3]);
    expect(db().habits[a]).toMatchObject({ title: 'Move for 30 minutes', startDate: TODAY, schedules: [{ from: TODAY, days: [0, 1, 2, 3, 4, 5, 6] }], archivedAt: null });
    expect(db().habits[b].schedules).toEqual([{ from: TODAY, days: [1, 3, 5] }]);
    expect(activeHabits(db()).map((h) => h.id)).toEqual([a, b]);
    actions.reorderHabits([b, a]);
    expect(activeHabits(db()).map((h) => h.id)).toEqual([b, a]);
  });
  it('updateHabit({ days }) appends an effective-dated schedule from today and keeps earlier ones', () => {
    const id = actions.addHabit('Read before bed', undefined, '2026-12-01');
    actions.toggleHabit(id, '2026-12-12'); // a Saturday under the old every-day schedule
    actions.updateHabit(id, { days: [5, 1, 2, 3, 4] });
    const h = db().habits[id];
    expect(h.schedules).toEqual([
      { from: '2026-12-01', days: [0, 1, 2, 3, 4, 5, 6] },
      { from: TODAY, days: [1, 2, 3, 4, 5] },
    ]);
    expect(h.startDate).toBe('2026-12-01');
    expect(habitDue(h, '2026-12-12')).toBe(true); // history keeps its schedule
    expect(habitDue(h, '2026-12-13')).toBe(true);
    expect(habitDue(h, '2026-12-19')).toBe(false); // weekends are off from now on
    expect(habitDue(h, '2026-12-18')).toBe(true);
    expect(habitDone(db(), id, '2026-12-12')).toBe(true);
  });
  it('changing the schedule twice on the same day replaces today’s entry; an identical schedule adds nothing', () => {
    const id = actions.addHabit('Read', undefined, '2026-12-01');
    actions.updateHabit(id, { days: [1, 2, 3, 4, 5] });
    actions.updateHabit(id, { days: [1, 3, 5] });
    expect(db().habits[id].schedules).toEqual([{ from: '2026-12-01', days: [0, 1, 2, 3, 4, 5, 6] }, { from: TODAY, days: [1, 3, 5] }]);
    actions.updateHabit(id, { days: [5, 3, 1, 1] });
    expect(db().habits[id].schedules).toHaveLength(2);
    // a later change on another day appends again
    setClock('2026-12-20T18:00:00Z');
    actions.updateHabit(id, { days: [0, 6] });
    expect(db().habits[id].schedules.map((s) => s.from)).toEqual(['2026-12-01', TODAY, '2026-12-20']);
  });
  it('renaming keeps the schedules and the logs', () => {
    const id = actions.addHabit('Read', [1, 2, 3, 4, 5], '2026-12-01');
    actions.toggleHabit(id, '2026-12-14');
    actions.updateHabit(id, { title: ' Read before bed ' });
    expect(db().habits[id]).toMatchObject({ title: 'Read before bed', schedules: [{ from: '2026-12-01', days: [1, 2, 3, 4, 5] }] });
    actions.updateHabit(id, { title: '  ' });
    expect(db().habits[id].title).toBe('Read before bed');
    expect(habitDone(db(), id, '2026-12-14')).toBe(true);
  });
  it('archiveHabit hides it from activeHabits but keeps its logs; it can be restored', () => {
    const keep = actions.addHabit('Keep', undefined, '2026-12-01');
    const id = actions.addHabit('Archive me', undefined, '2026-12-01');
    actions.toggleHabit(id, '2026-12-14');
    actions.archiveHabit(id);
    expect(activeHabits(db()).map((h) => h.id)).toEqual([keep]);
    expect(db().habits[id].archivedAt).toBe(store.now().toISOString());
    expect(db().habitLogs[`${id}@2026-12-14`]).toBeDefined();
    expect(dayScore(db(), TODAY).parts.find((p) => p.key === 'habits')!.total).toBe(1);
    actions.archiveHabit(id, false);
    expect(activeHabits(db()).map((h) => h.id)).toEqual([keep, id]);
    actions.archiveHabit(id);
    undoLastToast();
    expect(db().habits[id].archivedAt).toBeNull();
  });
  it('deleteHabit removes the habit and its logs, undoably', () => {
    const id = actions.addHabit('Gone', undefined, '2026-12-01');
    actions.toggleHabit(id, '2026-12-14');
    const before = snapshot();
    actions.deleteHabit(id);
    expect(db().habits).toEqual({});
    expect(db().habitLogs).toEqual({});
    undoLastToast();
    expect(db()).toEqual(before);
  });
});

describe('streak counters', () => {
  it('resetCounter records history and starts again today; Undo restores the old start', () => {
    const id = actions.addCounter('  No sugar ', '2026-11-01');
    expect(db().counters[id]).toMatchObject({ name: 'No sugar', startDate: '2026-11-01', archivedAt: null });
    expect(counterDays(db().counters[id].startDate, TODAY)).toBe(44);
    const before = snapshot();

    actions.resetCounter(id);
    expect(db().counters[id].startDate).toBe(TODAY);
    expect(counterDays(db().counters[id].startDate, TODAY)).toBe(0);
    const resets = Object.values(db().counterResets);
    expect(resets).toHaveLength(1);
    expect(resets[0]).toMatchObject({ counterId: id, date: TODAY, previousStart: '2026-11-01', days: 44 });

    undoLastToast();
    expect(db().counters[id].startDate).toBe('2026-11-01');
    expect(db().counterResets).toEqual({});
    expect(db()).toEqual(before);
  });
  it('keeps every reset in the history', () => {
    const id = actions.addCounter('No sugar', '2026-11-01');
    actions.resetCounter(id);
    setClock('2026-12-22T18:00:00Z');
    actions.resetCounter(id);
    const resets = Object.values(db().counterResets).sort((a, b) => (a.date < b.date ? -1 : 1));
    expect(resets.map((r) => [r.previousStart, r.date, r.days])).toEqual([['2026-11-01', TODAY, 44], [TODAY, '2026-12-22', 7]]);
    expect(db().counters[id].startDate).toBe('2026-12-22');
  });
  it('the reset day is today in the user’s zone', () => {
    const id = actions.addCounter('No sugar', '2026-12-10');
    setClock('2026-12-16T03:30:00Z'); // still Dec 15 in New York
    actions.resetCounter(id);
    expect(db().counters[id].startDate).toBe('2026-12-15');
    expect(Object.values(db().counterResets)[0]).toMatchObject({ date: '2026-12-15', days: 5 });
  });
  it('counters are independent; edit, archive and delete', () => {
    const a = actions.addCounter('No sugar', '2026-11-01');
    const b = actions.addCounter('No doomscrolling', '2026-12-10');
    actions.resetCounter(a);
    expect(db().counters[b].startDate).toBe('2026-12-10');
    actions.updateCounter(b, { name: 'No scrolling', startDate: '2026-12-01' });
    expect(db().counters[b]).toMatchObject({ name: 'No scrolling', startDate: '2026-12-01' });
    actions.archiveCounter(b);
    expect(db().counters[b].archivedAt).not.toBeNull();
    actions.archiveCounter(b, false);
    expect(db().counters[b].archivedAt).toBeNull();
    const before = snapshot();
    actions.deleteCounter(a);
    expect(Object.keys(db().counters)).toEqual([b]);
    expect(db().counterResets).toEqual({});
    undoLastToast();
    expect(db()).toEqual(before);
  });
});

describe('journal and notes', () => {
  it('setJournal saves, skips identical text and deletes on empty text', async () => {
    actions.setJournal(TODAY, 'A good day.\nSecond line.');
    expect(db().journal[TODAY]).toMatchObject({ id: TODAY, date: TODAY, text: 'A good day.\nSecond line.' });
    await store.flush();
    const commits = repo.commits;
    actions.setJournal(TODAY, 'A good day.\nSecond line.');
    await store.flush();
    expect(repo.commits).toBe(commits); // unchanged text is not rewritten

    actions.setJournal('2026-12-14', 'Yesterday');
    expect(Object.keys(db().journal).sort()).toEqual(['2026-12-14', TODAY]);
    actions.setJournal(TODAY, '');
    expect(db().journal[TODAY]).toBeUndefined();
    actions.setJournal('2026-12-14', '   \n ');
    expect(db().journal).toEqual({});
    actions.setJournal(TODAY, ''); // deleting nothing is harmless
    expect(db().journal).toEqual({});
  });
  it('journal text is stored verbatim, including markup-looking text', () => {
    const text = '<img src=x onerror=alert(1)> & "quotes"';
    actions.setJournal(TODAY, text);
    expect(db().journal[TODAY].text).toBe(text);
  });
  it('notes: updatedAt changes only when the content changes', () => {
    const id = actions.createNote('Ideas', 'line one\nline two');
    const createdAt = store.now().toISOString();
    expect(db().notes[id]).toMatchObject({ title: 'Ideas', body: 'line one\nline two', pinned: false, deletedAt: null, createdAt, updatedAt: createdAt });

    setClock('2026-12-15T19:00:00Z');
    actions.updateNote(id, { pinned: true });
    expect(db().notes[id]).toMatchObject({ pinned: true, updatedAt: createdAt });
    const same = db().notes[id];
    actions.updateNote(id, { title: 'Ideas', body: 'line one\nline two' });
    expect(db().notes[id]).toBe(same); // nothing written at all

    actions.updateNote(id, { body: 'line one\nline two\nline three' });
    expect(db().notes[id]).toMatchObject({ body: 'line one\nline two\nline three', pinned: true, updatedAt: '2026-12-15T19:00:00.000Z', createdAt });
    setClock('2026-12-15T20:00:00Z');
    actions.updateNote(id, { title: 'Better ideas' });
    expect(db().notes[id]).toMatchObject({ title: 'Better ideas', updatedAt: '2026-12-15T20:00:00.000Z' });
    actions.updateNote('missing', { title: 'x' });
    expect(Object.keys(db().notes)).toEqual([id]);
  });
  it('notes: trash, restore, delete forever', () => {
    const id = actions.createNote('Ideas', 'body');
    actions.updateNote(id, { pinned: true });
    actions.trashNote(id);
    expect(db().notes[id].deletedAt).toBe(store.now().toISOString());
    expect(db().notes[id].pinned).toBe(false);
    expect(db().notes[id].body).toBe('body');
    undoLastToast();
    expect(db().notes[id]).toMatchObject({ deletedAt: null, pinned: true });

    actions.trashNote(id);
    actions.restoreNote(id);
    expect(db().notes[id].deletedAt).toBeNull();
    actions.trashNote(id);
    actions.deleteNoteForever(id);
    expect(db().notes).toEqual({});
  });
});

describe('year', () => {
  it('setRating clamps to 1..10, rounds, and null clears', () => {
    actions.setRating(2027, 'Fun', 15);
    expect(db().ratings['2027@Fun'].value).toBe(10);
    actions.setRating(2027, 'Fun', 0);
    expect(db().ratings['2027@Fun'].value).toBe(1);
    actions.setRating(2027, 'Fun', -4);
    expect(db().ratings['2027@Fun'].value).toBe(1);
    actions.setRating(2027, 'Fun', 6.6);
    expect(db().ratings['2027@Fun'].value).toBe(7);
    actions.setRating(2027, 'Fun', 4);
    expect(db().ratings['2027@Fun']).toMatchObject({ id: '2027@Fun', year: 2027, area: 'Fun', value: 4 });
    actions.setRating(2027, 'Fun', null);
    expect(db().ratings).toEqual({});
    expect(wheelStats(db(), 2027).values.Fun).toBeNull();
    actions.setRating(2027, 'Fun', null);
    expect(db().ratings).toEqual({});
  });
  it('ratings for different years are independent', () => {
    const fixture = { Body: 6, Mind: 7, Work: 8, Money: 6, Love: 8, Family: 7, Fun: 4, Growth: 7 } as const;
    for (const [area, value] of Object.entries(fixture)) actions.setRating(2027, area as keyof typeof fixture, value);
    actions.setRating(2026, 'Fun', 9);
    actions.setRating(2026, 'Work', 3);
    expect(wheelStats(db(), 2027).mean!.toFixed(1)).toBe('6.6');
    expect(wheelStats(db(), 2027).lowest).toEqual(['Fun']);
    expect(wheelStats(db(), 2026)).toMatchObject({ rated: 2, mean: 6, lowest: ['Work'] });
    actions.setRating(2026, 'Fun', null);
    expect(wheelStats(db(), 2027).values.Fun).toBe(4);
    expect(Object.keys(db().ratings)).toHaveLength(9);
  });
  it('setYearPlan keeps a word, line and reflection per year', () => {
    actions.setYearPlan(2027, { word: 'Steady' });
    actions.setYearPlan(2027, { line: 'Small things, done every day.' });
    actions.setYearPlan(2026, { word: 'Begin', reflection: 'A lot changed.' });
    expect(db().yearPlans['2027']).toMatchObject({ id: '2027', year: 2027, word: 'Steady', line: 'Small things, done every day.', reflection: '' });
    expect(db().yearPlans['2026']).toMatchObject({ word: 'Begin', line: '', reflection: 'A lot changed.' });
  });
  it('planning and history years are stored as independent selections', () => {
    actions.updateSettings({ planningYear: 2027, historyYear: 2026 });
    expect(db().settings.main).toMatchObject({ planningYear: 2027, historyYear: 2026 });
    actions.updateSettings({ historyYear: 2025 });
    expect(db().settings.main).toMatchObject({ planningYear: 2027, historyYear: 2025 });
  });
  it('addGoal with ordered steps; blank steps are skipped', () => {
    const id = actions.addGoal(2027, { title: ' Run a 10k ', description: 'By June', area: 'Body', steps: ['Buy shoes', '  ', ' Run 5k '] });
    expect(db().goals[id]).toMatchObject({ year: 2027, title: 'Run a 10k', description: 'By June', area: 'Body', done: false, completedAt: null, order: 1 });
    const steps = Object.values(db().goalSteps).sort((a, b) => a.order - b.order);
    expect(steps.map((s) => [s.title, s.order, s.done, s.goalId])).toEqual([['Buy shoes', 1, false, id], ['Run 5k', 2, false, id]]);
    expect(goalProgress(db(), id)).toEqual({ done: 0, total: 2, fraction: 0, complete: false });
    const second = actions.addGoal(2027, { title: 'Read 12 books' });
    expect(db().goals[second]).toMatchObject({ order: 2, area: null });
    expect(actions.addGoal(2026, { title: 'Other year' })).toBeTruthy();
    expect(Object.values(db().goals).find((g) => g.year === 2026)!.order).toBe(1);
  });
  it('updateStep toggles steps and sets / clears goal.completedAt when all are done / reopened', () => {
    const id = actions.addGoal(2027, { title: 'Run a 10k', steps: ['Buy shoes', 'Run 5k'] });
    const [s1, s2] = Object.values(db().goalSteps).sort((a, b) => a.order - b.order);
    actions.updateStep(s1.id, { done: true });
    expect(db().goalSteps[s1.id]).toMatchObject({ done: true, doneAt: store.now().toISOString() });
    expect(db().goals[id].completedAt).toBeNull();
    expect(goalProgress(db(), id)).toMatchObject({ done: 1, total: 2, fraction: 0.5, complete: false });

    actions.updateStep(s2.id, { done: true });
    expect(db().goals[id].completedAt).toBe(store.now().toISOString());
    expect(goalProgress(db(), id).complete).toBe(true);

    actions.updateStep(s1.id, { done: false });
    expect(db().goalSteps[s1.id]).toMatchObject({ done: false, doneAt: null });
    expect(db().goals[id].completedAt).toBeNull();
    expect(goalProgress(db(), id).complete).toBe(false);

    actions.updateStep(s1.id, { title: 'Buy good shoes' }); // a rename does not tick anything
    expect(db().goalSteps[s1.id]).toMatchObject({ title: 'Buy good shoes', done: false });
  });
  it('adding a step to a finished goal reopens it; deleting the last open step completes it', () => {
    const id = actions.addGoal(2027, { title: 'Run a 10k', steps: ['Buy shoes'] });
    const [s1] = Object.values(db().goalSteps);
    actions.updateStep(s1.id, { done: true });
    expect(db().goals[id].completedAt).not.toBeNull();
    const s2 = actions.addStep(id, 'Run 5k')!;
    expect(db().goalSteps[s2]).toMatchObject({ order: 2, done: false });
    expect(db().goals[id].completedAt).toBeNull();
    actions.deleteStep(s2);
    expect(db().goals[id].completedAt).not.toBeNull();
    expect(actions.addStep(id, '   ')).toBeNull();
    expect(actions.addStep('missing', 'x')).toBeNull();
    const s3 = actions.addStep(id, 'Stretch')!;
    actions.reorderSteps([s3, s1.id]);
    expect(Object.values(db().goalSteps).sort((a, b) => a.order - b.order).map((s) => s.id)).toEqual([s3, s1.id]);
  });
  it('a goal without steps completes through updateGoal({ done })', () => {
    const id = actions.addGoal(2027, { title: 'Visit Lisbon' });
    expect(goalProgress(db(), id)).toEqual({ done: 0, total: 1, fraction: 0, complete: false });
    actions.updateGoal(id, { done: true });
    expect(db().goals[id]).toMatchObject({ done: true, completedAt: store.now().toISOString() });
    expect(goalProgress(db(), id)).toEqual({ done: 1, total: 1, fraction: 1, complete: true });
    actions.updateGoal(id, { done: false });
    expect(db().goals[id]).toMatchObject({ done: false, completedAt: null });
    actions.updateGoal(id, { title: 'Visit Porto', area: 'Fun' }); // editing does not touch completion
    expect(db().goals[id]).toMatchObject({ title: 'Visit Porto', area: 'Fun', done: false, completedAt: null });
  });
  it('deleteGoal removes its steps and is undoable', () => {
    const keep = actions.addGoal(2027, { title: 'Keep', steps: ['k1'] });
    const id = actions.addGoal(2027, { title: 'Run a 10k', steps: ['Buy shoes', 'Run 5k'] });
    actions.updateStep(Object.values(db().goalSteps).find((s) => s.title === 'Buy shoes')!.id, { done: true });
    const before = snapshot();
    actions.deleteGoal(id);
    expect(Object.keys(db().goals)).toEqual([keep]);
    expect(Object.values(db().goalSteps).map((s) => s.title)).toEqual(['k1']);
    undoLastToast();
    expect(db()).toEqual(before);
    expect(goalProgress(db(), id)).toMatchObject({ done: 1, total: 2 });
    const ids = Object.values(db().goals).sort((a, b) => a.order - b.order).map((g) => g.id);
    actions.reorderGoals([ids[1], ids[0]]);
    expect(Object.values(db().goals).sort((a, b) => a.order - b.order).map((g) => g.id)).toEqual([ids[1], ids[0]]);
  });
});

describe('targets', () => {
  it('setTarget writes an effective-dated record for today and does not alter earlier days', () => {
    actions.addWater('2026-12-14', 4);
    actions.addWater(TODAY, 4);
    const yesterdayBefore = dayScore(db(), '2026-12-14');
    actions.setTarget('water', 4);
    expect(db().targets[`water@${TODAY}`]).toEqual({ id: `water@${TODAY}`, kind: 'water', from: TODAY, value: 4, enabled: true });
    expect(targetFor(db(), 'water', '2026-12-14').value).toBe(8);
    expect(targetFor(db(), 'water', TODAY).value).toBe(4);
    expect(dayScore(db(), '2026-12-14')).toEqual(yesterdayBefore);
    expect(dayScore(db(), TODAY).parts.find((p) => p.key === 'water')).toMatchObject({ value: 4, total: 4, fraction: 1 });
  });
  it('changing it again the same day replaces today’s record; a later day adds a new one', () => {
    actions.setTarget('move', 45);
    actions.setTarget('move', 60);
    expect(Object.keys(db().targets)).toEqual([`move@${TODAY}`]);
    expect(targetFor(db(), 'move', TODAY).value).toBe(60);
    setClock('2026-12-20T18:00:00Z');
    actions.setTarget('move', 20);
    expect(Object.keys(db().targets).sort()).toEqual([`move@${TODAY}`, 'move@2026-12-20']);
    expect(targetFor(db(), 'move', '2026-12-19').value).toBe(60);
    expect(targetFor(db(), 'move', '2026-12-20').value).toBe(20);
    expect(targetFor(db(), 'move', '2026-12-14').value).toBe(30);
  });
  it('a tracker can be disabled from today and a baseline can be set explicitly', () => {
    actions.setTarget('read', 20, false);
    expect(targetFor(db(), 'read', TODAY)).toEqual({ value: 20, enabled: false });
    expect(targetFor(db(), 'read', '2026-12-14').enabled).toBe(true);
    expect(dayScore(db(), TODAY).parts.find((p) => p.key === 'read')!.included).toBe(false);
    actions.setTarget('sleep', 7, true, '1970-01-01');
    expect(targetFor(db(), 'sleep', '2020-05-05').value).toBe(7);
  });
});

describe('midnight rollover — derived purely from records and the clock', () => {
  it('an unfinished habit only becomes a miss after local midnight', () => {
    const id = actions.addHabit('Stretch', undefined, '2026-12-10');
    for (const d of ['2026-12-12', '2026-12-13', '2026-12-14']) actions.toggleHabit(id, d);
    const logs = snapshot().habitLogs;
    const streak = () => habitStreak(db(), db().habits[id], today());

    expect(today()).toBe('2026-12-15');
    expect(streak()).toBe(3); // today's unfinished habit does not break the streak

    setClock('2026-12-16T04:59:59Z'); // 11:59:59pm, still Dec 15 in New York (already Dec 16 in UTC)
    expect(today()).toBe('2026-12-15');
    expect(streak()).toBe(3);

    setClock('2026-12-16T05:00:00Z'); // local midnight
    expect(today()).toBe('2026-12-16');
    expect(streak()).toBe(0); // Dec 15 is now a missed scheduled day
    expect(db().habitLogs).toEqual(logs); // nothing was written to make that happen

    actions.toggleHabit(id, '2026-12-15'); // late correction for yesterday
    expect(streak()).toBe(4);
  });
  it('the day score, plan and countdown follow the local date', () => {
    actions.addWater(TODAY, 8);
    actions.addTask({ title: 'Dentist', date: TODAY, time: '16:00', durationMin: null, rrule: null });
    expect(dayScore(db(), today()).parts.find((p) => p.key === 'water')!.value).toBe(8);
    expect(occurrencesOn(db(), today())).toHaveLength(1);
    expect(daysToNewYear(today())).toBe(17);

    setClock('2026-12-16T05:00:00Z');
    expect(dayScore(db(), today()).parts.find((p) => p.key === 'water')!.value).toBe(0);
    expect(occurrencesOn(db(), today())).toEqual([]);
    expect(daysToNewYear(today())).toBe(16);
    expect(waterOn(db(), TODAY)).toBe(8); // yesterday's record is untouched
  });
  it('Dec 31 → Jan 1: old records stay, the new year starts empty', () => {
    setClock('2027-01-01T04:59:00Z');
    expect(today()).toBe('2026-12-31');
    expect(daysToNewYear(today())).toBe(1);
    actions.addWater(today(), 3);
    actions.setJournal(today(), 'Last line of the year');
    setClock('2027-01-01T05:00:00Z');
    expect(today()).toBe('2027-01-01');
    expect(daysToNewYear(today())).toBe(365);
    expect(waterOn(db(), today())).toBe(0);
    expect(waterOn(db(), '2026-12-31')).toBe(3);
    expect(db().journal['2026-12-31'].text).toBe('Last line of the year');
  });
  it('"today" follows the configured time zone', () => {
    setClock('2026-12-15T19:00:00Z');
    expect(today()).toBe('2026-12-15');
    actions.updateSettings({ timeZone: 'Asia/Kolkata' }); // 00:30 on Dec 16 there
    expect(today()).toBe('2026-12-16');
    const id = actions.addHabit('Stretch');
    expect(db().habits[id].startDate).toBe('2026-12-16');
  });
});
