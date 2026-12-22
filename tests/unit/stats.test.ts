import { describe, expect, it } from 'vitest';
import { addDays, weekday } from '../../src/domain/dates';
import {
  activeHabits, activityByDay, bookPages, counterDays, dayScore, goalProgress, habitDaysOn, habitDone, habitDue,
  habitLongest, habitsDueOn, habitStreak, levelFor, moveEntriesOn, moveOn, nextUp, pagesOn, prioritiesOn, resolvePriority,
  scoreFrom, sleepMean, sleepOn, sleepWeek, suggestedPlanningYear, targetFor, waterOn, wheelStats, yearHeatmap,
} from '../../src/domain/stats';
import { LIFE_AREAS, type Db, type TargetKind } from '../../src/domain/types';
import {
  dateRange, emptyDb, ISO, logHabit, putCompletion, putException, putHabit, putPriority, putRating, putTask, rule, TODAY, unlogHabit,
} from './helpers';

const NOW_MIN = 13 * 60 + 27;
const inc = (value: number, total: number, included = true) => ({ value, total, included });

function setTarget(db: Db, kind: TargetKind, from: string, value: number, enabled = true) {
  db.targets[`${kind}@${from}`] = { id: `${kind}@${from}`, kind, from, value, enabled };
}
function setWater(db: Db, date: string, count: number) {
  db.water[date] = { id: date, date, count, updatedAt: ISO };
}
function setSleep(db: Db, date: string, hours: number) {
  db.sleep[date] = { id: date, date, hours, updatedAt: ISO };
}
function addMove(db: Db, id: string, date: string, minutes: number, at = ISO) {
  db.moves[id] = { id, date, minutes, at };
}
function setPages(db: Db, bookId: string, date: string, pages: number) {
  db.reading[`${bookId}@${date}`] = { id: `${bookId}@${date}`, bookId, date, pages, updatedAt: ISO };
}

/** The reference Tuesday, built from records (reference-state.json). */
function fixtureDay(): Db {
  const db = emptyDb();
  putTask(db, 'pages', { title: 'Morning pages', date: TODAY, time: '07:30', durationMin: 30 });
  putTask(db, 'deep', { title: 'Deep work', date: TODAY, time: '09:00', durationMin: 120 });
  putTask(db, 'team', { title: 'Team call', date: TODAY, time: '11:30', durationMin: 45 });
  putTask(db, 'lunch', { title: 'Lunch with Sam', date: TODAY, time: '13:00', durationMin: 60 });
  putTask(db, 'clean', { title: 'Pick up the dry cleaning', date: TODAY, time: '16:30' });
  putTask(db, 'walk', { title: 'Walk', date: '2026-11-09', time: '18:00', durationMin: 30, rrule: rule('daily') });
  putCompletion(db, 'pages', 'once', TODAY);
  putCompletion(db, 'deep', 'once', TODAY);
  putCompletion(db, 'team', 'once', TODAY);
  putPriority(db, 'p1', TODAY, { title: 'Finish the proposal', order: 1, done: true, doneAt: ISO });
  putPriority(db, 'p2', TODAY, { title: '30 minute walk', order: 2 });
  putPriority(db, 'p3', TODAY, { title: 'Call the bank', order: 3 });
  putHabit(db, 'h1', '2026-11-09', undefined, { title: 'Move for 30 minutes', order: 1 });
  putHabit(db, 'h2', '2026-11-09', undefined, { title: 'Read before bed', order: 2 });
  putHabit(db, 'h3', '2026-11-09', undefined, { title: 'Phone down by 10', order: 3 });
  putHabit(db, 'h4', '2026-11-09', undefined, { title: 'Plan tomorrow', order: 4 });
  logHabit(db, 'h1', TODAY);
  logHabit(db, 'h2', ...dateRange('2026-12-10', '2026-12-14'));
  logHabit(db, 'h3', ...dateRange('2026-12-11', '2026-12-14'));
  logHabit(db, 'h4', ...dateRange('2026-12-10', '2026-12-14'));
  setWater(db, TODAY, 5);
  [7.1, 7.8, 8.5, 6.6, 8.1, 9.0, 7.5].forEach((h, i) => setSleep(db, addDays(TODAY, i - 6), h));
  addMove(db, 'm1', TODAY, 10, '2026-12-15T13:00:00.000Z');
  addMove(db, 'm2', TODAY, 10, '2026-12-15T17:00:00.000Z');
  db.books.b1 = { id: 'b1', title: 'Atomic Habits', author: 'James Clear', totalPages: 320, startedOn: '2026-12-01', finishedOn: null, createdAt: ISO };
  setPages(db, 'b1', TODAY, 10);
  const ratings = { Body: 6, Mind: 7, Work: 8, Money: 6, Love: 8, Family: 7, Fun: 4, Growth: 7 } as const;
  for (const area of LIFE_AREAS) putRating(db, 2027, area, ratings[area]);
  return db;
}

describe('scoreFrom — the pure scoring rule', () => {
  it('fixture arithmetic: (3/6 + 1/3 + 1/4 + 5/8 + 7.5/8 + 20/30 + 10/20) / 7 = 54%', () => {
    expect(scoreFrom([inc(3, 6), inc(1, 3), inc(1, 4), inc(5, 8), inc(7.5, 8), inc(20, 30), inc(10, 20)])).toBe(54);
  });
  it('caps each fraction at 1 (12 glasses of 8 counts as 1, not 1.5)', () => {
    expect(scoreFrom([inc(12, 8)])).toBe(100);
    expect(scoreFrom([inc(12, 8), inc(0, 30)])).toBe(50);
    expect(scoreFrom([inc(100, 8), inc(1, 4)])).toBe(63); // (1 + 0.25) / 2 = 62.5 → 63
  });
  it('omits categories that are not included or have no denominator', () => {
    expect(scoreFrom([inc(1, 2), inc(0, 0), inc(5, 8, false)])).toBe(50);
    expect(scoreFrom([inc(3, 0), inc(1, 1)])).toBe(100);
  });
  it('an included category with nothing logged contributes zero', () => {
    expect(scoreFrom([inc(4, 4), inc(0, 8)])).toBe(50);
  });
  it('an entirely empty denominator set gives 0', () => {
    expect(scoreFrom([])).toBe(0);
    expect(scoreFrom([inc(0, 0), inc(5, 8, false)])).toBe(0);
  });
  it('rounds to the nearest whole percent', () => {
    expect(scoreFrom([inc(1, 3)])).toBe(33);
    expect(scoreFrom([inc(2, 3)])).toBe(67);
    expect(scoreFrom([inc(1, 200)])).toBe(1); // 0.5 rounds up
    expect(scoreFrom([inc(1, 250)])).toBe(0); // 0.4 rounds down
  });
  it('negative values never push the score below zero', () => {
    expect(scoreFrom([inc(-3, 8), inc(4, 8)])).toBe(25);
  });
});

describe('dayScore — derived from records', () => {
  it('reproduces the fixture: 3 of 6, 1/3, 1/4 and 54%', () => {
    const s = dayScore(fixtureDay(), TODAY);
    const by = Object.fromEntries(s.parts.map((p) => [p.key, p]));
    expect(s.parts.map((p) => p.key)).toEqual(['plan', 'top3', 'habits', 'water', 'sleep', 'move', 'read']);
    expect([by.plan.value, by.plan.total]).toEqual([3, 6]);
    expect([by.top3.value, by.top3.total]).toEqual([1, 3]);
    expect([by.habits.value, by.habits.total]).toEqual([1, 4]);
    expect([by.water.value, by.water.total]).toEqual([5, 8]);
    expect([by.sleep.value, by.sleep.total]).toEqual([7.5, 8]);
    expect([by.move.value, by.move.total]).toEqual([20, 30]);
    expect([by.read.value, by.read.total]).toEqual([10, 20]);
    expect(s.parts.every((p) => p.included)).toBe(true);
    expect(s.percent).toBe(54);
  });
  it('an empty day: trackers are enabled with no entries → 0%, structural categories omitted', () => {
    const s = dayScore(emptyDb(), TODAY);
    const by = Object.fromEntries(s.parts.map((p) => [p.key, p]));
    expect(by.plan.included).toBe(false); // no tasks scheduled
    expect(by.top3.included).toBe(false); // no priorities
    expect(by.habits.included).toBe(false); // no due habits
    expect([by.water.included, by.sleep.included, by.move.included, by.read.included]).toEqual([true, true, true, true]);
    expect(s.parts.every((p) => p.fraction === 0)).toBe(true);
    expect(s.percent).toBe(0);
  });
  it('categories with no denominator are omitted from the mean', () => {
    const db = emptyDb();
    setWater(db, TODAY, 8);
    setSleep(db, TODAY, 8);
    addMove(db, 'm', TODAY, 30);
    db.books.b = { id: 'b', title: 'B', author: '', totalPages: null, startedOn: TODAY, finishedOn: null, createdAt: ISO };
    setPages(db, 'b', TODAY, 20);
    // four full trackers, no plan / top 3 / habits → 100, not 4/7
    expect(dayScore(db, TODAY).percent).toBe(100);
    // one unfinished scheduled task now adds a zero category: 4/5 = 80
    putTask(db, 't', { date: TODAY });
    expect(dayScore(db, TODAY).percent).toBe(80);
  });
  it('values above target are capped at 1', () => {
    const db = emptyDb();
    setWater(db, TODAY, 12);
    const s = dayScore(db, TODAY);
    const water = s.parts.find((p) => p.key === 'water')!;
    expect(water.value).toBe(12);
    expect(water.fraction).toBe(1);
    expect(s.percent).toBe(25); // 1 of the four enabled trackers
  });
  it('a disabled target is omitted', () => {
    const db = emptyDb();
    setWater(db, TODAY, 8);
    expect(dayScore(db, TODAY).percent).toBe(25);
    setTarget(db, 'sleep', '2026-12-01', 8, false);
    setTarget(db, 'move', '2026-12-01', 30, false);
    setTarget(db, 'read', '2026-12-01', 20, false);
    const s = dayScore(db, TODAY);
    expect(s.parts.filter((p) => p.included).map((p) => p.key)).toEqual(['water']);
    expect(s.percent).toBe(100);
  });
  it('every tracker disabled and nothing scheduled → 0%', () => {
    const db = emptyDb();
    for (const k of ['water', 'sleep', 'move', 'read'] as const) setTarget(db, k, '1970-01-01', 1, false);
    setWater(db, TODAY, 3);
    expect(dayScore(db, TODAY).percent).toBe(0);
  });
  it('a linked priority takes its done state from the task occurrence', () => {
    const db = emptyDb();
    for (const k of ['water', 'sleep', 'move', 'read'] as const) setTarget(db, k, '1970-01-01', 1, false);
    putTask(db, 't', { title: 'Call the bank', date: TODAY, time: '10:00' });
    putPriority(db, 'p', TODAY, { taskId: 't', occ: 'once', title: 'stale cached title' });
    expect(resolvePriority(db, db.priorities.p)).toMatchObject({ title: 'Call the bank', done: false });
    expect(dayScore(db, TODAY).percent).toBe(0);
    putCompletion(db, 't', 'once', TODAY);
    expect(resolvePriority(db, db.priorities.p).done).toBe(true);
    expect(dayScore(db, TODAY).percent).toBe(100);
  });
  it('a priority whose task is gone falls back to its own title and done flag', () => {
    const db = emptyDb();
    putPriority(db, 'p', TODAY, { taskId: 'missing', occ: 'once', title: 'Kept title', done: true });
    expect(resolvePriority(db, db.priorities.p)).toMatchObject({ title: 'Kept title', done: true, linked: null });
  });
  it('prioritiesOn returns that day only, in order', () => {
    const db = emptyDb();
    putPriority(db, 'b', TODAY, { order: 2 });
    putPriority(db, 'a', TODAY, { order: 1 });
    putPriority(db, 'c', '2026-12-16', { order: 1 });
    expect(prioritiesOn(db, TODAY).map((p) => p.id)).toEqual(['a', 'b']);
  });
});

describe('targetFor — effective-dated targets', () => {
  it('defaults: 8 glasses, 8 hours, 30 minutes, 20 pages', () => {
    const db = emptyDb();
    expect(targetFor(db, 'water', TODAY)).toEqual({ value: 8, enabled: true });
    expect(targetFor(db, 'sleep', TODAY)).toEqual({ value: 8, enabled: true });
    expect(targetFor(db, 'move', TODAY)).toEqual({ value: 30, enabled: true });
    expect(targetFor(db, 'read', TODAY)).toEqual({ value: 20, enabled: true });
  });
  it('a change applies from its date on and never rewrites earlier days', () => {
    const db = emptyDb();
    setTarget(db, 'water', '2026-12-10', 4);
    expect(targetFor(db, 'water', '2026-12-09').value).toBe(8);
    expect(targetFor(db, 'water', '2026-12-10').value).toBe(4);
    expect(targetFor(db, 'water', TODAY).value).toBe(4);
    expect(targetFor(db, 'move', TODAY).value).toBe(30); // other kinds untouched
  });
  it('a target changed on 2026-12-10 does not change the score of 2026-12-05', () => {
    const db = emptyDb();
    for (const k of ['sleep', 'move', 'read'] as const) setTarget(db, k, '1970-01-01', 1, false);
    setWater(db, '2026-12-05', 4);
    setWater(db, '2026-12-10', 4);
    const before = dayScore(db, '2026-12-05').percent;
    expect(before).toBe(50);
    setTarget(db, 'water', '2026-12-10', 4);
    expect(dayScore(db, '2026-12-05').percent).toBe(before);
    expect(dayScore(db, '2026-12-10').percent).toBe(100);
  });
  it('the latest applicable record wins regardless of insertion order', () => {
    const db = emptyDb();
    setTarget(db, 'move', '2026-12-10', 45);
    setTarget(db, 'move', '2026-11-01', 20);
    setTarget(db, 'move', '2026-12-20', 60);
    expect(targetFor(db, 'move', '2026-10-31').value).toBe(30);
    expect(targetFor(db, 'move', '2026-11-15').value).toBe(20);
    expect(targetFor(db, 'move', TODAY).value).toBe(45);
    expect(targetFor(db, 'move', '2026-12-25').value).toBe(60);
  });
  it("a baseline record from '1970-01-01' covers every date", () => {
    const db = emptyDb();
    setTarget(db, 'read', '1970-01-01', 35);
    expect(targetFor(db, 'read', '2020-01-01').value).toBe(35);
    expect(targetFor(db, 'read', TODAY).value).toBe(35);
  });
  it('re-enabling later keeps the disabled period disabled', () => {
    const db = emptyDb();
    setTarget(db, 'sleep', '2026-12-01', 8, false);
    setTarget(db, 'sleep', '2026-12-10', 7.5, true);
    expect(targetFor(db, 'sleep', '2026-12-05')).toEqual({ value: 8, enabled: false });
    expect(targetFor(db, 'sleep', TODAY)).toEqual({ value: 7.5, enabled: true });
  });
});

describe('habits', () => {
  it('habitDue respects the start date', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-12-10');
    expect(habitDue(h, '2026-12-09')).toBe(false);
    expect(habitDue(h, '2026-12-10')).toBe(true);
    expect(habitDue(h, TODAY)).toBe(true);
  });
  it('habitDue respects the weekday schedule', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-11-30', [{ from: '2026-11-30', days: [1, 3, 5] }]);
    expect(dateRange('2026-12-14', '2026-12-20').filter((d) => habitDue(h, d))).toEqual(['2026-12-14', '2026-12-16', '2026-12-18']);
    expect(habitDaysOn(h, TODAY)).toEqual([1, 3, 5]);
  });
  it('habitsDueOn lists active habits due that day, ordered', () => {
    const db = emptyDb();
    putHabit(db, 'weekdays', '2026-11-30', [{ from: '2026-11-30', days: [1, 2, 3, 4, 5] }], { order: 2 });
    putHabit(db, 'daily', '2026-11-30', undefined, { order: 1 });
    putHabit(db, 'archived', '2026-11-30', undefined, { order: 3, archivedAt: '2026-12-01T00:00:00.000Z' });
    expect(habitsDueOn(db, TODAY).map((h) => h.id)).toEqual(['daily', 'weekdays']);
    expect(habitsDueOn(db, '2026-12-19').map((h) => h.id)).toEqual(['daily']); // Saturday
    expect(activeHabits(db).map((h) => h.id)).toEqual(['daily', 'weekdays']);
  });
  it('streak counts consecutive completed days', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-11-09');
    logHabit(db, 'h', ...dateRange('2026-12-10', '2026-12-14'));
    expect(habitDone(db, 'h', '2026-12-14')).toBe(true);
    expect(habitDone(db, 'h', '2026-12-09')).toBe(false);
    expect(habitStreak(db, h, TODAY)).toBe(5);
  });
  it("today's unfinished habit does not break the streak but adds nothing until done", () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-11-09');
    logHabit(db, 'h', '2026-12-12', '2026-12-13', '2026-12-14');
    expect(habitStreak(db, h, TODAY)).toBe(3);
    logHabit(db, 'h', TODAY);
    expect(habitStreak(db, h, TODAY)).toBe(4);
  });
  it('a missed scheduled day breaks the streak', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-11-09');
    logHabit(db, 'h', '2026-12-10', '2026-12-11', '2026-12-13', '2026-12-14'); // Dec 12 missed
    expect(habitStreak(db, h, TODAY)).toBe(2);
    // yesterday missed → nothing left
    unlogHabit(db, 'h', '2026-12-14');
    expect(habitStreak(db, h, TODAY)).toBe(0);
    // …and finishing today starts a new streak of one
    logHabit(db, 'h', TODAY);
    expect(habitStreak(db, h, TODAY)).toBe(1);
  });
  it('off days are neutral', () => {
    const db = emptyDb();
    // Mon–Fri habit; today is Tue Dec 15
    const h = putHabit(db, 'h', '2026-11-30', [{ from: '2026-11-30', days: [1, 2, 3, 4, 5] }]);
    logHabit(db, 'h', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14'); // Wed Thu Fri, (weekend off), Mon
    expect([weekday('2026-12-12'), weekday('2026-12-13')]).toEqual([6, 0]);
    expect(habitStreak(db, h, TODAY)).toBe(4);
  });
  it('the streak stops at the start date instead of running forever', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-12-13');
    logHabit(db, 'h', '2026-12-13', '2026-12-14', TODAY);
    expect(habitStreak(db, h, TODAY)).toBe(3);
  });
  it('a brand-new habit has a zero streak', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', TODAY);
    expect(habitStreak(db, h, TODAY)).toBe(0);
    expect(habitLongest(db, h, TODAY)).toBe(0);
  });
  it('a schedule change preserves earlier results (Mon–Fri until Dec 10, daily afterwards)', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-11-30', [
      { from: '2026-11-30', days: [1, 2, 3, 4, 5] },
      { from: '2026-12-10', days: [0, 1, 2, 3, 4, 5, 6] },
    ]);
    // weekend before the change is neutral, weekend after counts as due
    expect(habitDue(h, '2026-12-05')).toBe(false);
    expect(habitDue(h, '2026-12-06')).toBe(false);
    expect(habitDue(h, '2026-12-12')).toBe(true);
    expect(habitDue(h, '2026-12-13')).toBe(true);
    expect(habitDaysOn(h, '2026-12-09')).toEqual([1, 2, 3, 4, 5]);
    expect(habitDaysOn(h, '2026-12-10')).toEqual([0, 1, 2, 3, 4, 5, 6]);

    // every scheduled day done: 5 + 5 weekdays, then Sat, Sun, Mon under the new schedule
    logHabit(db, 'h', ...dateRange('2026-11-30', '2026-12-04'), ...dateRange('2026-12-07', '2026-12-11'), '2026-12-12', '2026-12-13', '2026-12-14');
    expect(habitStreak(db, h, TODAY)).toBe(13);

    // missing the weekend AFTER the change breaks it …
    unlogHabit(db, 'h', '2026-12-12');
    expect(habitStreak(db, h, TODAY)).toBe(2);
    // … while the un-logged weekend BEFORE the change never did
    logHabit(db, 'h', '2026-12-12');
    expect(habitDone(db, 'h', '2026-12-05')).toBe(false);
    expect(habitStreak(db, h, TODAY)).toBe(13);
  });
  it('corrections on prior days change the streak', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-11-09');
    logHabit(db, 'h', '2026-12-10', '2026-12-11', '2026-12-13', '2026-12-14');
    expect(habitStreak(db, h, TODAY)).toBe(2);
    logHabit(db, 'h', '2026-12-12'); // "I did do it on Saturday"
    expect(habitStreak(db, h, TODAY)).toBe(5);
    unlogHabit(db, 'h', '2026-12-13'); // "…but not on Sunday"
    expect(habitStreak(db, h, TODAY)).toBe(1);
  });
  it('habitLongest finds the best run, ignoring off days and an unfinished today', () => {
    const db = emptyDb();
    const h = putHabit(db, 'h', '2026-11-30', [{ from: '2026-11-30', days: [1, 2, 3, 4, 5] }]);
    // run of 6 scheduled days across a weekend, a miss on Tue Dec 8, then 2
    logHabit(db, 'h', ...dateRange('2026-11-30', '2026-12-04'), '2026-12-07', '2026-12-11', '2026-12-14');
    expect(habitLongest(db, h, TODAY)).toBe(6);
    expect(habitStreak(db, h, TODAY)).toBe(2);
    logHabit(db, 'h', '2026-12-08', '2026-12-09', '2026-12-10');
    expect(habitLongest(db, h, TODAY)).toBe(11);
  });
  it('fixture streaks: 1, 5, 4, 5', () => {
    const db = fixtureDay();
    expect(activeHabits(db).map((h) => habitStreak(db, h, TODAY))).toEqual([1, 5, 4, 5]);
  });
});

describe('trackers', () => {
  it('per-day selectors', () => {
    const db = fixtureDay();
    expect(waterOn(db, TODAY)).toBe(5);
    expect(waterOn(db, '2026-12-14')).toBe(0);
    expect(sleepOn(db, TODAY)).toBe(7.5);
    expect(sleepOn(db, '2026-12-01')).toBeNull();
    expect(moveOn(db, TODAY)).toBe(20);
    expect(moveEntriesOn(db, TODAY).map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(pagesOn(db, TODAY)).toBe(10);
    expect(bookPages(db, 'b1')).toBe(10);
  });
  it('pagesOn sums across books; bookPages sums across days', () => {
    const db = emptyDb();
    setPages(db, 'a', TODAY, 10);
    setPages(db, 'b', TODAY, 7);
    setPages(db, 'a', '2026-12-14', 25);
    expect(pagesOn(db, TODAY)).toBe(17);
    expect(bookPages(db, 'a')).toBe(35);
    expect(bookPages(db, 'b')).toBe(7);
  });
  it('sleepWeek returns the seven dates ending today, oldest first, with weekday letters', () => {
    const week = sleepWeek(fixtureDay(), TODAY);
    expect(week.map((d) => d.date)).toEqual(dateRange('2026-12-09', '2026-12-15'));
    expect(week.map((d) => d.label).join('')).toBe('WTFSSMT');
    expect(week.map((d) => d.hours)).toEqual([7.1, 7.8, 8.5, 6.6, 8.1, 9.0, 7.5]);
  });
  it('sleepWeek crosses the year boundary', () => {
    expect(sleepWeek(emptyDb(), '2027-01-02').map((d) => d.date)).toEqual(dateRange('2026-12-27', '2027-01-02'));
  });
  it('fixture seven-night mean is 7.8 h', () => {
    const mean = sleepMean(sleepWeek(fixtureDay(), TODAY));
    expect(mean).not.toBeNull();
    expect(Math.round(mean! * 10) / 10).toBe(7.8);
    expect(mean!.toFixed(1)).toBe('7.8');
  });
  it('sleepMean ignores missing nights', () => {
    const db = emptyDb();
    setSleep(db, TODAY, 8);
    setSleep(db, '2026-12-13', 6);
    const week = sleepWeek(db, TODAY);
    expect(week.filter((d) => d.hours === null)).toHaveLength(5);
    expect(sleepMean(week)).toBe(7);
  });
  it('sleepMean distinguishes a missing entry from zero hours', () => {
    const db = emptyDb();
    setSleep(db, TODAY, 8);
    expect(sleepMean(sleepWeek(db, TODAY))).toBe(8);
    setSleep(db, '2026-12-14', 0); // an explicit all-nighter counts
    expect(sleepOn(db, '2026-12-14')).toBe(0);
    expect(sleepMean(sleepWeek(db, TODAY))).toBe(4);
    expect(sleepMean(sleepWeek(emptyDb(), TODAY))).toBeNull();
  });
});

describe('nextUp', () => {
  it('fixture: at 1:27pm the next pickup is the dry cleaning at 4:30pm', () => {
    const next = nextUp(fixtureDay(), TODAY, NOW_MIN);
    expect(next).toMatchObject({ taskId: 'clean', time: '16:30', title: 'Pick up the dry cleaning' });
  });
  it('is strictly after now: an item starting this very minute is not "ahead"', () => {
    const db = emptyDb();
    putTask(db, 'a', { date: TODAY, time: '13:27' });
    putTask(db, 'b', { date: TODAY, time: '13:28' });
    expect(nextUp(db, TODAY, NOW_MIN)?.taskId).toBe('b');
    expect(nextUp(db, TODAY, NOW_MIN - 1)?.taskId).toBe('a');
  });
  it('skips finished and untimed items', () => {
    const db = emptyDb();
    putTask(db, 'allday', { date: TODAY });
    putTask(db, 'done', { date: TODAY, time: '14:00' });
    putTask(db, 'open', { date: TODAY, time: '15:00' });
    putCompletion(db, 'done', 'once', TODAY);
    expect(nextUp(db, TODAY, NOW_MIN)?.taskId).toBe('open');
  });
  it('includes series occurrences and respects a moved time', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-01', time: '12:00', rrule: rule('daily') });
    expect(nextUp(db, TODAY, NOW_MIN)).toBeNull();
    putException(db, 'walk', TODAY, { time: '18:00' });
    expect(nextUp(db, TODAY, NOW_MIN)).toMatchObject({ taskId: 'walk', occ: TODAY, time: '18:00' });
  });
  it('null when nothing is ahead', () => {
    expect(nextUp(emptyDb(), TODAY, NOW_MIN)).toBeNull();
    expect(nextUp(fixtureDay(), TODAY, 18 * 60)).toBeNull();
    expect(nextUp(fixtureDay(), TODAY, 17 * 60)?.taskId).toBe('walk');
  });
});

describe('wheelStats', () => {
  it('fixture: mean 6.6 and Fun is lowest', () => {
    const w = wheelStats(fixtureDay(), 2027);
    expect(w.rated).toBe(8);
    expect(w.mean!.toFixed(1)).toBe('6.6');
    expect(Math.round(w.mean! * 10) / 10).toBe(6.6);
    expect(w.lowest).toEqual(['Fun']);
    expect(w.values).toEqual({ Body: 6, Mind: 7, Work: 8, Money: 6, Love: 8, Family: 7, Fun: 4, Growth: 7 });
  });
  it('ties return every lowest area, in wheel order', () => {
    const db = emptyDb();
    putRating(db, 2027, 'Money', 3);
    putRating(db, 2027, 'Body', 3);
    putRating(db, 2027, 'Work', 9);
    expect(wheelStats(db, 2027).lowest).toEqual(['Body', 'Money']);
  });
  it('unrated areas are ignored, not treated as zero', () => {
    const db = emptyDb();
    putRating(db, 2027, 'Work', 8);
    putRating(db, 2027, 'Love', 6);
    const w = wheelStats(db, 2027);
    expect(w.rated).toBe(2);
    expect(w.mean).toBe(7);
    expect(w.lowest).toEqual(['Love']);
    expect(w.values.Body).toBeNull();
  });
  it('empty state: no mean and no lowest', () => {
    expect(wheelStats(emptyDb(), 2027)).toMatchObject({ rated: 0, mean: null, lowest: [] });
  });
  it('ratings are independent per year', () => {
    const db = fixtureDay();
    putRating(db, 2026, 'Fun', 9);
    putRating(db, 2026, 'Body', 2);
    const y26 = wheelStats(db, 2026);
    const y27 = wheelStats(db, 2027);
    expect(y26).toMatchObject({ rated: 2, mean: 5.5, lowest: ['Body'] });
    expect(y27.lowest).toEqual(['Fun']);
    expect(y27.values.Fun).toBe(4);
    expect(wheelStats(db, 2028).rated).toBe(0);
  });
});

describe('yearHeatmap', () => {
  it('365 cells for 2026 and 366 for 2028', () => {
    const a = yearHeatmap(emptyDb(), 2026, TODAY, 1);
    const b = yearHeatmap(emptyDb(), 2028, TODAY, 1);
    expect(a.cells).toHaveLength(365);
    expect(b.cells).toHaveLength(366);
    expect([a.cells[0].date, a.cells[364].date]).toEqual(['2026-01-01', '2026-12-31']);
    expect([b.cells[0].date, b.cells[365].date]).toEqual(['2028-01-01', '2028-12-31']);
    expect(b.cells.some((c) => c.date === '2028-02-29')).toBe(true);
    expect(a.cells.some((c) => c.date === '2026-02-29')).toBe(false);
  });
  it('first cell row is the weekday offset (2026-01-01 is a Thursday)', () => {
    expect(yearHeatmap(emptyDb(), 2026, TODAY, 1).cells[0]).toMatchObject({ col: 0, row: 3 }); // Mon-start: Thu is row 3
    expect(yearHeatmap(emptyDb(), 2026, TODAY, 0).cells[0]).toMatchObject({ col: 0, row: 4 }); // Sun-start: Thu is row 4
    // 2028-01-01 is a Saturday
    expect(yearHeatmap(emptyDb(), 2028, TODAY, 1).cells[0]).toMatchObject({ col: 0, row: 5 });
    expect(yearHeatmap(emptyDb(), 2028, TODAY, 0).cells[0]).toMatchObject({ col: 0, row: 6 });
  });
  it('every cell row matches its weekday and columns advance at the week start', () => {
    for (const weekStart of [0, 1]) {
      const map = yearHeatmap(emptyDb(), 2026, TODAY, weekStart);
      for (const c of map.cells) expect(c.row).toBe((weekday(c.date) - weekStart + 7) % 7);
      for (let i = 1; i < map.cells.length; i++) {
        const prev = map.cells[i - 1];
        const cur = map.cells[i];
        expect(cur.col).toBe(cur.row === 0 ? prev.col + 1 : prev.col);
      }
      expect(map.columns).toBe(map.cells[map.cells.length - 1].col + 1);
    }
  });
  it('column counts', () => {
    expect(yearHeatmap(emptyDb(), 2026, TODAY, 1).columns).toBe(53);
    expect(yearHeatmap(emptyDb(), 2026, TODAY, 0).columns).toBe(53);
    expect(yearHeatmap(emptyDb(), 2028, TODAY, 1).columns).toBe(53);
    expect(yearHeatmap(emptyDb(), 2028, TODAY, 0).columns).toBe(54); // Sat Jan 1 alone + 52 weeks + Sun Dec 31 alone
  });
  it('flags today and future dates', () => {
    const map = yearHeatmap(emptyDb(), 2026, TODAY, 1);
    expect(map.cells.filter((c) => c.today).map((c) => c.date)).toEqual([TODAY]);
    expect(map.cells.filter((c) => c.future)).toHaveLength(16); // Dec 16 – 31
    expect(map.cells.find((c) => c.date === '2026-12-14')).toMatchObject({ today: false, future: false });
    // a whole year ahead is all future, and has no "today"
    const next = yearHeatmap(emptyDb(), 2027, TODAY, 1);
    expect(next.cells.every((c) => c.future && !c.today)).toBe(true);
  });
  it('counts each logged date once, even with several logs', () => {
    const db = emptyDb();
    setWater(db, '2026-12-01', 3);
    setSleep(db, '2026-12-01', 7);
    addMove(db, 'm1', '2026-12-01', 10);
    addMove(db, 'm2', '2026-12-01', 10);
    db.journal['2026-12-02'] = { id: '2026-12-02', date: '2026-12-02', text: 'A line', updatedAt: ISO };
    const map = yearHeatmap(db, 2026, TODAY, 1);
    expect(map.logged).toBe(2);
    expect(map.cells.find((c) => c.date === '2026-12-01')!.kinds.sort()).toEqual(['move', 'sleep', 'water']);
    expect(map.cells.find((c) => c.date === '2026-12-01')!.level).toBe(2);
    expect(map.cells.find((c) => c.date === '2026-12-03')).toMatchObject({ kinds: [], level: 0 });
  });
  it('empty scheduled dates alone do not count', () => {
    const db = emptyDb();
    putTask(db, 'once', { date: '2026-12-03', time: '09:00' });
    putTask(db, 'daily', { date: '2026-12-01', time: '18:00', rrule: rule('daily') });
    putPriority(db, 'p', '2026-12-03', { title: 'Not done' });
    putHabit(db, 'h', '2026-12-01');
    expect(yearHeatmap(db, 2026, TODAY, 1).logged).toBe(0);
    putCompletion(db, 'daily', '2026-12-03', '2026-12-03');
    const map = yearHeatmap(db, 2026, TODAY, 1);
    expect(map.logged).toBe(1);
    expect(map.cells.find((c) => c.date === '2026-12-03')!.kinds).toEqual(['tasks']);
  });
  it('fixture history: every date from Nov 9 through Dec 15 gives 37 logged days', () => {
    const db = emptyDb();
    for (const d of dateRange('2026-11-09', '2026-12-15')) {
      setSleep(db, d, 7.5);
      setWater(db, d, 5);
    }
    const map = yearHeatmap(db, 2026, TODAY, 1);
    expect(map.logged).toBe(37);
    // the planning year shown next to it has no history of its own
    expect(yearHeatmap(db, 2027, TODAY, 1).logged).toBe(0);
  });
  it('only that year is counted', () => {
    const db = emptyDb();
    setWater(db, '2025-12-31', 1);
    setWater(db, '2026-01-01', 1);
    setWater(db, '2026-12-31', 1);
    setWater(db, '2027-01-01', 1);
    expect(yearHeatmap(db, 2026, '2027-06-01', 1).logged).toBe(2);
  });
});

describe('activityByDay and levelFor', () => {
  it('reports each kind of log', () => {
    const db = emptyDb();
    const d = '2026-12-01';
    putTask(db, 't', { date: d });
    putCompletion(db, 't', 'once', d);
    putPriority(db, 'p', d, { done: true });
    putHabit(db, 'h', d);
    logHabit(db, 'h', d);
    setWater(db, d, 1);
    setSleep(db, d, 7);
    addMove(db, 'm', d, 5);
    setPages(db, 'b', d, 3);
    db.checkins[d] = { id: d, date: d, mood: 4, energy: null, updatedAt: ISO };
    db.journal[d] = { id: d, date: d, text: 'hello', updatedAt: ISO };
    expect([...activityByDay(db).get(d)!].sort()).toEqual(['check-in', 'habits', 'journal', 'move', 'reading', 'sleep', 'tasks', 'top 3', 'water']);
  });
  it('a completion counts toward its `day`, not the task date', () => {
    const db = emptyDb();
    putTask(db, 'list-item');
    putCompletion(db, 'list-item', 'once', '2026-12-07');
    expect([...activityByDay(db).keys()]).toEqual(['2026-12-07']);
  });
  it('zero-valued or blank records are not activity', () => {
    const db = emptyDb();
    const d = '2026-12-01';
    setWater(db, d, 0);
    db.journal[d] = { id: d, date: d, text: '   ', updatedAt: ISO };
    putPriority(db, 'open', d);
    putTask(db, 't', { date: d });
    putPriority(db, 'linked', d, { taskId: 't', occ: 'once', done: true }); // linked priorities count through the task's completion only
    expect(activityByDay(db).has(d)).toBe(false);
    setSleep(db, d, 0); // an explicit sleep entry is a log even at 0 h
    expect([...activityByDay(db).get(d)!]).toEqual(['sleep']);
  });
  it('levelFor thresholds', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(levelFor)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 4]);
    expect(levelFor(-1)).toBe(0);
  });
});

describe('goals, counters and planning year', () => {
  it('goalProgress for a goal with steps', () => {
    const db = emptyDb();
    db.goals.g = { id: 'g', year: 2027, title: 'Run a 10k', description: '', area: 'Body', order: 1, done: false, completedAt: null, createdAt: ISO };
    const step = (id: string, done: boolean) => (db.goalSteps[id] = { id, goalId: 'g', title: id, done, doneAt: done ? ISO : null, order: 1 });
    step('s1', true);
    step('s2', false);
    step('s3', false);
    step('s4', true);
    expect(goalProgress(db, 'g')).toEqual({ done: 2, total: 4, fraction: 0.5, complete: false });
    step('s2', true);
    step('s3', true);
    expect(goalProgress(db, 'g')).toEqual({ done: 4, total: 4, fraction: 1, complete: true });
  });
  it('goalProgress for a goal without steps uses its own done flag', () => {
    const db = emptyDb();
    db.goals.g = { id: 'g', year: 2027, title: 'Visit Lisbon', description: '', area: null, order: 1, done: false, completedAt: null, createdAt: ISO };
    expect(goalProgress(db, 'g')).toEqual({ done: 0, total: 1, fraction: 0, complete: false });
    db.goals.g = { ...db.goals.g, done: true, completedAt: ISO };
    expect(goalProgress(db, 'g')).toEqual({ done: 1, total: 1, fraction: 1, complete: true });
  });
  it("steps belonging to another goal don't leak in", () => {
    const db = emptyDb();
    db.goals.a = { id: 'a', year: 2027, title: 'A', description: '', area: null, order: 1, done: false, completedAt: null, createdAt: ISO };
    db.goalSteps.s = { id: 's', goalId: 'other', title: 's', done: true, doneAt: ISO, order: 1 };
    expect(goalProgress(db, 'a')).toMatchObject({ total: 1, complete: false });
  });
  it('counterDays counts elapsed calendar days and is never negative', () => {
    expect(counterDays('2026-12-15', '2026-12-15')).toBe(0);
    expect(counterDays('2026-12-14', '2026-12-15')).toBe(1);
    expect(counterDays('2026-01-01', '2026-12-15')).toBe(348);
    expect(counterDays('2025-12-15', '2026-12-15')).toBe(365);
    expect(counterDays('2026-12-31', '2027-01-01')).toBe(1);
    expect(counterDays('2026-12-20', '2026-12-15')).toBe(0); // a start date in the future
  });
  it('suggestedPlanningYear: next year during December, otherwise the current year', () => {
    expect(suggestedPlanningYear('2026-12-15')).toBe(2027);
    expect(suggestedPlanningYear('2026-12-01')).toBe(2027);
    expect(suggestedPlanningYear('2026-12-31')).toBe(2027);
    expect(suggestedPlanningYear('2026-11-30')).toBe(2026);
    expect(suggestedPlanningYear('2027-01-01')).toBe(2027);
    expect(suggestedPlanningYear('2026-06-15')).toBe(2026);
  });
});
