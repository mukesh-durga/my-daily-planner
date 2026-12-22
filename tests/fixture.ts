// Reference fixture (reference-state.json adapted to the real schema).
// TEST / QA ONLY — never bundled into the app, never loaded into live data.
import ref from '../reference-state.json' with { type: 'json' };
import { makeBackup, recordsToDb, type BackupFile, type RecordsByCollection } from '../src/domain/backup';
import { addDays } from '../src/domain/dates';
import { COLLECTIONS, LIFE_AREAS, type LifeArea } from '../src/domain/types';

export const FIXTURE_CLOCK = ref.clock; // 2026-12-15T13:27:00-05:00
export const FIXTURE_TZ = ref.timeZone;
export const TODAY = '2026-12-15';
const AT = '2026-12-15T18:27:00.000Z';
const START = ref.history.logEveryDateFrom; // 2026-11-09

export function buildFixtureRecords(): RecordsByCollection {
  const r = {} as RecordsByCollection;
  for (const c of COLLECTIONS) r[c] = [];
  const iso = (date: string, hhmm = '12:00') => `${date}T${hhmm}:00.000Z`;

  r.settings.push({
    id: 'main', name: ref.name, timeZone: ref.timeZone, dateFormat: 'mdy', hour12: true, weekStart: 1, planningYear: null, historyYear: null,
    onboardingDone: true, motion: 'system', currentBookId: 'book-atomic', captureDraft: ref.captureDraft, themePreset: 'ember', themeOverrides: {},
    lastBackupAt: AT, overdueDismissed: null, updatedAt: AT,
  });

  let order = 1;
  const task = (id: string, title: string, date: string | null, time: string | null, durationMin: number | null, rrule: unknown = null) => {
    r.tasks.push({ id, title, notes: '', date, time, durationMin, rrule, order: order++, source: '', createdAt: iso(START, '09:00'), updatedAt: iso(START, '09:00') });
  };
  const done = (taskId: string, occ: string, day: string) => r.completions.push({ id: `${taskId}@${occ}`, taskId, occ, day, doneAt: iso(day, '17:00') });

  // series
  task('pages', 'Morning pages', START, '07:30', 30, { freq: 'daily', interval: 1 });
  task('deep', 'Deep work', START, '09:00', 120, { freq: 'weekly', interval: 1, byDay: [1, 2, 3, 4, 5] });
  task('walk', 'Walk', START, '18:00', 30, { freq: 'daily', interval: 1 });
  task('gym', 'Gym', '2026-12-14', '07:00', 60, { freq: 'weekly', interval: 1, byDay: [1, 3, 5] });
  // one-offs this week
  task('team', 'Team call', TODAY, '11:30', 45);
  task('lunch', 'Lunch with Sam', TODAY, '13:00', 60);
  task('clean', 'Pick up the dry cleaning', TODAY, '16:30', null);
  task('dinner', 'Dinner with friends', '2026-12-17', '19:30', 90);
  task('dentist', 'Dentist', '2026-12-18', '15:00', 60);
  task('mom', 'Call Mom', '2026-12-19', '10:00', 30);
  task('reset', 'Sunday reset', '2026-12-20', '17:00', 60);
  // The List
  ref.openList.forEach((title, i) => task(`list-${i + 1}`, title, null, null, null));

  // Tuesday: 3 of 6 done. Monday: everything done.
  done('pages', TODAY, TODAY);
  done('deep', TODAY, TODAY);
  done('team', 'once', TODAY);
  for (const id of ['gym', 'pages', 'deep', 'walk']) done(id, '2026-12-14', '2026-12-14');

  ref.topThree.forEach((p, i) =>
    r.priorities.push({ id: `pri-${i + 1}`, date: TODAY, order: i + 1, title: p.title, taskId: null, occ: null, done: p.done, doneAt: p.done ? AT : null, createdAt: iso(TODAY, '12:30') }),
  );

  // habits: streaks 1 / 5 / 4 / 5, one of four done today
  const habit = (id: string, title: string, i: number, doneDates: string[]) => {
    r.habits.push({ id, title, schedules: [{ from: START, days: [0, 1, 2, 3, 4, 5, 6] }], order: i, startDate: START, archivedAt: null, createdAt: iso(START, '09:00') });
    for (const d of doneDates) r.habitLogs.push({ id: `${id}@${d}`, habitId: id, date: d, at: iso(d, '22:00') });
  };
  const span = (from: string, to: string) => {
    const out: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  };
  habit('h-move', 'Move for 30 minutes', 1, [...span('2026-12-08', '2026-12-13'), TODAY]);
  habit('h-read', 'Read before bed', 2, span('2026-12-10', '2026-12-14'));
  habit('h-phone', 'Phone down by 10', 3, span('2026-12-11', '2026-12-14'));
  habit('h-plan', 'Plan tomorrow', 4, span('2026-12-10', '2026-12-14'));

  // history: something logged on every date from Nov 9 through Dec 15 (37 days)
  const days = span(START, ref.history.through);
  days.forEach((d, i) => {
    const isToday = d === TODAY;
    r.water.push({ id: d, date: d, count: isToday ? ref.water.glasses : 4 + (i % 5), updatedAt: iso(d, '20:00') });
    if (!isToday && i % 2 === 0) r.moves.push({ id: `mv-${d}`, date: d, minutes: 20 + (i % 3) * 10, at: iso(d, '18:30') });
    if (!isToday && i % 3 === 0) r.checkins.push({ id: d, date: d, mood: 3 + (i % 3), energy: 2 + (i % 4), updatedAt: iso(d, '21:00') });
    if (!isToday && i % 4 === 0) r.journal.push({ id: d, date: d, text: 'A steady day.', updatedAt: iso(d, '21:30') });
    if (!isToday && i % 5 === 1) r.reading.push({ id: `book-atomic@${d}`, bookId: 'book-atomic', date: d, pages: 12 + (i % 4) * 4, updatedAt: iso(d, '22:30') });
  });
  // sleep: the last seven nights exactly as specified, lighter history before
  ref.sleep.hoursOldestFirst.forEach((hours, i) => {
    const d = addDays(TODAY, i - 6);
    r.sleep.push({ id: d, date: d, hours, updatedAt: iso(d, '08:00') });
  });
  days.slice(0, -7).forEach((d, i) => {
    if (i % 2 === 1) r.sleep.push({ id: d, date: d, hours: 6.5 + (i % 4) * 0.5, updatedAt: iso(d, '08:00') });
  });

  // today
  ref.move.minuteEntries.forEach((minutes, i) => r.moves.push({ id: `mv-today-${i}`, date: TODAY, minutes, at: `2026-12-15T1${3 + i}:00:00.000Z` }));
  r.books.push({ id: 'book-atomic', title: ref.reading.book, author: 'James Clear', totalPages: 320, startedOn: '2026-11-10', finishedOn: null, createdAt: iso('2026-11-10') });
  r.reading.push({ id: `book-atomic@${TODAY}`, bookId: 'book-atomic', date: TODAY, pages: ref.reading.pages, updatedAt: AT });
  r.checkins.push({ id: TODAY, date: TODAY, mood: 4, energy: 3, updatedAt: AT });
  r.journal.push({ id: TODAY, date: TODAY, text: 'A quiet afternoon in Brooklyn.', updatedAt: AT });
  for (const kind of ['water', 'sleep', 'move', 'read'] as const) {
    const value = { water: ref.water.target, sleep: ref.sleep.target, move: ref.move.target, read: ref.reading.target }[kind];
    r.targets.push({ id: `${kind}@1970-01-01`, kind, from: '1970-01-01', value, enabled: true });
  }

  // quit counters
  r.counters.push({ id: 'c-soda', name: 'No soda', startDate: '2026-11-29', order: 1, archivedAt: null, createdAt: iso('2026-11-29') });
  r.counters.push({ id: 'c-scroll', name: 'No late scrolling', startDate: '2026-11-03', order: 2, archivedAt: null, createdAt: iso('2026-11-03') });

  // year
  r.yearPlans.push({ id: String(ref.yearPlan.year), year: ref.yearPlan.year, word: ref.yearPlan.word, line: ref.yearPlan.line, reflection: '', updatedAt: AT });
  for (const area of LIFE_AREAS) {
    r.ratings.push({ id: `${ref.yearPlan.year}@${area}`, year: ref.yearPlan.year, area, value: (ref.yearPlan.ratings as Record<LifeArea, number>)[area], updatedAt: AT });
  }
  const goal = (id: string, title: string, area: LifeArea, i: number, steps: Array<[string, boolean]>) => {
    r.goals.push({ id, year: ref.yearPlan.year, title, description: '', area, order: i, done: false, completedAt: null, createdAt: AT });
    steps.forEach(([t, d], k) => r.goalSteps.push({ id: `${id}-s${k + 1}`, goalId: id, title: t, done: d, doneAt: d ? AT : null, order: k + 1 }));
  };
  goal('g-run', 'Run a 5K', 'Body', 1, [['Build a consistent running habit', true], ['Run 3K without stopping', true], ['Sign up for a race', false], ['Run a 5K under 30 minutes', false]]);
  goal('g-read', 'Read 12 books', 'Mind', 2, [['Pick a reading list', true], ['Read 20 pages a day', true], ['Finish book one', true], ['Read at least 1 book per month', false], ['Write a line about each', false]]);
  goal('g-save', 'Build a three-month cushion', 'Money', 3, [['Track every expense for a month', true], ['Automate a weekly transfer', false], ['Reach month one', false]]);
  return r;
}

export function buildFixtureBackup(): BackupFile {
  return makeBackup(recordsToDb(buildFixtureRecords()), 'fixture', new Date(AT));
}
