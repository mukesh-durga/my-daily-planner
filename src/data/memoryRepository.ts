// In-memory repository for unit tests. Supports failure injection so the
// "never claim a save that failed" rules can be tested.
import { makeBackup, recordsToDb, type RecordsByCollection } from '../domain/backup';
import { COLLECTIONS, SCHEMA_VERSION, type Op } from '../domain/types';
import { validateOps } from '../domain/validate';
import { StaleError, type CommitResult, type Repository, type Snapshot, type SnapshotInfo, type StorageInfo } from './repository';

export class MemoryRepository implements Repository {
  readonly mode = 'memory' as const;
  rows = new Map<string, { c: string; id: string; v: unknown }>();
  rev = 0;
  lastSavedAt: string | null = null;
  snapshots: Array<SnapshotInfo & { text: string }> = [];
  /** set to make the next N commits fail */
  failNext = 0;
  commits = 0;

  async open(): Promise<void> {}

  async load(): Promise<Snapshot> {
    const records: Record<string, unknown[]> = {};
    for (const row of this.rows.values()) (records[row.c] ??= []).push(structuredClone(row.v));
    return { revision: this.rev, lastSavedAt: this.lastSavedAt, records };
  }

  async revision(): Promise<number> {
    return this.rev;
  }

  async commit(baseRevision: number, ops: Op[]): Promise<CommitResult> {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('disk full (simulated)');
    }
    const err = validateOps(ops);
    if (err) throw new Error(`Refused to save: ${err}`);
    if (baseRevision !== this.rev) throw new StaleError(this.rev);
    for (const op of ops) {
      const key = `${op.c}\u0000${op.id}`;
      if (op.v === null) this.rows.delete(key);
      else this.rows.set(key, { c: op.c, id: op.id, v: structuredClone(op.v) });
    }
    this.rev++;
    this.commits++;
    this.lastSavedAt = new Date().toISOString();
    return { revision: this.rev, savedAt: this.lastSavedAt };
  }

  async replaceAll(baseRevision: number, data: RecordsByCollection, reason: string): Promise<CommitResult> {
    if (baseRevision !== this.rev) throw new StaleError(this.rev);
    await this.createSnapshot(`before ${reason}`);
    this.rows.clear();
    for (const c of COLLECTIONS) for (const v of data[c] ?? []) this.rows.set(`${c}\u0000${(v as { id: string }).id}`, { c, id: (v as { id: string }).id, v: structuredClone(v) });
    this.rev++;
    this.lastSavedAt = new Date().toISOString();
    return { revision: this.rev, savedAt: this.lastSavedAt };
  }

  async info(): Promise<StorageInfo> {
    return { mode: 'memory', label: 'Memory (tests)', location: 'memory', detail: '', bytes: null, schemaVersion: SCHEMA_VERSION, backupsLocation: null, persisted: false };
  }

  async listSnapshots(): Promise<SnapshotInfo[]> {
    return this.snapshots.map(({ id, createdAt, reason, bytes }) => ({ id, createdAt, reason, bytes }));
  }

  async readSnapshot(id: string): Promise<string> {
    const s = this.snapshots.find((x) => x.id === id);
    if (!s) throw new Error('Snapshot not found.');
    return s.text;
  }

  async createSnapshot(reason: string): Promise<SnapshotInfo> {
    const snap = await this.load();
    const text = JSON.stringify(makeBackup(recordsToDb(snap.records), 'memory', new Date()));
    const info = { id: `snap-${this.snapshots.length + 1}`, createdAt: new Date().toISOString(), reason, bytes: text.length };
    this.snapshots.push({ ...info, text });
    return info;
  }
}
