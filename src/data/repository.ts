// The one storage contract. Portable mode (IndexedDB), server mode (SQLite over
// loopback HTTP) and tests (memory) all implement it, so every view and service
// runs on identical rules.
import type { RecordsByCollection } from '../domain/backup';
import type { Op } from '../domain/types';

export interface Snapshot {
  revision: number;
  lastSavedAt: string | null;
  records: Partial<RecordsByCollection>;
}

export interface CommitResult {
  revision: number;
  savedAt: string;
}

export interface SnapshotInfo {
  id: string;
  createdAt: string;
  reason: string;
  bytes: number;
}

export interface StorageInfo {
  mode: 'browser' | 'server' | 'memory';
  label: string;
  /** human-readable place where the data lives */
  location: string;
  detail: string;
  bytes: number | null;
  schemaVersion: number;
  backupsLocation: string | null;
  persisted: boolean | null;
}

/** Thrown when the store moved on since `baseRevision` (another tab or window wrote). */
export class StaleError extends Error {
  constructor(public current: number) {
    super('stale revision');
    this.name = 'StaleError';
  }
}

export interface Repository {
  readonly mode: 'browser' | 'server' | 'memory';
  /** Opens the store and proves it can persist with a real write/read round trip. Throws otherwise. */
  open(): Promise<void>;
  load(): Promise<Snapshot>;
  revision(): Promise<number>;
  /** Atomic: all ops or none. Rejects with StaleError if baseRevision is not current. */
  commit(baseRevision: number, ops: Op[]): Promise<CommitResult>;
  /** Atomic full replacement (restore / reset). Takes a safety snapshot first. */
  replaceAll(baseRevision: number, data: RecordsByCollection, reason: string): Promise<CommitResult>;
  info(): Promise<StorageInfo>;
  listSnapshots(): Promise<SnapshotInfo[]>;
  /** Returns backup-file JSON text of a stored snapshot. */
  readSnapshot(id: string): Promise<string>;
  createSnapshot(reason: string): Promise<SnapshotInfo>;
}
