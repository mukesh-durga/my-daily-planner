import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { IdbRepository } from '../../src/data/idbRepository';
import { StaleError } from '../../src/data/repository';
import { defaultSettings, PlannerStore } from '../../src/data/store';
import { checkBackupText, dbToRecords } from '../../src/domain/backup';
import { emptyDb, SCHEMA_VERSION, type Op, type Task } from '../../src/domain/types';
import { mkTask } from './helpers';

const NOW = new Date('2026-12-15T18:27:00Z');
const put = (id: string, patch: Partial<Task> = {}): Op => ({ c: 'tasks', id, v: mkTask(id, patch) });
const settingsOp = (name = 'Alex'): Op => ({ c: 'settings', id: 'main', v: { ...defaultSettings(NOW, 'America/New_York'), name } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function openRepo(factory = new IDBFactory(), name = 'test-db') {
  const repo = new IdbRepository(factory, name);
  await repo.open();
  return { factory, repo };
}
const taskIds = async (repo: IdbRepository) => (((await repo.load()).records.tasks ?? []) as Task[]).map((t) => t.id).sort();

describe('IdbRepository — open and load', () => {
  it('open() proves persistence with a real write/read round trip and leaves no probe behind', async () => {
    const { repo } = await openRepo();
    const snap = await repo.load();
    expect(snap).toEqual({ revision: 0, lastSavedAt: null, records: {} });
    expect(await repo.revision()).toBe(0);
    expect(repo.mode).toBe('browser');
  });
  it('fails loudly when there is no IndexedDB at all', async () => {
    const repo = new IdbRepository(undefined as unknown as IDBFactory, 'none');
    await expect(repo.open()).rejects.toThrow(/no IndexedDB/);
  });
  it('fails loudly when storage does not keep the test write', async () => {
    const factory = new IDBFactory();
    const broken = {
      open: (...args: Parameters<IDBFactory['open']>) => {
        const request = factory.open(...args);
        request.addEventListener('success', () => {
          const db = request.result;
          const realTx = db.transaction.bind(db);
          // a store that silently drops meta writes
          db.transaction = ((names: string | string[], mode?: IDBTransactionMode) => {
            const tx = realTx(names, mode);
            const realStore = tx.objectStore.bind(tx);
            tx.objectStore = ((n: string) => {
              const s = realStore(n);
              if (n === 'meta') s.put = (() => s.get('__never')) as unknown as IDBObjectStore['put'];
              return s;
            }) as IDBTransaction['objectStore'];
            return tx;
          }) as IDBDatabase['transaction'];
        });
        return request;
      },
    } as unknown as IDBFactory;
    await expect(new IdbRepository(broken, 'broken').open()).rejects.toThrow(/did not keep a test write/);
  });
  it('refuses to work before open()', async () => {
    const repo = new IdbRepository(new IDBFactory(), 'closed');
    await expect(repo.load()).rejects.toThrow(/not open/);
    await expect(repo.commit(0, [put('a')])).rejects.toThrow(/not open/);
  });
  it('info() works without navigator.storage and labels the browser mode', async () => {
    const { repo } = await openRepo();
    const info = await repo.info();
    expect(info).toMatchObject({ mode: 'browser', schemaVersion: SCHEMA_VERSION });
    expect(info.location).toContain('test-db');
    expect(info.detail).toMatch(/private window/);
    expect(info.detail).toMatch(/Backup/);
  });
});

describe('IdbRepository — commit', () => {
  it('commit then load returns the records and bumps the revision', async () => {
    const { repo } = await openRepo();
    const res = await repo.commit(0, [settingsOp(), put('t1', { title: 'Dentist', date: '2026-12-15', time: '16:00' }), put('t2')]);
    expect(res.revision).toBe(1);
    expect(Number.isNaN(Date.parse(res.savedAt))).toBe(false);
    const snap = await repo.load();
    expect(snap.revision).toBe(1);
    expect(snap.lastSavedAt).toBe(res.savedAt);
    expect(await taskIds(repo)).toEqual(['t1', 't2']);
    expect((snap.records.tasks as Task[]).find((t) => t.id === 't1')).toEqual(mkTask('t1', { title: 'Dentist', date: '2026-12-15', time: '16:00' }));
    expect(snap.records.settings).toHaveLength(1);
  });
  it('survives a "browser refresh": a NEW repository on the same factory and name sees the same data', async () => {
    const { factory, repo } = await openRepo();
    await repo.commit(0, [settingsOp('Alex'), put('t1', { title: 'Survives restart' })]);
    const second = await repo.commit(1, [put('t2')]);

    const reopened = (await openRepo(factory)).repo;
    const snap = await reopened.load();
    expect(snap.revision).toBe(2);
    expect(snap.lastSavedAt).toBe(second.savedAt);
    expect(await taskIds(reopened)).toEqual(['t1', 't2']);
    expect((snap.records.settings as Array<{ name: string }>)[0].name).toBe('Alex');
    expect(snap.records).toEqual((await repo.load()).records);
  });
  it('a different database name is a separate store', async () => {
    const { factory, repo } = await openRepo();
    await repo.commit(0, [put('t1')]);
    const other = (await openRepo(factory, 'other-db')).repo;
    expect(await other.load()).toMatchObject({ revision: 0, records: {} });
  });
  it('a stale baseRevision is rejected with the current revision and writes nothing', async () => {
    const { repo } = await openRepo();
    await repo.commit(0, [put('t1', { title: 'first' })]);
    const before = await repo.load();

    const err = await repo.commit(0, [put('t1', { title: 'stale overwrite' }), put('t2')]).catch((e) => e);
    expect(err).toBeInstanceOf(StaleError);
    expect((err as StaleError).current).toBe(1);

    const after = await repo.load();
    expect(after).toEqual(before);
    expect((after.records.tasks as Task[])[0].title).toBe('first');
    // a base revision from the future is just as stale
    await expect(repo.commit(5, [put('t3')])).rejects.toBeInstanceOf(StaleError);
    expect(await repo.revision()).toBe(1);
    // the repository is still usable afterwards
    await expect(repo.commit(1, [put('t2')])).resolves.toMatchObject({ revision: 2 });
  });
  it('two tabs: the second writer is told it is stale instead of silently overwriting', async () => {
    const factory = new IDBFactory();
    const tabA = (await openRepo(factory)).repo;
    const tabB = (await openRepo(factory)).repo;
    await tabA.commit(0, [put('from-a')]);
    await expect(tabB.commit(0, [put('from-b')])).rejects.toBeInstanceOf(StaleError);
    await tabB.commit(await tabB.revision(), [put('from-b')]);
    expect(await taskIds(tabA)).toEqual(['from-a', 'from-b']);
  });
  it('invalid ops are rejected before anything is written', async () => {
    const { repo } = await openRepo();
    const cases: unknown[] = [
      [],
      [{ c: 'tasks', id: 'bad', v: { ...mkTask('bad'), title: '' } }],
      [{ c: 'tasks', id: 'bad', v: { ...mkTask('bad'), extra: 1 } }],
      [{ c: 'tasks', id: 'one', v: mkTask('two') }],
      [{ c: 'unknown', id: 'x', v: null }],
      [{ c: 'water', id: '2026-12-15', v: { id: '2026-12-15', date: '2026-12-15', count: -1, updatedAt: NOW.toISOString() } }],
      [put('fine'), { c: 'tasks', id: 'bad', v: { ...mkTask('bad'), date: '2026-02-30' } }],
      'not an array',
    ];
    for (const ops of cases) {
      await expect(repo.commit(0, ops as Op[]), JSON.stringify(ops)).rejects.toThrow(/Refused to save/);
    }
    expect(await repo.load()).toMatchObject({ revision: 0, records: {} });
  });
  it('delete ops remove rows; deleting a missing row is harmless', async () => {
    const { repo } = await openRepo();
    await repo.commit(0, [put('t1'), put('t2'), put('t3')]);
    await repo.commit(1, [{ c: 'tasks', id: 't2', v: null }, { c: 'tasks', id: 'never-existed', v: null }]);
    expect(await taskIds(repo)).toEqual(['t1', 't3']);
    expect(await repo.revision()).toBe(2);
  });
  it('the same id in two collections is two rows', async () => {
    const { repo } = await openRepo();
    const d = '2026-12-15';
    await repo.commit(0, [
      { c: 'water', id: d, v: { id: d, date: d, count: 5, updatedAt: NOW.toISOString() } },
      { c: 'sleep', id: d, v: { id: d, date: d, hours: 7.5, updatedAt: NOW.toISOString() } },
    ]);
    await repo.commit(1, [{ c: 'water', id: d, v: null }]);
    const { records } = await repo.load();
    expect(records.water).toBeUndefined();
    expect(records.sleep).toHaveLength(1);
  });
  it('drives a PlannerStore end to end and restores it after a reload', async () => {
    const factory = new IDBFactory();
    const first = new PlannerStore(new IdbRepository(factory, 'app'), { now: () => NOW, flushDelay: 0, retryDelay: 0 });
    await first.init();
    first.tx((t) => t.patch('settings', 'main', { name: 'Alex', themePreset: 'violet', themeOverrides: { accent: '#123456' } }));
    first.tx((t) => t.put('tasks', mkTask('t1', { title: 'Persist me' })));
    await first.flush();
    expect(first.getState().save).toBe('saved');
    first.dispose();

    const second = new PlannerStore(new IdbRepository(factory, 'app'), { now: () => NOW, flushDelay: 0, retryDelay: 0 });
    await second.init();
    expect(second.getState().status).toBe('ready');
    expect(second.db.tasks.t1.title).toBe('Persist me');
    expect(second.db.settings.main).toMatchObject({ name: 'Alex', themePreset: 'violet', themeOverrides: { accent: '#123456' } });
    expect(second.getState().revision).toBe(first.getState().revision);
    expect(second.getState().lastSavedAt).toBe(first.getState().lastSavedAt);
    second.dispose();
  });
});

describe('IdbRepository — replaceAll and safety snapshots', () => {
  const replacement = () => {
    const db = emptyDb();
    db.settings.main = { ...defaultSettings(NOW, 'America/New_York'), name: 'Restored' };
    db.tasks.r1 = mkTask('r1', { title: 'From backup' });
    db.tasks.r2 = mkTask('r2');
    return dbToRecords(db);
  };

  it('replaces every row atomically and bumps the revision', async () => {
    const { repo } = await openRepo();
    await repo.commit(0, [settingsOp('Old'), put('old1'), put('old2'), put('old3')]);
    const res = await repo.replaceAll(1, replacement(), 'restore');
    expect(res.revision).toBe(2);
    const snap = await repo.load();
    expect(snap.revision).toBe(2);
    expect(snap.lastSavedAt).toBe(res.savedAt);
    expect(await taskIds(repo)).toEqual(['r1', 'r2']);
    expect((snap.records.settings as Array<{ name: string }>)[0].name).toBe('Restored');
  });
  it('stores a pre-restore snapshot that is a valid backup of the old data', async () => {
    const { repo } = await openRepo();
    await repo.commit(0, [settingsOp('Old'), put('old1', { title: 'Before restore' })]);
    expect(await repo.listSnapshots()).toEqual([]);
    await repo.replaceAll(1, replacement(), 'restore');

    const list = await repo.listSnapshots();
    expect(list).toHaveLength(1);
    expect(list[0].reason).toBe('before restore');
    expect(list[0].bytes).toBeGreaterThan(0);
    const text = await repo.readSnapshot(list[0].id);
    expect(text.length).toBe(list[0].bytes);
    const check = checkBackupText(text);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.backup.mode).toBe('browser');
    expect(check.summary.name).toBe('Old');
    expect(check.backup.data.tasks).toEqual([mkTask('old1', { title: 'Before restore' })]);
    expect(check.summary.counts).toMatchObject({ settings: 1, tasks: 1 });
  });
  it('with a stale revision nothing is replaced', async () => {
    const { repo } = await openRepo();
    await repo.commit(0, [put('old1')]);
    await repo.commit(1, [put('old2')]);
    const err = await repo.replaceAll(1, replacement(), 'restore').catch((e) => e);
    expect(err).toBeInstanceOf(StaleError);
    expect((err as StaleError).current).toBe(2);
    expect(await taskIds(repo)).toEqual(['old1', 'old2']);
    expect(await repo.revision()).toBe(2);
  });
  it('the replaced data survives a reload', async () => {
    const { factory, repo } = await openRepo();
    await repo.commit(0, [put('old1')]);
    await repo.replaceAll(1, replacement(), 'restore');
    const reopened = (await openRepo(factory)).repo;
    expect(await taskIds(reopened)).toEqual(['r1', 'r2']);
    expect(await reopened.revision()).toBe(2);
    expect(await reopened.listSnapshots()).toHaveLength(1);
  });
  it("createSnapshot('manual') stores the current data without changing it", async () => {
    const { repo } = await openRepo();
    await repo.commit(0, [settingsOp(), put('t1')]);
    const info = await repo.createSnapshot('manual');
    expect(info.reason).toBe('manual');
    expect(info.id).toMatch(/^snap-/);
    expect(Number.isNaN(Date.parse(info.createdAt))).toBe(false);
    expect(await repo.listSnapshots()).toEqual([info]);
    const check = checkBackupText(await repo.readSnapshot(info.id));
    expect(check.ok && check.summary.total).toBe(2);
    expect(await repo.revision()).toBe(1);
    expect(await taskIds(repo)).toEqual(['t1']);
  });
  it('a snapshot of an empty store is still a valid backup', async () => {
    const { repo } = await openRepo();
    const info = await repo.createSnapshot('manual');
    const check = checkBackupText(await repo.readSnapshot(info.id));
    expect(check.ok && check.summary.total).toBe(0);
  });
  it('readSnapshot rejects an unknown id', async () => {
    const { repo } = await openRepo();
    await expect(repo.readSnapshot('snap-nope')).rejects.toThrow('Snapshot not found.');
  });
  it('keeps at most 6 snapshots, dropping the oldest, newest listed first', async () => {
    const { repo } = await openRepo();
    const made: string[] = [];
    for (let i = 0; i < 9; i++) {
      await repo.commit(i, [put(`t${i}`)]);
      made.push((await repo.createSnapshot(`manual ${i}`)).id);
      await sleep(3); // snapshot ids are millisecond timestamps
    }
    expect(new Set(made).size).toBe(9);
    const list = await repo.listSnapshots();
    expect(list).toHaveLength(6);
    expect(list.map((s) => s.reason)).toEqual(['manual 8', 'manual 7', 'manual 6', 'manual 5', 'manual 4', 'manual 3']);
    expect(list.map((s) => s.id)).toEqual(made.slice(3).reverse());
    await expect(repo.readSnapshot(made[0])).rejects.toThrow('Snapshot not found.');
    // the newest snapshot really holds the newest data
    const newest = checkBackupText(await repo.readSnapshot(list[0].id));
    expect(newest.ok && newest.summary.counts.tasks).toBe(9);
  });
});
