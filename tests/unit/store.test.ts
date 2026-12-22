import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRepository } from '../../src/data/memoryRepository';
import { StaleError } from '../../src/data/repository';
import { defaultSettings, PlannerStore, type ChannelLike, type StoreOptions } from '../../src/data/store';
import { checkBackupText, dbToRecords } from '../../src/domain/backup';
import { COLLECTIONS, emptyDb, type Op, type Task } from '../../src/domain/types';
import { mkTask } from './helpers';

const NOW = new Date('2026-12-15T18:27:00Z');
const stores: PlannerStore[] = [];

async function open(repo = new MemoryRepository(), opts: StoreOptions = {}) {
  const store = new PlannerStore(repo, { now: () => NOW, flushDelay: 0, retryDelay: 0, ...opts });
  stores.push(store);
  await store.init();
  await store.flush();
  return { repo, store };
}

const repoTask = (repo: MemoryRepository, id: string) => repo.rows.get(`tasks\u0000${id}`)?.v as Task | undefined;
const repoKeys = (repo: MemoryRepository) => [...repo.rows.values()].map((r) => `${r.c}/${r.id}`).sort();
const addTask = (store: PlannerStore, id: string, patch: Partial<Task> = {}) => store.tx((t) => t.put('tasks', mkTask(id, patch)));

afterEach(() => {
  for (const s of stores.splice(0)) s.dispose();
  vi.restoreAllMocks();
});

describe('PlannerStore — init', () => {
  it('starts in "loading" and refuses writes until ready', () => {
    const store = new PlannerStore(new MemoryRepository(), { flushDelay: 0, retryDelay: 0 });
    expect(store.getState().status).toBe('loading');
    expect(() => store.tx((t) => t.put('tasks', mkTask('a')))).toThrow('Storage is not ready.');
  });
  it('creates only the settings row on an empty store — no sample data', async () => {
    const { repo, store } = await open();
    expect(store.getState().status).toBe('ready');
    expect(repoKeys(repo)).toEqual(['settings/main']);
    for (const c of COLLECTIONS) {
      expect(Object.keys(store.db[c]), c).toHaveLength(c === 'settings' ? 1 : 0);
    }
    expect(store.db.settings.main).toMatchObject({ id: 'main', name: '', onboardingDone: false, weekStart: 1, themePreset: 'ember', themeOverrides: {} });
    expect(store.getState()).toMatchObject({ save: 'saved', pending: 0, saveError: null, revision: 1 });
  });
  it('a second init against the same repository does not overwrite existing data', async () => {
    const repo = new MemoryRepository();
    const first = (await open(repo)).store;
    first.tx((t) => t.patch('settings', 'main', { name: 'Alex', onboardingDone: true, themePreset: 'teal' }));
    addTask(first, 't1', { title: 'Keep me' });
    await first.flush();
    const commits = repo.commits;
    const before = structuredClone([...repo.rows.values()]);

    const second = (await open(repo)).store; // "relaunch"
    expect(repo.commits).toBe(commits); // nothing written on launch
    expect([...repo.rows.values()]).toEqual(before);
    expect(second.db.settings.main).toMatchObject({ name: 'Alex', onboardingDone: true, themePreset: 'teal' });
    expect(second.db.tasks.t1.title).toBe('Keep me');
    expect(second.getState().revision).toBe(first.getState().revision);
    expect(second.getState().lastSavedAt).toBe(first.getState().lastSavedAt);
  });
  it('reports a fatal state instead of pretending to work when storage cannot open', async () => {
    const repo = new MemoryRepository();
    vi.spyOn(repo, 'open').mockRejectedValue(new Error('Browser storage did not keep a test write.'));
    const store = new PlannerStore(repo, { flushDelay: 0, retryDelay: 0 });
    await store.init();
    expect(store.getState()).toMatchObject({ status: 'fatal', fatal: 'Browser storage did not keep a test write.' });
    expect(() => store.tx((t) => t.put('tasks', mkTask('a')))).toThrow();
    expect(repo.rows.size).toBe(0);
  });
  it('defaultSettings takes an explicit time zone', () => {
    expect(defaultSettings(NOW, 'Asia/Kolkata')).toMatchObject({ timeZone: 'Asia/Kolkata', updatedAt: NOW.toISOString(), planningYear: null });
  });
});

describe('PlannerStore — transactions', () => {
  it('applies immediately in memory and persists after flush', async () => {
    const { repo, store } = await open();
    const savedBefore = store.getState().lastSavedAt;
    addTask(store, 't1', { title: 'Dentist' });
    expect(store.db.tasks.t1.title).toBe('Dentist');
    expect(repoTask(repo, 't1')).toBeUndefined();
    expect(store.getState()).toMatchObject({ save: 'saving', pending: 1 });
    expect(store.getState().lastSavedAt).toBe(savedBefore);
    expect(store.hasPending()).toBe(true);

    await store.flush();
    expect(repoTask(repo, 't1')?.title).toBe('Dentist');
    expect(store.getState()).toMatchObject({ save: 'saved', pending: 0, saveError: null });
    expect(store.getState().revision).toBe(repo.rev);
    expect(store.hasPending()).toBe(false);
  });
  it('flushes by itself after the flush delay', async () => {
    const { repo, store } = await open();
    addTask(store, 't1');
    await vi.waitFor(() => expect(repoTask(repo, 't1')).toBeDefined());
    expect(store.getState().save).toBe('saved');
  });
  it('coalesces repeated writes to one row in one commit', async () => {
    const { repo, store } = await open();
    const commit = vi.spyOn(repo, 'commit');
    addTask(store, 't1', { title: 'v1' });
    store.tx((t) => t.patch('tasks', 't1', { title: 'v2' }));
    store.tx((t) => t.patch('tasks', 't1', { title: 'v3' }));
    addTask(store, 't2');
    expect(store.getState().pending).toBe(4);
    await store.flush();
    expect(commit).toHaveBeenCalledTimes(1);
    const ops = commit.mock.calls[0][1];
    expect(ops.map((o) => `${o.c}/${o.id}`)).toEqual(['tasks/t1', 'tasks/t2']);
    expect((ops[0].v as Task).title).toBe('v3');
    expect(repoTask(repo, 't1')?.title).toBe('v3');
  });
  it('a put followed by a delete of the same row persists as a delete', async () => {
    const { repo, store } = await open();
    addTask(store, 't1');
    store.tx((t) => t.del('tasks', 't1'));
    await store.flush();
    expect(repoTask(repo, 't1')).toBeUndefined();
    expect(store.db.tasks.t1).toBeUndefined();
  });
  it('a transaction with no writes queues nothing and returns the result', async () => {
    const { repo, store } = await open();
    const commits = repo.commits;
    const { result, inverse } = store.tx((t) => t.all('tasks').length);
    expect(result).toBe(0);
    expect(inverse).toEqual([]);
    expect(store.getState()).toMatchObject({ save: 'saved', pending: 0 });
    await store.flush();
    expect(repo.commits).toBe(commits);
  });
  it('invalid records throw and nothing is queued', async () => {
    const { repo, store } = await open();
    const dbBefore = store.db;
    const commits = repo.commits;
    expect(() => store.tx((t) => t.put('tasks', mkTask('bad', { title: '' })))).toThrow('invalid tasks record');
    expect(() => store.tx((t) => t.put('tasks', mkTask('bad', { date: '2026-02-30' })))).toThrow('invalid tasks record');
    expect(() => store.tx((t) => t.put('water', { id: '2026-12-15', date: '2026-12-14', count: 1, updatedAt: NOW.toISOString() }))).toThrow('inconsistent water id');
    expect(store.db).toBe(dbBefore);
    expect(store.getState()).toMatchObject({ pending: 0, save: 'saved' });
    expect(store.hasPending()).toBe(false);
    await store.flush();
    expect(repo.commits).toBe(commits);
  });
  it('a transaction that fails half way applies none of its writes', async () => {
    const { repo, store } = await open();
    expect(() =>
      store.tx((t) => {
        t.put('tasks', mkTask('good'));
        t.put('tasks', mkTask('bad', { time: '25:75' }));
      }),
    ).toThrow();
    expect(store.db.tasks.good).toBeUndefined();
    await store.flush();
    expect(repoTask(repo, 'good')).toBeUndefined();
  });
  it('never mutates the previous db object (views can compare by identity)', async () => {
    const { store } = await open();
    const before = store.db;
    const beforeTasks = before.tasks;
    addTask(store, 't1');
    expect(store.db).not.toBe(before);
    expect(before.tasks).toBe(beforeTasks);
    expect(before.tasks.t1).toBeUndefined();
    expect(store.db.settings).toBe(before.settings); // untouched collections are shared
  });
  it('inverse ops undo a create, an update and a delete exactly', async () => {
    const { repo, store } = await open();
    addTask(store, 'b', { title: 'B' });
    addTask(store, 'c', { title: 'C' });
    await store.flush();
    const before = structuredClone(store.db);
    const { inverse } = store.tx((t) => {
      t.put('tasks', mkTask('a', { title: 'A' }));
      t.patch('tasks', 'b', { title: 'B2' });
      t.patch('tasks', 'b', { title: 'B3' });
      t.del('tasks', 'c');
      t.patch('settings', 'main', { name: 'Changed' });
    });
    expect(store.db.tasks.b.title).toBe('B3');
    expect(inverse).toHaveLength(4); // one per touched row, however often it was written
    store.apply(inverse);
    expect(store.db).toEqual(before);
    await store.flush();
    expect(repoKeys(repo)).toEqual(['settings/main', 'tasks/b', 'tasks/c']);
    expect(repoTask(repo, 'b')?.title).toBe('B');
  });
  it('apply([]) is a no-op', async () => {
    const { store } = await open();
    const db = store.db;
    store.apply([]);
    expect(store.db).toBe(db);
  });
  it('notifies subscribers and stops after unsubscribe', async () => {
    const { store } = await open();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    addTask(store, 't1');
    expect(listener).toHaveBeenCalled();
    await store.flush();
    off();
    const calls = listener.mock.calls.length;
    addTask(store, 't2');
    expect(listener).toHaveBeenCalledTimes(calls);
  });
  it('records() exports every collection', async () => {
    const { store } = await open();
    addTask(store, 't1');
    const records = store.records();
    expect(Object.keys(records).sort()).toEqual([...COLLECTIONS].sort());
    expect(records.tasks).toHaveLength(1);
    expect(records.settings).toHaveLength(1);
  });
});

describe('PlannerStore — failed saves are never reported as saved', () => {
  it('a failed commit shows an error, keeps the data pending and in memory', async () => {
    const { repo, store } = await open();
    const savedAt = store.getState().lastSavedAt;
    const revision = store.getState().revision;
    expect(savedAt).not.toBeNull();

    repo.failNext = 1;
    addTask(store, 't1', { title: 'Unsaved' });
    await store.flush();

    const s = store.getState();
    expect(s.save).toBe('error');
    expect(s.saveError).toBe('disk full (simulated)');
    expect(s.pending).toBeGreaterThan(0);
    expect(s.lastSavedAt).toBe(savedAt); // never claims a save that did not happen
    expect(s.revision).toBe(revision);
    expect(store.hasPending()).toBe(true);
    expect(store.db.tasks.t1.title).toBe('Unsaved'); // still on screen
    expect(repoTask(repo, 't1')).toBeUndefined();
  });
  it('retry() then succeeds and writes the rows', async () => {
    const { repo, store } = await open();
    const savedAt = store.getState().lastSavedAt;
    repo.failNext = 1;
    addTask(store, 't1', { title: 'Unsaved' });
    await store.flush();
    expect(store.getState().save).toBe('error');

    await store.retry();
    const s = store.getState();
    expect(s).toMatchObject({ save: 'saved', saveError: null, pending: 0 });
    expect(s.lastSavedAt).not.toBeNull();
    expect(s.lastSavedAt! >= savedAt!).toBe(true);
    expect(repoTask(repo, 't1')?.title).toBe('Unsaved');
    expect(store.hasPending()).toBe(false);
  });
  it('edits made while in the error state stay flagged and are all written by the retry, in order', async () => {
    const { repo, store } = await open();
    repo.failNext = 2;
    addTask(store, 't1', { title: 'first' });
    await store.flush();
    store.tx((t) => t.patch('tasks', 't1', { title: 'second' }));
    addTask(store, 't2');
    expect(store.getState().save).toBe('error'); // a new edit must not hide the failure
    await store.flush(); // fails again
    expect(store.getState().save).toBe('error');
    expect(repo.rows.size).toBe(1);

    await store.retry();
    expect(store.getState()).toMatchObject({ save: 'saved', pending: 0 });
    expect(repoTask(repo, 't1')?.title).toBe('second');
    expect(repoTask(repo, 't2')).toBeDefined();
  });
  it('a failing first save of a brand-new store is surfaced too', async () => {
    const repo = new MemoryRepository();
    repo.failNext = 1;
    const { store } = await open(repo);
    expect(store.getState()).toMatchObject({ status: 'ready', save: 'error', lastSavedAt: null });
    expect(repo.rows.size).toBe(0);
    await store.retry();
    expect(store.getState().save).toBe('saved');
    expect(repoKeys(repo)).toEqual(['settings/main']);
  });
  it('retries automatically when a retry delay is configured', async () => {
    const repo = new MemoryRepository();
    const { store } = await open(repo, { retryDelay: 5 });
    repo.failNext = 1;
    addTask(store, 't1');
    await store.flush();
    expect(store.getState().save).toBe('error');
    await vi.waitFor(() => expect(store.getState().save).toBe('saved'));
    expect(repoTask(repo, 't1')).toBeDefined();
  });
  it('the repository refuses invalid ops even if they bypass the store', async () => {
    const repo = new MemoryRepository();
    await expect(repo.commit(0, [{ c: 'tasks', id: 'x', v: { id: 'x', title: '' } }])).rejects.toThrow(/Refused to save/);
    await expect(repo.commit(0, [{ c: 'nope', id: 'x', v: null } as unknown as Op])).rejects.toThrow(/Refused to save/);
    await expect(repo.commit(0, [{ c: 'tasks', id: 'x', v: mkTask('y') }])).rejects.toThrow(/Refused to save/);
    expect(repo.rows.size).toBe(0);
    expect(repo.rev).toBe(0);
  });
});

describe('PlannerStore — stale revisions / two open tabs', () => {
  it('two stores changing DIFFERENT records both land — no silent loss', async () => {
    const repo = new MemoryRepository();
    const a = (await open(repo)).store;
    const b = (await open(repo)).store;
    expect(a.getState().revision).toBe(b.getState().revision);

    addTask(a, 'from-a', { title: 'A' });
    addTask(b, 'from-b', { title: 'B' });
    await a.flush();
    await b.flush(); // b's base revision is now stale

    expect(repoTask(repo, 'from-a')?.title).toBe('A');
    expect(repoTask(repo, 'from-b')?.title).toBe('B');
    expect(b.getState()).toMatchObject({ save: 'saved', pending: 0, saveError: null });
    expect(b.getState().revision).toBe(repo.rev);
    // the second store picked up the first store's record while merging
    expect(b.db.tasks['from-a'].title).toBe('A');
    expect(b.db.tasks['from-b'].title).toBe('B');
    // the first store learns about the other change on its next sync
    expect(a.db.tasks['from-b']).toBeUndefined();
    await a.syncExternal();
    expect(a.db.tasks['from-b'].title).toBe('B');
    expect(a.getState().revision).toBe(repo.rev);
  });
  it('concurrent flushes from both stores still keep both changes', async () => {
    const repo = new MemoryRepository();
    const a = (await open(repo)).store;
    const b = (await open(repo)).store;
    addTask(a, 'from-a');
    addTask(b, 'from-b');
    await Promise.all([a.flush(), b.flush()]);
    expect(repoKeys(repo)).toEqual(['settings/main', 'tasks/from-a', 'tasks/from-b']);
    expect(a.getState().save).toBe('saved');
    expect(b.getState().save).toBe('saved');
  });
  it('a stale delete does not resurrect or drop unrelated rows', async () => {
    const repo = new MemoryRepository();
    const a = (await open(repo)).store;
    addTask(a, 'keep');
    addTask(a, 'drop');
    await a.flush();
    const b = (await open(repo)).store;
    addTask(a, 'new-in-a');
    b.tx((t) => t.del('tasks', 'drop'));
    await a.flush();
    await b.flush();
    expect(repoKeys(repo)).toEqual(['settings/main', 'tasks/keep', 'tasks/new-in-a']);
    expect(Object.keys(b.db.tasks).sort()).toEqual(['keep', 'new-in-a']);
  });
  it('when both edit the SAME record the last writer wins without throwing', async () => {
    const repo = new MemoryRepository();
    const a = (await open(repo)).store;
    addTask(a, 'shared', { title: 'original' });
    await a.flush();
    const b = (await open(repo)).store;

    a.tx((t) => t.patch('tasks', 'shared', { title: 'from A' }));
    b.tx((t) => t.patch('tasks', 'shared', { title: 'from B' }));
    await a.flush();
    await expect(b.flush()).resolves.toBeUndefined();

    expect(repoTask(repo, 'shared')?.title).toBe('from B');
    expect(b.db.tasks.shared.title).toBe('from B');
    expect(b.getState()).toMatchObject({ save: 'saved', pending: 0 });
    await a.syncExternal();
    expect(a.db.tasks.shared.title).toBe('from B');
  });
  it('gives up with a visible error (and keeps the edit) if the store never stops moving', async () => {
    const { repo, store } = await open();
    const commit = vi.spyOn(repo, 'commit').mockImplementation(async () => {
      throw new StaleError(repo.rev);
    });
    addTask(store, 't1');
    await store.flush();
    expect(commit.mock.calls.length).toBeLessThanOrEqual(6); // bounded, not an endless loop
    expect(store.getState()).toMatchObject({ save: 'error', saveError: 'stale revision' });
    expect(store.getState().pending).toBeGreaterThan(0);
    expect(store.db.tasks.t1).toBeDefined();
    commit.mockRestore();
    await store.retry();
    expect(store.getState().save).toBe('saved');
    expect(repoTask(repo, 't1')).toBeDefined();
  });
  it('syncExternal pulls another store’s committed change when nothing is pending', async () => {
    const repo = new MemoryRepository();
    const a = (await open(repo)).store;
    const b = (await open(repo)).store;
    addTask(a, 't1', { title: 'From the other tab' });
    a.tx((t) => t.patch('settings', 'main', { name: 'Alex' }));
    await a.flush();

    expect(b.db.tasks.t1).toBeUndefined();
    await b.syncExternal();
    expect(b.db.tasks.t1.title).toBe('From the other tab');
    expect(b.db.settings.main.name).toBe('Alex');
    expect(b.getState().revision).toBe(a.getState().revision);
    expect(b.getState().lastSavedAt).toBe(a.getState().lastSavedAt);
  });
  it('syncExternal is a no-op when the revision is unchanged', async () => {
    const { repo, store } = await open();
    const load = vi.spyOn(repo, 'load');
    const db = store.db;
    await store.syncExternal();
    expect(load).not.toHaveBeenCalled();
    expect(store.db).toBe(db);
  });
  it('syncExternal never discards unsaved local edits', async () => {
    const repo = new MemoryRepository();
    const a = (await open(repo)).store;
    const b = (await open(repo)).store;
    addTask(a, 'from-a');
    await a.flush();
    repo.failNext = 1;
    addTask(b, 'local-unsaved');
    await b.flush(); // fails
    await b.syncExternal(); // must flush/merge rather than replace
    await b.flush();
    expect(b.db.tasks['local-unsaved']).toBeDefined();
    expect(b.db.tasks['from-a']).toBeDefined();
    expect(repoTask(repo, 'local-unsaved')).toBeDefined();
  });
});

describe('PlannerStore — replaceAll (restore / reset)', () => {
  const replacement = () => {
    const db = emptyDb();
    db.settings.main = { ...defaultSettings(NOW, 'America/New_York'), name: 'Restored' };
    db.tasks.r1 = mkTask('r1', { title: 'From backup' });
    return dbToRecords(db);
  };

  it('flushes pending edits first, takes a safety snapshot and replaces everything', async () => {
    const { repo, store } = await open();
    addTask(store, 'old1', { title: 'Old task' });
    await store.flush();
    addTask(store, 'old2', { title: 'Typed a second ago' }); // still pending when the restore starts
    expect(store.hasPending()).toBe(true);
    expect(repo.snapshots).toHaveLength(0);

    await store.replaceAll(replacement(), 'restore');

    // the snapshot holds everything that existed, including the edit that was pending
    expect(repo.snapshots).toHaveLength(1);
    expect(repo.snapshots[0].reason).toBe('before restore');
    const snap = checkBackupText(await repo.readSnapshot(repo.snapshots[0].id));
    expect(snap.ok).toBe(true);
    if (snap.ok) expect((snap.backup.data.tasks as Task[]).map((t) => t.id).sort()).toEqual(['old1', 'old2']);

    // old rows are gone, new rows are in — in memory and in the repository
    expect(Object.keys(store.db.tasks)).toEqual(['r1']);
    expect(store.db.settings.main.name).toBe('Restored');
    expect(repoKeys(repo)).toEqual(['settings/main', 'tasks/r1']);
    expect(store.getState()).toMatchObject({ save: 'saved', pending: 0, saveError: null });
    expect(store.getState().revision).toBe(repo.rev);
  });
  it('a reset to empty data still leaves a settings row', async () => {
    const { repo, store } = await open();
    addTask(store, 'old');
    store.tx((t) => t.patch('settings', 'main', { name: 'Alex' }));
    await store.replaceAll(dbToRecords(emptyDb()), 'reset');
    await store.flush();
    expect(Object.keys(store.db.tasks)).toEqual([]);
    expect(store.db.settings.main.name).toBe('');
    expect(repoKeys(repo)).toEqual(['settings/main']);
    expect(repo.snapshots[0].reason).toBe('before reset');
  });
  it('with a stale revision it rejects and leaves the data intact', async () => {
    const repo = new MemoryRepository();
    const a = (await open(repo)).store;
    const b = (await open(repo)).store;
    addTask(b, 'written-by-other-tab');
    await b.flush();
    const rowsBefore = structuredClone([...repo.rows.values()]);
    const dbBefore = a.db;

    await expect(a.replaceAll(replacement(), 'restore')).rejects.toBeInstanceOf(StaleError);

    expect([...repo.rows.values()]).toEqual(rowsBefore);
    expect(repoTask(repo, 'r1')).toBeUndefined();
    expect(repoTask(repo, 'written-by-other-tab')).toBeDefined();
    expect(a.db).toBe(dbBefore);
    expect(repo.rev).toBe(b.getState().revision);
  });
  it('does not start when unsaved edits cannot be written', async () => {
    const { repo, store } = await open();
    repo.failNext = 1;
    addTask(store, 'unsaved');
    await expect(store.replaceAll(replacement(), 'restore')).rejects.toThrow(/Unsaved changes could not be written/);
    expect(store.db.tasks.unsaved).toBeDefined();
    expect(store.db.tasks.r1).toBeUndefined();
    expect(repo.snapshots).toHaveLength(0);
    expect(repoKeys(repo)).toEqual(['settings/main']);
  });
});

describe('PlannerStore — cross-tab channel', () => {
  const fakeChannel = () => {
    const ch = { postMessage: vi.fn(), onmessage: null as ChannelLike['onmessage'], close: vi.fn() };
    return ch satisfies ChannelLike;
  };

  it('posts the new revision after every commit', async () => {
    const channel = fakeChannel();
    const { store } = await open(new MemoryRepository(), { channel });
    expect(channel.postMessage).toHaveBeenLastCalledWith({ revision: 1 }); // the settings row
    addTask(store, 't1');
    expect(channel.postMessage).toHaveBeenCalledTimes(1); // nothing announced before it is really saved
    await store.flush();
    expect(channel.postMessage).toHaveBeenCalledTimes(2);
    expect(channel.postMessage).toHaveBeenLastCalledWith({ revision: store.getState().revision });
    expect(store.getState().revision).toBe(2);
  });
  it('does not post when the commit failed', async () => {
    const channel = fakeChannel();
    const { repo, store } = await open(new MemoryRepository(), { channel });
    const posted = channel.postMessage.mock.calls.length;
    repo.failNext = 1;
    addTask(store, 't1');
    await store.flush();
    expect(channel.postMessage).toHaveBeenCalledTimes(posted);
  });
  it('posts after replaceAll', async () => {
    const channel = fakeChannel();
    const { store } = await open(new MemoryRepository(), { channel });
    await store.replaceAll(dbToRecords(emptyDb()), 'reset');
    expect(channel.postMessage).toHaveBeenCalledWith({ revision: 2 });
  });
  it('an incoming message with a newer revision pulls the other tab’s data', async () => {
    const repo = new MemoryRepository();
    const channel = fakeChannel();
    const b = (await open(repo, { channel })).store;
    const a = (await open(repo)).store;
    addTask(a, 't1');
    await a.flush();

    channel.onmessage!({ data: { revision: a.getState().revision } });
    await vi.waitFor(() => expect(b.db.tasks.t1).toBeDefined());
    expect(b.getState().revision).toBe(a.getState().revision);
  });
  it('ignores messages for its own revision and malformed messages', async () => {
    const repo = new MemoryRepository();
    const channel = fakeChannel();
    const { store } = await open(repo, { channel });
    const revision = vi.spyOn(repo, 'revision');
    channel.onmessage!({ data: { revision: store.getState().revision } });
    channel.onmessage!({ data: null });
    channel.onmessage!({ data: { revision: 'abc' } });
    channel.onmessage!({ data: 'hello' });
    await Promise.resolve();
    expect(revision).not.toHaveBeenCalled();
  });
  it('dispose closes the channel', async () => {
    const channel = fakeChannel();
    const { store } = await open(new MemoryRepository(), { channel });
    store.dispose();
    expect(channel.close).toHaveBeenCalledTimes(1);
  });
});
