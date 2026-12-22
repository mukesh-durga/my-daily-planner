// Portable mode: transactional IndexedDB with schema migrations and a revision
// counter so two tabs can never silently overwrite each other.
import { makeBackup, recordsToDb, type RecordsByCollection } from '../domain/backup';
import { COLLECTIONS, SCHEMA_VERSION, type Op } from '../domain/types';
import { validateOps } from '../domain/validate';
import { StaleError, type CommitResult, type Repository, type Snapshot, type SnapshotInfo, type StorageInfo } from './repository';

export const IDB_NAME = 'not-another-planner';
const IDB_VERSION = 1;
const KEEP_SNAPSHOTS = 6;

interface Row {
  c: string;
  id: string;
  v: unknown;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IdbRepository implements Repository {
  readonly mode = 'browser' as const;
  private db: IDBDatabase | null = null;

  constructor(private factory: IDBFactory = globalThis.indexedDB, private name: string = IDB_NAME) {}

  async open(): Promise<void> {
    if (!this.factory) throw new Error('This browser has no IndexedDB, so nothing can be saved here.');
    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      let r: IDBOpenDBRequest;
      try {
        r = this.factory.open(this.name, IDB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      r.onupgradeneeded = (ev) => {
        const db = r.result;
        // migrations: run every step between the old and new version
        for (let v = ev.oldVersion + 1; v <= IDB_VERSION; v++) {
          if (v === 1) {
            const records = db.createObjectStore('records', { keyPath: ['c', 'id'] });
            records.createIndex('byCollection', 'c');
            db.createObjectStore('meta');
            db.createObjectStore('snapshots', { keyPath: 'id' });
          }
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('Could not open browser storage'));
      r.onblocked = () => reject(new Error('Browser storage is blocked by another tab running an older version. Close other planner tabs and reload.'));
    });
    this.db.onversionchange = () => {
      this.db?.close();
      this.db = null;
    };
    // Real round trip: write a probe, read it back, remove it.
    const probe = `probe-${Date.now()}-${Math.random()}`;
    const tx = this.d().transaction('meta', 'readwrite');
    tx.objectStore('meta').put(probe, '__probe');
    await done(tx);
    const back = await req(this.d().transaction('meta').objectStore('meta').get('__probe'));
    if (back !== probe) throw new Error('Browser storage did not keep a test write.');
    const tx2 = this.d().transaction('meta', 'readwrite');
    tx2.objectStore('meta').delete('__probe');
    await done(tx2);
    try {
      await navigator.storage?.persist?.();
    } catch {
      /* best effort */
    }
  }

  private d(): IDBDatabase {
    if (!this.db) throw new Error('Browser storage is not open.');
    return this.db;
  }

  async load(): Promise<Snapshot> {
    const tx = this.d().transaction(['records', 'meta']);
    const rowsP = req(tx.objectStore('records').getAll() as IDBRequest<Row[]>);
    const revP = req(tx.objectStore('meta').get('revision'));
    const savedP = req(tx.objectStore('meta').get('lastSavedAt'));
    const [rows, rev, saved] = await Promise.all([rowsP, revP, savedP]);
    const records: Record<string, unknown[]> = {};
    for (const row of rows) (records[row.c] ??= []).push(row.v);
    return { revision: typeof rev === 'number' ? rev : 0, lastSavedAt: typeof saved === 'string' ? saved : null, records };
  }

  async revision(): Promise<number> {
    const rev = await req(this.d().transaction('meta').objectStore('meta').get('revision'));
    return typeof rev === 'number' ? rev : 0;
  }

  async commit(baseRevision: number, ops: Op[]): Promise<CommitResult> {
    const err = validateOps(ops);
    if (err) throw new Error(`Refused to save: ${err}`);
    const tx = this.d().transaction(['records', 'meta'], 'readwrite');
    const meta = tx.objectStore('meta');
    const records = tx.objectStore('records');
    const savedAt = new Date().toISOString();
    let stale: number | null = null;
    const finished = done(tx);
    const r = meta.get('revision');
    r.onsuccess = () => {
      const current = typeof r.result === 'number' ? r.result : 0;
      if (current !== baseRevision) {
        stale = current;
        tx.abort();
        return;
      }
      for (const op of ops) {
        if (op.v === null) records.delete([op.c, op.id]);
        else records.put({ c: op.c, id: op.id, v: op.v });
      }
      meta.put(current + 1, 'revision');
      meta.put(savedAt, 'lastSavedAt');
      meta.put(SCHEMA_VERSION, 'schemaVersion');
    };
    try {
      await finished;
    } catch (e) {
      if (stale !== null) throw new StaleError(stale);
      throw e;
    }
    return { revision: baseRevision + 1, savedAt };
  }

  async replaceAll(baseRevision: number, data: RecordsByCollection, reason: string): Promise<CommitResult> {
    await this.createSnapshot(`before ${reason}`);
    const tx = this.d().transaction(['records', 'meta'], 'readwrite');
    const meta = tx.objectStore('meta');
    const records = tx.objectStore('records');
    const savedAt = new Date().toISOString();
    let stale: number | null = null;
    const finished = done(tx);
    const r = meta.get('revision');
    r.onsuccess = () => {
      const current = typeof r.result === 'number' ? r.result : 0;
      if (current !== baseRevision) {
        stale = current;
        tx.abort();
        return;
      }
      records.clear();
      for (const c of COLLECTIONS) {
        for (const v of data[c] ?? []) records.put({ c, id: (v as { id: string }).id, v });
      }
      meta.put(current + 1, 'revision');
      meta.put(savedAt, 'lastSavedAt');
      meta.put(SCHEMA_VERSION, 'schemaVersion');
    };
    try {
      await finished;
    } catch (e) {
      if (stale !== null) throw new StaleError(stale);
      throw e;
    }
    return { revision: baseRevision + 1, savedAt };
  }

  async info(): Promise<StorageInfo> {
    let bytes: number | null = null;
    let persisted: boolean | null = null;
    try {
      const est = await navigator.storage?.estimate?.();
      bytes = est?.usage ?? null;
      persisted = (await navigator.storage?.persisted?.()) ?? null;
    } catch {
      /* unavailable on some file:// profiles */
    }
    const where = typeof location !== 'undefined' ? (location.protocol === 'file:' ? decodeURIComponent(location.pathname) : location.origin) : 'this browser';
    return {
      mode: 'browser',
      label: 'This browser (portable file)',
      location: `IndexedDB “${this.name}” in this browser profile, tied to ${where}`,
      detail:
        'Data lives inside this browser profile for this exact file location. Moving or renaming Planner.html, switching browser or profile, clearing site data or using a private window makes it unreachable. Keep backups, and move data with Backup → Restore.',
      bytes,
      schemaVersion: SCHEMA_VERSION,
      backupsLocation: 'Safety snapshots are kept inside this browser (last 6). Download real backups from Me.',
      persisted,
    };
  }

  async listSnapshots(): Promise<SnapshotInfo[]> {
    const all = (await req(this.d().transaction('snapshots').objectStore('snapshots').getAll())) as Array<SnapshotInfo & { text: string }>;
    return all.map(({ id, createdAt, reason, bytes }) => ({ id, createdAt, reason, bytes })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async readSnapshot(id: string): Promise<string> {
    const row = (await req(this.d().transaction('snapshots').objectStore('snapshots').get(id))) as { text: string } | undefined;
    if (!row) throw new Error('Snapshot not found.');
    return row.text;
  }

  async createSnapshot(reason: string): Promise<SnapshotInfo> {
    const snap = await this.load();
    const now = new Date();
    const text = JSON.stringify(makeBackup(recordsToDb(snap.records), 'browser', now));
    const info: SnapshotInfo = { id: `snap-${now.toISOString().replace(/[:.]/g, '-')}`, createdAt: now.toISOString(), reason, bytes: text.length };
    const tx = this.d().transaction('snapshots', 'readwrite');
    const store = tx.objectStore('snapshots');
    store.put({ ...info, text });
    const keysReq = store.getAllKeys();
    keysReq.onsuccess = () => {
      const keys = (keysReq.result as string[]).sort();
      for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_SNAPSHOTS))) store.delete(k);
    };
    await done(tx);
    return info;
  }
}
