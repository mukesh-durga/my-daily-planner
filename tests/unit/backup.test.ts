import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as actions from '../../src/data/actions';
import { MemoryRepository } from '../../src/data/memoryRepository';
import { PlannerStore } from '../../src/data/store';
import {
  backupFilename, checkBackup, checkBackupText, COLLECTION_LABELS, countRecords, dbToRecords, makeBackup, MAX_BACKUP_BYTES,
  MAX_RECORDS, recordsToDb, type BackupFile,
} from '../../src/domain/backup';
import { occurrencesInRange } from '../../src/domain/recurrence';
import { dayScore, wheelStats, yearHeatmap } from '../../src/domain/stats';
import { APP_ID, COLLECTIONS, SCHEMA_VERSION, type CollectionName, type Db } from '../../src/domain/types';
import { byId, clearToasts, makeStore, NY, TODAY } from './helpers';

const NOW = new Date('2026-12-15T18:27:00Z');
const XSS = '<script>alert("x")</script><img src=x onerror=alert(1)> & </textarea>';

let source: PlannerStore;
let backup: BackupFile;
let text: string;

/** Use the real actions to put at least one record in every collection. */
async function populate(): Promise<PlannerStore> {
  const { store, setClock } = await makeStore();
  actions.updateSettings({
    name: 'Alex', weekStart: 0, hour12: false, dateFormat: 'dmy', onboardingDone: true, planningYear: 2027, historyYear: 2026,
    themePreset: 'violet', themeOverrides: { accent: '#12AB56', glass: 0.5, blur: 8, radius: 12, texture: false }, captureDraft: 'unsorted thought\nsecond line',
  });
  // tasks: list item, single, series with a moved + a cancelled exception and completions
  const listItem = actions.addTask({ title: XSS, date: null, time: null, durationMin: null, rrule: null, source: 'raw text' });
  const dentist = actions.addTask({ title: 'Dentist', notes: 'bring card', date: TODAY, time: '16:00', durationMin: null, rrule: null });
  const walk = actions.addTask({ title: 'Walk', date: '2026-12-01', time: '18:00', durationMin: 30, rrule: { freq: 'daily', interval: 1 } });
  actions.addTask({ title: 'Gym', date: '2026-12-16', time: '07:00', durationMin: 60, rrule: { freq: 'weekly', interval: 1, byDay: [1, 3, 5], until: '2027-03-31' } });
  actions.addTask({ title: 'Uncompleted future thing', date: '2027-01-20', time: null, durationMin: null, rrule: null });
  actions.moveOccurrence({ taskId: walk, occ: '2026-12-10' }, '2026-12-11', '09:00');
  actions.editOccurrence({ taskId: walk, occ: '2026-12-12' }, { title: 'Long walk', durationMin: 90 }, 'one');
  actions.deleteOccurrence({ taskId: walk, occ: '2026-12-13' }, 'one');
  actions.toggleDone(walk, '2026-12-10', '2026-12-11');
  actions.toggleDone(walk, '2026-12-14', '2026-12-14');
  actions.toggleDone(dentist, 'once');
  actions.toggleDone(listItem, 'once');
  // priorities
  actions.addPriority(TODAY, { taskId: dentist, occ: 'once', title: 'Dentist' });
  actions.addPriority(TODAY, { title: 'Finish the proposal' });
  actions.togglePriority(Object.values(store.db.priorities).find((p) => !p.taskId)!.id);
  // habits with a schedule change and logs
  const habit = actions.addHabit('Read before bed', [1, 2, 3, 4, 5], '2026-11-09');
  actions.updateHabit(habit, { days: [0, 1, 2, 3, 4, 5, 6] });
  actions.toggleHabit(habit, '2026-12-14');
  actions.toggleHabit(habit, TODAY);
  actions.archiveHabit(actions.addHabit('Old habit', undefined, '2026-11-01'));
  // trackers
  actions.addWater(TODAY, 5);
  actions.addWater('2026-12-14', 9);
  actions.setSleep(TODAY, 7.5);
  actions.setSleep('2026-12-14', 0);
  actions.addMove(TODAY, 10);
  actions.addMove(TODAY, 10);
  actions.setCheckin(TODAY, { mood: 4 });
  actions.setCheckin('2026-12-14', { mood: 2, energy: 5 });
  const book = actions.addBook('Atomic Habits', 'James Clear', 320);
  actions.addPages(TODAY, 10);
  actions.addPages('2026-12-14', 22);
  actions.finishBook(actions.addBook('Finished book', '', null, false));
  actions.setCurrentBook(book);
  actions.setTarget('water', 6, true, '2026-12-01');
  actions.setTarget('sleep', 7.5);
  actions.setTarget('read', 20, false, '2026-12-10');
  // counters with reset history
  const counter = actions.addCounter('No sugar', '2026-10-01');
  actions.resetCounter(counter);
  actions.addCounter('No doomscrolling', '2026-12-01');
  // journal, notes
  actions.setJournal(TODAY, 'Line one\nLine two — “quotes” & <b>not bold</b>');
  actions.setJournal('2026-12-14', 'Yesterday');
  const note = actions.createNote('Ideas', 'first\n\nsecond paragraph\n\ttabbed 🙂');
  actions.updateNote(note, { pinned: true });
  actions.trashNote(actions.createNote('Trashed', XSS));
  // year
  actions.setYearPlan(2027, { word: 'Steady', line: 'Small things, done every day.', reflection: 'A full year.' });
  actions.setYearPlan(2026, { word: 'Begin' });
  const ratings = { Body: 6, Mind: 7, Work: 8, Money: 6, Love: 8, Family: 7, Fun: 4, Growth: 7 } as const;
  for (const [area, value] of Object.entries(ratings)) actions.setRating(2027, area as keyof typeof ratings, value);
  actions.setRating(2026, 'Fun', 9);
  const goal = actions.addGoal(2027, { title: 'Run a 10k', description: 'By June', area: 'Body', steps: ['Buy shoes', 'Run 5k'] });
  actions.updateStep(Object.values(store.db.goalSteps).find((s) => s.goalId === goal && s.order === 1)!.id, { done: true });
  actions.updateGoal(actions.addGoal(2027, { title: 'Visit Lisbon' }), { done: true });
  setClock('2026-12-15T18:30:00Z');
  actions.updateSettings({ lastBackupAt: '2026-12-01T10:00:00.000Z' });
  await store.flush();
  clearToasts();
  return store;
}

async function freshStore(): Promise<PlannerStore> {
  const store = new PlannerStore(new MemoryRepository(), { now: () => NOW, flushDelay: 0, retryDelay: 0 });
  await store.init();
  await store.flush();
  return store;
}

function expectSameDb(actual: Db, expected: Db) {
  for (const c of COLLECTIONS) {
    expect(byId(Object.values(actual[c]) as Array<{ id: string }>), c).toEqual(byId(Object.values(expected[c]) as Array<{ id: string }>));
  }
}

/** A deep, mutable copy of the good backup. */
const good = (): any => JSON.parse(text);
const reject = (mutate: (b: any) => void): string => {
  const b = good();
  mutate(b);
  const res = checkBackupText(JSON.stringify(b));
  expect(res.ok).toBe(false);
  return res.ok ? '' : res.error;
};

beforeAll(async () => {
  source = await populate();
  backup = makeBackup(source.db, 'browser', NOW);
  text = JSON.stringify(backup, null, 2);
});

afterAll(() => {
  clearToasts();
  source.dispose();
});

describe('makeBackup', () => {
  it('the populated source has at least one record in every collection', () => {
    for (const c of COLLECTIONS) expect(Object.keys(source.db[c]).length, c).toBeGreaterThan(0);
    expect(Object.values(source.db.exceptions).some((e) => e.cancelled)).toBe(true);
    expect(Object.values(source.db.exceptions).some((e) => e.date && e.date !== e.origDate)).toBe(true);
    expect(Object.keys(source.db.counterResets)).toHaveLength(1);
    expect(source.db.settings.main.themeOverrides).toEqual({ accent: '#12AB56', glass: 0.5, blur: 8, radius: 12, texture: false });
  });
  it('writes a dated, versioned envelope', () => {
    expect(backup).toMatchObject({ app: APP_ID, kind: 'backup', schemaVersion: SCHEMA_VERSION, exportedAt: '2026-12-15T18:27:00.000Z', mode: 'browser' });
    expect(Object.keys(backup.data).sort()).toEqual([...COLLECTIONS].sort());
    expect(backupFilename(TODAY, 'browser')).toBe('planner-backup-2026-12-15-browser.json');
    expect(backupFilename(TODAY, 'server')).toBe('planner-backup-2026-12-15-server.json');
  });
  it('counts are derived from the records', () => {
    for (const c of COLLECTIONS) expect(backup.counts[c], c).toBe(Object.keys(source.db[c]).length);
    expect(backup.counts).toMatchObject({ settings: 1, tasks: 5, exceptions: 3, completions: 4, priorities: 2, habits: 2, ratings: 9, goals: 2, goalSteps: 2, counters: 2, counterResets: 1, notes: 2, books: 2 });
    expect(countRecords(backup.data)).toEqual(backup.counts);
  });
  it('includes uncompleted items, recurrence exceptions, history and theme settings', () => {
    const titles = (backup.data.tasks as Array<{ title: string }>).map((t) => t.title);
    expect(titles).toContain('Uncompleted future thing');
    expect(backup.data.exceptions).toHaveLength(3);
    expect((backup.data.habits as Array<{ schedules: unknown[] }>).some((h) => h.schedules.length === 2)).toBe(true);
    expect((backup.data.targets as Array<{ id: string }>).map((t) => t.id).sort()).toEqual(['read@2026-12-10', 'sleep@2026-12-15', 'water@2026-12-01']);
    expect((backup.data.settings as Array<{ themePreset: string }>)[0].themePreset).toBe('violet');
    expect((backup.data.notes as Array<{ deletedAt: string | null }>).some((n) => n.deletedAt !== null)).toBe(true);
  });
  it('dbToRecords / recordsToDb are inverse', () => {
    expect(recordsToDb(dbToRecords(source.db))).toEqual(source.db);
    expect(recordsToDb({})).toEqual(recordsToDb(dbToRecords(recordsToDb({}))));
  });
  it('every collection has a human label for the restore preview', () => {
    for (const c of COLLECTIONS) expect(COLLECTION_LABELS[c], c).toMatch(/\S/);
  });
});

describe('backup round trip', () => {
  it('makeBackup → JSON → checkBackupText is lossless', () => {
    const check = checkBackupText(text);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.backup.data).toEqual(backup.data);
    expect(check.backup).toEqual(backup);
    expectSameDb(recordsToDb(check.backup.data), source.db);
  });
  it('compact and pretty-printed JSON, with or without surrounding whitespace, give the same result', () => {
    const a = checkBackupText(JSON.stringify(backup));
    const b = checkBackupText(`\n\n  ${text}\n`);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.backup).toEqual(b.backup);
  });
  it('the summary previews what will be restored', () => {
    const check = checkBackupText(text);
    if (!check.ok) throw new Error(check.error);
    const total = COLLECTIONS.reduce((n, c) => n + Object.keys(source.db[c]).length, 0);
    expect(check.summary).toEqual({
      exportedAt: '2026-12-15T18:27:00.000Z', mode: 'browser', schemaVersion: SCHEMA_VERSION, total, counts: backup.counts, name: 'Alex',
    });
  });
  it('counts claimed by the file are ignored and recomputed', () => {
    const b = good();
    b.counts = { tasks: 9999, bogus: 1 };
    const check = checkBackupText(JSON.stringify(b));
    expect(check.ok && check.backup.counts).toEqual(backup.counts);
  });
  it('does not mutate the parsed input', () => {
    const parsed = good();
    const copy = structuredClone(parsed);
    expect(checkBackup(parsed).ok).toBe(true);
    expect(parsed).toEqual(copy);
  });
  it('a missing section is treated as empty', () => {
    const b = good();
    delete b.data.goalSteps;
    delete b.data.journal;
    const check = checkBackupText(JSON.stringify(b));
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.backup.data.goalSteps).toEqual([]);
      expect(check.summary.counts).toMatchObject({ goalSteps: 0, journal: 0, tasks: 5 });
    }
  });
  it('a backup of a brand-new empty planner is valid', async () => {
    const empty = await freshStore();
    const check = checkBackupText(JSON.stringify(makeBackup(empty.db, 'browser', NOW)));
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.summary).toMatchObject({ total: 1, name: '' });
    empty.dispose();
  });
  it('restoring into a FRESH store yields the same records and the same derived figures', async () => {
    const check = checkBackupText(text);
    if (!check.ok) throw new Error(check.error);
    const target = await freshStore();
    const repo = target.repo as MemoryRepository;
    target.tx((t) => t.patch('settings', 'main', { name: 'Someone else' }));
    target.tx((t) => t.put('journal', { id: TODAY, date: TODAY, text: 'will be replaced', updatedAt: NOW.toISOString() }));

    await target.replaceAll(check.backup.data, 'restore');

    expectSameDb(target.db, source.db);
    expect(target.getState()).toMatchObject({ save: 'saved', pending: 0 });
    // persisted, not just in memory: a relaunch on the same repository sees it
    const relaunched = new PlannerStore(repo, { now: () => NOW, flushDelay: 0, retryDelay: 0 });
    await relaunched.init();
    expectSameDb(relaunched.db, source.db);
    // a pre-restore snapshot of the replaced data exists and is itself restorable
    expect(repo.snapshots).toHaveLength(1);
    const snap = checkBackupText(await repo.readSnapshot(repo.snapshots[0].id));
    expect(snap.ok && snap.summary.name).toBe('Someone else');
    expect(snap.ok && (snap.backup.data.journal as Array<{ text: string }>)[0].text).toBe('will be replaced');
    // derived figures are identical because they come from the records
    expect(dayScore(target.db, TODAY)).toEqual(dayScore(source.db, TODAY));
    expect(wheelStats(target.db, 2027)).toEqual(wheelStats(source.db, 2027));
    expect(yearHeatmap(target.db, 2026, TODAY, 0).logged).toBe(yearHeatmap(source.db, 2026, TODAY, 0).logged);
    const occ = (db: Db) => occurrencesInRange(db, '2026-12-01', '2026-12-31').map((o) => [o.key, o.date, o.time, o.title, o.done]);
    expect(occ(target.db)).toEqual(occ(source.db));
    expect(target.db.settings.main.timeZone).toBe(NY);
    target.dispose();
    relaunched.dispose();
  });
  it('a second export after the restore is identical to the first (stable format)', async () => {
    const check = checkBackupText(text);
    if (!check.ok) throw new Error(check.error);
    const target = await freshStore();
    await target.replaceAll(check.backup.data, 'restore');
    const again = makeBackup(target.db, 'browser', NOW);
    for (const c of COLLECTIONS) expect(byId(again.data[c] as Array<{ id: string }>), c).toEqual(byId(backup.data[c] as Array<{ id: string }>));
    expect(again.counts).toEqual(backup.counts);
    target.dispose();
  });
});

describe('portable ⇄ server transfer: `mode` is informational only', () => {
  it('the same data exported from either mode differs only in the label', () => {
    const fromBrowser = makeBackup(source.db, 'browser', NOW);
    const fromServer = makeBackup(source.db, 'server', NOW);
    expect(fromServer.data).toEqual(fromBrowser.data);
    expect({ ...fromServer, mode: 'browser' }).toEqual(fromBrowser);
  });
  it.each([
    ['browser', 'server'],
    ['server', 'browser'],
  ])('a backup made in %s mode restores into a %s-mode flow', async (from, to) => {
    const check = checkBackupText(JSON.stringify(makeBackup(source.db, from, NOW)));
    if (!check.ok) throw new Error(check.error);
    expect(check.backup.mode).toBe(from);
    expect(check.summary.mode).toBe(from);
    const target = await freshStore();
    await target.replaceAll(check.backup.data, 'restore');
    expectSameDb(target.db, source.db);
    // …and exporting from the receiving side produces the same data under its own label
    const reExport = makeBackup(target.db, to, NOW);
    expect(reExport.mode).toBe(to);
    const back = checkBackupText(JSON.stringify(reExport));
    expect(back.ok).toBe(true);
    if (back.ok) expectSameDb(recordsToDb(back.backup.data), source.db);
    target.dispose();
  });
  it('an unknown, missing or over-long mode label never blocks a restore', () => {
    for (const [mode, expected] of [['memory', 'memory'], ['something-else', 'something-else'], [undefined, 'unknown'], [42, 'unknown'], ['x'.repeat(200), 'x'.repeat(20)]] as const) {
      const b = good();
      if (mode === undefined) delete b.mode;
      else b.mode = mode;
      const check = checkBackupText(JSON.stringify(b));
      expect(check.ok, String(mode)).toBe(true);
      if (check.ok) {
        expect(check.backup.mode).toBe(expected);
        expect(check.backup.data).toEqual(backup.data);
      }
    }
  });
  it('a missing or unreadable export time falls back instead of failing', () => {
    const b = good();
    b.exportedAt = 'not a date';
    const check = checkBackupText(JSON.stringify(b));
    expect(check.ok && check.backup.exportedAt).toBe('1970-01-01T00:00:00.000Z');
  });
});

describe('malformed imports are rejected with a readable message and never throw', () => {
  const readable = (msg: string) => {
    expect(msg).toMatch(/^[A-Z].{8,}\.$/); // a sentence
    expect(msg).not.toMatch(/undefined|\[object|\bat \w+ \(|TypeError|SyntaxError/);
    expect(msg.length).toBeLessThan(200);
  };
  const bad = (input: string): string => {
    let res: ReturnType<typeof checkBackupText> | undefined;
    expect(() => { res = checkBackupText(input); }).not.toThrow();
    expect(res!.ok).toBe(false);
    const msg = res!.ok ? '' : res!.error;
    readable(msg);
    return msg;
  };

  it('empty text', () => {
    expect(bad('')).toBe('The file is empty.');
    expect(bad('   \n\t ')).toBe('The file is empty.');
  });
  it('non-JSON', () => {
    expect(bad('hello, this is not a backup')).toMatch(/not valid JSON/);
    expect(bad('<!doctype html><html><body>Planner</body></html>')).toMatch(/not valid JSON/);
    expect(bad('{app: not-another-planner}')).toMatch(/not valid JSON/);
  });
  it('truncated JSON', () => {
    expect(bad(text.slice(0, Math.floor(text.length / 2)))).toMatch(/corrupted or incomplete/);
    expect(bad(text.slice(0, -1))).toMatch(/corrupted or incomplete/);
  });
  it('valid JSON that is not an object', () => {
    for (const t of ['null', '42', '"text"', '[]', '[{"app":"not-another-planner"}]', 'true']) expect(bad(t)).toBe('Not a planner backup.');
  });
  it('wrong app id or kind', () => {
    readable(reject((b) => { b.app = 'some-other-app'; }));
    expect(reject((b) => { b.app = 'some-other-app'; })).toMatch(/not a My Daily Planner backup/);
    expect(reject((b) => { delete b.app; })).toMatch(/not a My Daily Planner backup/);
    expect(reject((b) => { b.kind = 'settings'; })).toMatch(/not a My Daily Planner backup/);
    expect(bad('{}')).toMatch(/not a My Daily Planner backup/);
  });
  it('missing or malformed data section', () => {
    expect(reject((b) => { delete b.data; })).toBe('The backup has no data section.');
    expect(reject((b) => { b.data = null; })).toBe('The backup has no data section.');
    expect(reject((b) => { b.data = []; })).toBe('The backup has no data section.');
    expect(reject((b) => { b.data = 'tasks'; })).toBe('The backup has no data section.');
  });
  it('newer schemaVersion', () => {
    const msg = reject((b) => { b.schemaVersion = SCHEMA_VERSION + 1; });
    expect(msg).toMatch(/newer planner/);
    expect(msg).toContain(String(SCHEMA_VERSION + 1));
    readable(msg);
  });
  it('missing or nonsensical schemaVersion', () => {
    for (const v of [undefined, null, '1', 0, -1, 1.5]) {
      expect(reject((b) => { if (v === undefined) delete b.schemaVersion; else b.schemaVersion = v; }), String(v)).toBe('The backup has no readable version.');
    }
  });
  it('unknown section', () => {
    const msg = reject((b) => { b.data.passwords = []; });
    expect(msg).toMatch(/Unknown section/);
    expect(msg).toContain('passwords');
    expect(reject((b) => { b.data['<script>alert(1)</script>'.repeat(20)] = []; }).length).toBeLessThan(80); // long names are clipped
  });
  it('a section that is not a list', () => {
    expect(reject((b) => { b.data.tasks = { 0: b.data.tasks[0] }; })).toMatch(/“tasks” is damaged/);
    expect(reject((b) => { b.data.water = 'lots'; })).toMatch(/“water” is damaged/);
  });
  it('a record with a wrong type', () => {
    const cases: Array<[string, (b: any) => void]> = [
      ['tasks', (b) => { b.data.tasks[0].title = 42; }],
      ['tasks', (b) => { b.data.tasks[0] = null; }],
      ['tasks', (b) => { b.data.tasks[0] = 'a task'; }],
      ['tasks', (b) => { b.data.tasks[0] = [b.data.tasks[0]]; }],
      ['tasks', (b) => { delete b.data.tasks[0].createdAt; }],
      ['tasks', (b) => { b.data.tasks[0].unexpected = true; }],
      ['tasks', (b) => { b.data.tasks[0].title = ''; }],
      ['tasks', (b) => { b.data.tasks[0].title = 'x'.repeat(301); }],
      ['water', (b) => { b.data.water[0].count = '5'; }],
      ['settings', (b) => { b.data.settings[0].hour12 = 'yes'; }],
      ['habits', (b) => { b.data.habits[0].schedules = 'daily'; }],
      ['notes', (b) => { b.data.notes[0].pinned = 1; }],
    ];
    for (const [section, mutate] of cases) {
      const msg = reject(mutate);
      expect(msg).toContain(`Section “${section}”, record 1: invalid ${section} record.`);
      readable(msg);
    }
  });
  it('invalid dates, times and out-of-range values', () => {
    const cases: Array<[string, (b: any) => void]> = [
      ['tasks', (b) => { b.data.tasks.find((t: any) => t.date).date = '2026-02-30'; }],
      ['tasks', (b) => { b.data.tasks.find((t: any) => t.time).time = '25:75'; }],
      ['tasks', (b) => { b.data.tasks.find((t: any) => t.time).durationMin = 0; }],
      ['tasks', (b) => { b.data.tasks.find((t: any) => t.rrule).rrule.freq = 'hourly'; }],
      ['tasks', (b) => { b.data.tasks.find((t: any) => t.rrule).rrule.interval = 0; }],
      ['tasks', (b) => { b.data.tasks.find((t: any) => t.rrule?.byDay).rrule.byDay = [1, 7]; }],
      ['tasks', (b) => { b.data.tasks[0].createdAt = 'yesterday'; }],
      ['water', (b) => { b.data.water[0].count = -1; }],
      ['water', (b) => { b.data.water[0].count = 2.5; }],
      ['sleep', (b) => { b.data.sleep[0].hours = 25; }],
      ['sleep', (b) => { b.data.sleep[0].hours = null; }],
      ['moves', (b) => { b.data.moves[0].minutes = 0; }],
      ['checkins', (b) => { b.data.checkins[0].mood = 6; }],
      ['ratings', (b) => { b.data.ratings[0].value = 11; }],
      ['ratings', (b) => { b.data.ratings[0].value = 0; }],
      ['goals', (b) => { b.data.goals[0].area = 'Spirit'; }],
      ['habits', (b) => { b.data.habits[0].schedules[0].days = [1, 1]; }],
      ['settings', (b) => { b.data.settings[0].timeZone = 'Mars/Olympus_Mons'; }],
      ['settings', (b) => { b.data.settings[0].weekStart = 7; }],
      ['settings', (b) => { b.data.settings[0].themeOverrides = { accent: 'javascript:alert(1)' }; }],
      ['settings', (b) => { b.data.settings[0].themeOverrides = { accent: '#12AB56', evil: 'x' }; }],
      ['settings', (b) => { b.data.settings[0].id = 'other'; }],
      ['targets', (b) => { b.data.targets[0].value = 0; }],
      ['counterResets', (b) => { b.data.counterResets[0].days = -3; }],
    ];
    for (const [section, mutate] of cases) expect(reject(mutate), section).toMatch(new RegExp(`Section “${section}”, record \\d+: invalid ${section} record\\.`));
  });
  it('a duplicate id', () => {
    expect(reject((b) => { b.data.tasks.push(structuredClone(b.data.tasks[0])); })).toBe('Section “tasks” has a duplicate id.');
    expect(reject((b) => { b.data.water.push(structuredClone(b.data.water[0])); })).toBe('Section “water” has a duplicate id.');
  });
  it('a composite id that disagrees with its fields', () => {
    const cases: Array<[CollectionName, (b: any) => void]> = [
      ['completions', (b) => { b.data.completions[0].id = 'someone-else@once'; }],
      ['exceptions', (b) => { b.data.exceptions[0].origDate = '2026-12-25'; }],
      ['habitLogs', (b) => { b.data.habitLogs[0].date = '2026-12-01'; }],
      ['water', (b) => { b.data.water[0].date = '2026-12-01'; }],
      ['sleep', (b) => { b.data.sleep[0].id = '2026-12-02'; }],
      ['checkins', (b) => { b.data.checkins[0].id = '2026-11-30'; }],
      ['journal', (b) => { b.data.journal[0].date = '2026-01-01'; }],
      ['reading', (b) => { b.data.reading[0].bookId = 'another-book'; }],
      ['targets', (b) => { b.data.targets[0].kind = b.data.targets[0].kind === 'move' ? 'read' : 'move'; }],
      ['yearPlans', (b) => { b.data.yearPlans[0].year = 2030; }],
      ['ratings', (b) => { b.data.ratings[0].area = b.data.ratings[0].area === 'Body' ? 'Mind' : 'Body'; }],
    ];
    for (const [section, mutate] of cases) {
      const msg = reject(mutate);
      expect(msg, section).toMatch(new RegExp(`Section “${section}”, record \\d+: inconsistent ${section} id\\.`));
      readable(msg);
    }
  });
  it('a child record pointing to a missing parent', () => {
    const cases: Array<[RegExp, (b: any) => void]> = [
      [/completion points to a missing task/, (b) => { const c = b.data.completions[0]; c.taskId = 'ghost'; c.id = `ghost@${c.occ}`; }],
      [/recurrence exception points to a missing task/, (b) => { const e = b.data.exceptions[0]; e.taskId = 'ghost'; e.id = `ghost@${e.origDate}`; }],
      [/habit log points to a missing habit/, (b) => { const l = b.data.habitLogs[0]; l.habitId = 'ghost'; l.id = `ghost@${l.date}`; }],
      [/reading log points to a missing book/, (b) => { const r = b.data.reading[0]; r.bookId = 'ghost'; r.id = `ghost@${r.date}`; }],
      [/goal step points to a missing goal/, (b) => { b.data.goalSteps[0].goalId = 'ghost'; }],
      [/streak reset points to a missing counter/, (b) => { b.data.counterResets[0].counterId = 'ghost'; }],
      [/priority points to a missing task/, (b) => { b.data.priorities.find((p: any) => p.taskId).taskId = 'ghost'; }],
      // removing the parents has the same effect
      [/points to a missing task/, (b) => { b.data.tasks = []; }],
      [/habit log points to a missing habit/, (b) => { delete b.data.habits; }],
      [/reading log points to a missing book/, (b) => { b.data.books = []; }],
      [/goal step points to a missing goal/, (b) => { b.data.goals = []; }],
      [/streak reset points to a missing counter/, (b) => { b.data.counters = []; }],
    ];
    for (const [pattern, mutate] of cases) {
      const msg = reject(mutate);
      expect(msg).toMatch(pattern);
      readable(msg);
    }
  });
  it('a standalone priority (no task) is fine', () => {
    const b = good();
    b.data.priorities = b.data.priorities.filter((p: any) => p.taskId === null);
    expect(b.data.priorities.length).toBeGreaterThan(0);
    expect(checkBackupText(JSON.stringify(b)).ok).toBe(true);
  });
  it('two settings rows', () => {
    const msg = reject((b) => { b.data.settings.push(structuredClone(b.data.settings[0])); });
    expect(msg).toMatch(/settings/);
    readable(msg);
  });
  it('more records than the planner supports', () => {
    const b = good();
    b.data.tasks = new Array(MAX_RECORDS + 1).fill(null);
    const res = checkBackup(b);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/more records than this planner supports/);
  });
  it('a file that is too large', () => {
    expect(bad(' '.repeat(MAX_BACKUP_BYTES) + '{}')).toMatch(/too large/);
  });
  it('never throws on hostile shapes', () => {
    const inputs: unknown[] = [
      undefined, null, 0, NaN, '', [], {}, () => 1, Symbol('x'), new Date(), new Map(),
      { app: APP_ID }, { app: APP_ID, kind: 'backup' }, { app: APP_ID, kind: 'backup', schemaVersion: 1 },
      { app: APP_ID, kind: 'backup', schemaVersion: 1, data: { tasks: [undefined] } },
      { app: APP_ID, kind: 'backup', schemaVersion: 1, data: { tasks: [{ id: {} }] } },
      { app: APP_ID, kind: 'backup', schemaVersion: 1, data: { settings: [[]], tasks: [[]] } },
      { app: APP_ID, kind: 'backup', schemaVersion: 1, data: { habits: [{ id: 'h', schedules: [null] }] } },
      { app: APP_ID, kind: 'backup', schemaVersion: 1, data: { priorities: [{ taskId: { toString: null } }] } },
      { app: APP_ID, kind: 'backup', schemaVersion: Infinity, data: {} },
      JSON.parse('{"app":"not-another-planner","kind":"backup","schemaVersion":1,"data":{"__proto__":[]}}'),
      JSON.parse('{"app":"not-another-planner","kind":"backup","schemaVersion":1,"data":{"constructor":[],"toString":[]}}'),
    ];
    for (const input of inputs) {
      let res: ReturnType<typeof checkBackup> | undefined;
      expect(() => { res = checkBackup(input); }).not.toThrow();
      expect(res!.ok).toBe(false);
      if (!res!.ok) expect(typeof res!.error).toBe('string');
      expect(() => checkBackupText(input as string)).not.toThrow();
      expect(checkBackupText(input as string).ok).toBe(false);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('a record with an extra field named like an Object.prototype member is rejected like any other unknown field', () => {
    for (const key of ['toString', 'constructor', 'hasOwnProperty', 'valueOf', '__proto__']) {
      const parsed = JSON.parse(text.replace('"tasks": [\n      {', `"tasks": [\n      { ${JSON.stringify(key)}: "x",`));
      expect(Object.keys(parsed.data.tasks[0]), key).toContain(key); // really an own field of the record
      const res = checkBackup(parsed);
      expect(res.ok, key).toBe(false);
      if (!res.ok) expect(res.error).toBe('Section “tasks”, record 1: invalid tasks record.');
    }
  });
  it('ids that would collide with Object.prototype members are rejected (they would vanish from, or corrupt, the id → record maps)', () => {
    for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      // as a record id
      const asTask = JSON.parse(text.replace(/("tasks": \[\n\s+\{\n\s+"id": )"[^"]+"/, `$1${JSON.stringify(id)}`));
      expect(asTask.data.tasks[0].id).toBe(id);
      asTask.data = { settings: asTask.data.settings, tasks: [asTask.data.tasks[0]] };
      const res = checkBackup(asTask);
      expect(res.ok, id).toBe(false);
      if (!res.ok) expect(res.error).toBe('Section “tasks”, record 1: invalid tasks record.');
      // as a reference
      expect(reject((b) => { b.data.settings[0].currentBookId = id; }), id).toBe('Section “settings”, record 1: invalid settings record.');
    }
  });
  it('a rejected import leaves the existing data untouched', async () => {
    const target = await freshStore();
    target.tx((t) => t.patch('settings', 'main', { name: 'Keep me' }));
    await target.flush();
    const repo = target.repo as MemoryRepository;
    const rows = structuredClone([...repo.rows.values()]);
    const db = target.db;
    const b = good();
    b.data.completions[0].taskId = 'ghost';
    const check = checkBackupText(JSON.stringify(b));
    expect(check.ok).toBe(false); // the restore flow stops here: nothing was handed to replaceAll
    expect(target.db).toBe(db);
    expect([...repo.rows.values()]).toEqual(rows);
    expect(repo.snapshots).toHaveLength(0);
    target.dispose();
  });
});

describe('imported text is data, not markup', () => {
  it('an HTML/script string in a title is accepted as plain text and round-trips unchanged', async () => {
    const check = checkBackupText(text);
    if (!check.ok) throw new Error(check.error);
    const restoredTask = (check.backup.data.tasks as Array<{ title: string }>).find((t) => t.title.includes('<script>'));
    expect(restoredTask?.title).toBe(XSS);
    const target = await freshStore();
    await target.replaceAll(check.backup.data, 'restore');
    expect(Object.values(target.db.tasks).some((t) => t.title === XSS)).toBe(true);
    expect(Object.values(target.db.notes).some((n) => n.body === XSS)).toBe(true);
    expect(target.db.journal[TODAY].text).toBe('Line one\nLine two — “quotes” & <b>not bold</b>');
    // and out again, byte for byte
    const again = JSON.parse(JSON.stringify(makeBackup(target.db, 'server', NOW)));
    expect(again.data.tasks.some((t: { title: string }) => t.title === XSS)).toBe(true);
    target.dispose();
  });
  it('markup in other free-text fields is kept verbatim too', () => {
    const b = good();
    b.data.settings[0].name = '<b onmouseover=alert(1)>Alex</b>';
    b.data.goals[0].title = '"><svg onload=alert(1)>';
    b.data.counters[0].name = '{{constructor.constructor("alert(1)")()}}';
    b.data.yearPlans[0].word = '<i>Steady</i>';
    const check = checkBackupText(JSON.stringify(b));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.summary.name).toBe('<b onmouseover=alert(1)>Alex</b>');
    expect((check.backup.data.goals as Array<{ title: string }>)[0].title).toBe('"><svg onload=alert(1)>');
    expect((check.backup.data.counters as Array<{ name: string }>)[0].name).toBe('{{constructor.constructor("alert(1)")()}}');
    expect((check.backup.data.yearPlans as Array<{ word: string }>)[0].word).toBe('<i>Steady</i>');
  });
  it('unicode, emoji and line breaks survive', () => {
    const check = checkBackupText(text);
    if (!check.ok) throw new Error(check.error);
    const note = (check.backup.data.notes as Array<{ title: string; body: string }>).find((n) => n.title === 'Ideas');
    expect(note?.body).toBe('first\n\nsecond paragraph\n\ttabbed 🙂');
  });
});
