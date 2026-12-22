// Server mode: the same contract over the loopback API backed by SQLite.
import type { RecordsByCollection } from '../domain/backup';
import { APP_ID, type Op } from '../domain/types';
import { StaleError, type CommitResult, type Repository, type Snapshot, type SnapshotInfo, type StorageInfo } from './repository';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'X-Planner': '1', ...(init?.headers ?? {}) },
      cache: 'no-store',
    });
  } catch {
    throw new Error('The local planner server is not reachable. Start it again with “Start Planner.command”.');
  }
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { revision?: number };
    throw new StaleError(typeof body.revision === 'number' ? body.revision : -1);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `The planner server answered ${res.status}.`);
  }
  return (await res.json()) as T;
}

export class HttpRepository implements Repository {
  readonly mode = 'server' as const;

  async open(): Promise<void> {
    const info = await call<{ app: string; ok: boolean }>('/api/health');
    if (info.app !== APP_ID || !info.ok) throw new Error('The address answered, but it is not the planner server.');
  }

  load(): Promise<Snapshot> {
    return call<Snapshot>('/api/state');
  }

  async revision(): Promise<number> {
    return (await call<{ revision: number }>('/api/revision')).revision;
  }

  commit(baseRevision: number, ops: Op[]): Promise<CommitResult> {
    return call<CommitResult>('/api/commit', { method: 'POST', body: JSON.stringify({ baseRevision, ops }) });
  }

  replaceAll(baseRevision: number, data: RecordsByCollection, reason: string): Promise<CommitResult> {
    return call<CommitResult>('/api/replace', { method: 'POST', body: JSON.stringify({ baseRevision, data, reason }) });
  }

  info(): Promise<StorageInfo> {
    return call<StorageInfo>('/api/info');
  }

  listSnapshots(): Promise<SnapshotInfo[]> {
    return call<SnapshotInfo[]>('/api/snapshots');
  }

  async readSnapshot(id: string): Promise<string> {
    const r = await call<{ text: string }>(`/api/snapshots/${encodeURIComponent(id)}`);
    return r.text;
  }

  createSnapshot(reason: string): Promise<SnapshotInfo> {
    return call<SnapshotInfo>('/api/snapshots', { method: 'POST', body: JSON.stringify({ reason }) });
  }
}
