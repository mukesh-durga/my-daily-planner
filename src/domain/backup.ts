// Versioned JSON backup: the single transfer format between portable (IndexedDB)
// and server (SQLite) modes. Validation is all-or-nothing and happens before any
// existing data is touched.
import { APP_ID, COLLECTIONS, SCHEMA_VERSION, emptyDb, type CollectionName, type Db } from './types';
import { validateRecord } from './validate';

export type RecordsByCollection = Record<CollectionName, unknown[]>;

export interface BackupFile {
  app: typeof APP_ID;
  kind: 'backup';
  schemaVersion: number;
  exportedAt: string;
  mode: string;
  counts: Record<string, number>;
  data: RecordsByCollection;
}

export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
export const MAX_RECORDS = 500_000;

export function dbToRecords(db: Db): RecordsByCollection {
  const out = {} as RecordsByCollection;
  for (const c of COLLECTIONS) out[c] = Object.values(db[c]);
  return out;
}

export function recordsToDb(records: Partial<Record<string, unknown[]>>): Db {
  const db = emptyDb() as unknown as Record<string, Record<string, unknown>>;
  for (const c of COLLECTIONS) {
    for (const r of records[c] ?? []) db[c][(r as { id: string }).id] = r;
  }
  return db as unknown as Db;
}

export function countRecords(data: RecordsByCollection): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const c of COLLECTIONS) counts[c] = data[c]?.length ?? 0;
  return counts;
}

export function makeBackup(db: Db, mode: string, now: Date): BackupFile {
  const data = dbToRecords(db);
  return {
    app: APP_ID,
    kind: 'backup',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    mode,
    counts: countRecords(data),
    data,
  };
}

export function backupFilename(today: string, mode: string): string {
  return `planner-backup-${today}-${mode}.json`;
}

/** Upgrade older backup shapes to the current schema. Add a step per schema bump. */
const MIGRATIONS: Record<number, (data: any) => any> = {
  // 1: (data) => { …; return data; },
};

export type BackupCheck =
  | { ok: true; backup: BackupFile; summary: BackupSummary }
  | { ok: false; error: string };

export interface BackupSummary {
  exportedAt: string;
  mode: string;
  schemaVersion: number;
  total: number;
  counts: Record<string, number>;
  name: string;
}

/** Parse + validate text of a backup file. Never throws. */
export function checkBackupText(text: string): BackupCheck {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'The file is empty.' };
  if (text.length > MAX_BACKUP_BYTES) return { ok: false, error: 'The file is too large to be a planner backup.' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not valid JSON — it may be corrupted or incomplete.' };
  }
  return checkBackup(parsed);
}

export function checkBackup(parsed: unknown): BackupCheck {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ok: false, error: 'Not a planner backup.' };
  const b = parsed as Record<string, unknown>;
  if (b.app !== APP_ID || b.kind !== 'backup') return { ok: false, error: 'This is not a My Daily Planner backup file.' };
  if (typeof b.schemaVersion !== 'number' || !Number.isInteger(b.schemaVersion) || b.schemaVersion < 1) {
    return { ok: false, error: 'The backup has no readable version.' };
  }
  if (b.schemaVersion > SCHEMA_VERSION) {
    return { ok: false, error: `This backup was made by a newer planner (schema ${b.schemaVersion}). Update the app before restoring it.` };
  }
  if (typeof b.data !== 'object' || b.data === null || Array.isArray(b.data)) return { ok: false, error: 'The backup has no data section.' };

  let data = b.data as Record<string, unknown>;
  for (let v = b.schemaVersion; v < SCHEMA_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (!step) return { ok: false, error: `No upgrade path from schema ${v}.` };
    data = step(data);
  }
  for (const key of Object.keys(data)) {
    if (!(COLLECTIONS as string[]).includes(key)) return { ok: false, error: `Unknown section “${key.slice(0, 40)}”.` };
  }

  const clean = {} as RecordsByCollection;
  let total = 0;
  for (const c of COLLECTIONS) {
    const list = data[c] ?? [];
    if (!Array.isArray(list)) return { ok: false, error: `Section “${c}” is damaged.` };
    total += list.length;
    if (total > MAX_RECORDS) return { ok: false, error: 'The backup has more records than this planner supports.' };
    const seen = new Set<string>();
    for (let i = 0; i < list.length; i++) {
      const err = validateRecord(c, list[i]);
      if (err) return { ok: false, error: `Section “${c}”, record ${i + 1}: ${err}.` };
      const rid = (list[i] as { id: string }).id;
      if (seen.has(rid)) return { ok: false, error: `Section “${c}” has a duplicate id.` };
      seen.add(rid);
    }
    clean[c] = list;
  }
  if (clean.settings.length > 1) return { ok: false, error: 'The backup has more than one settings record.' };

  // referential integrity
  const ids = (c: CollectionName) => new Set(clean[c].map((r) => (r as { id: string }).id));
  const tasks = ids('tasks');
  const habits = ids('habits');
  const books = ids('books');
  const goals = ids('goals');
  const counters = ids('counters');
  const bad = (c: CollectionName, field: string, set: Set<string>, nullable = false) =>
    clean[c].some((r) => {
      const v = (r as Record<string, unknown>)[field];
      return nullable && v === null ? false : !set.has(v as string);
    });
  if (bad('exceptions', 'taskId', tasks)) return { ok: false, error: 'A recurrence exception points to a missing task.' };
  if (bad('completions', 'taskId', tasks)) return { ok: false, error: 'A completion points to a missing task.' };
  if (bad('priorities', 'taskId', tasks, true)) return { ok: false, error: 'A priority points to a missing task.' };
  if (bad('habitLogs', 'habitId', habits)) return { ok: false, error: 'A habit log points to a missing habit.' };
  if (bad('reading', 'bookId', books)) return { ok: false, error: 'A reading log points to a missing book.' };
  if (bad('goalSteps', 'goalId', goals)) return { ok: false, error: 'A goal step points to a missing goal.' };
  if (bad('counterResets', 'counterId', counters)) return { ok: false, error: 'A streak reset points to a missing counter.' };

  const backup: BackupFile = {
    app: APP_ID,
    kind: 'backup',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: typeof b.exportedAt === 'string' && !Number.isNaN(Date.parse(b.exportedAt)) ? b.exportedAt : new Date(0).toISOString(),
    mode: typeof b.mode === 'string' ? b.mode.slice(0, 20) : 'unknown',
    counts: countRecords(clean),
    data: clean,
  };
  const settings = clean.settings[0] as { name?: string } | undefined;
  return {
    ok: true,
    backup,
    summary: {
      exportedAt: backup.exportedAt,
      mode: backup.mode,
      schemaVersion: b.schemaVersion,
      total,
      counts: backup.counts,
      name: settings?.name ?? '',
    },
  };
}

export const COLLECTION_LABELS: Record<CollectionName, string> = {
  settings: 'Settings', tasks: 'Tasks', exceptions: 'Recurrence exceptions', completions: 'Completions',
  priorities: 'Priorities', habits: 'Habits', habitLogs: 'Habit check-offs', water: 'Water days', sleep: 'Sleep nights',
  moves: 'Movement entries', checkins: 'Check-ins', books: 'Books', reading: 'Reading days', targets: 'Goal changes',
  counters: 'Streak counters', counterResets: 'Streak resets', journal: 'Journal lines', notes: 'Notes',
  yearPlans: 'Year words', ratings: 'Life ratings', goals: 'Goals', goalSteps: 'Goal steps',
};
