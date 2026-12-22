// SQLite persistence for server mode (node:sqlite, synchronous API).
// One row per record; every mutation is a BEGIN IMMEDIATE transaction with the
// revision check inside it, so a write is applied completely or not at all.
import { chmodSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RecordsByCollection } from '../src/domain/backup';
import { APP_ID, COLLECTIONS, SCHEMA_VERSION, type Op } from '../src/domain/types';

export const DB_FILENAME = 'planner.sqlite';

/** Thrown when a write is based on an older revision than the stored one. */
export class StaleRevisionError extends Error {
  constructor(public current: number) {
    super('The planner data changed in another window. Reloading the latest version.');
    this.name = 'StaleRevisionError';
  }
}

/** Thrown at startup when the database file cannot be used. Never recovered from silently. */
export class DatabaseOpenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseOpenError';
  }
}

type Sqlite = typeof import('node:sqlite');
let sqlite: Sqlite | null = null;

/** Loads node:sqlite without printing its one-off ExperimentalWarning. */
function loadSqlite(): Sqlite {
  if (sqlite) return sqlite;
  const original = process.emitWarning;
  process.emitWarning = ((warning: unknown, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : String((warning as Error)?.message ?? '');
    if (/sqlite/i.test(text)) return;
    (original as (...a: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    sqlite = createRequire(import.meta.url)('node:sqlite') as Sqlite;
  } catch {
    throw new DatabaseOpenError(`This Node.js (${process.version}) has no built-in SQLite. Install Node 22.13 or newer.`);
  } finally {
    process.emitWarning = original;
  }
  return sqlite;
}

/** Ordered schema steps. Append only — never edit a released step. */
const MIGRATIONS: ((db: DatabaseSync) => void)[] = [
  (db) => {
    db.exec(`
      CREATE TABLE records(
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(collection, id)
      ) WITHOUT ROWID;
      CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    const put = db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)');
    put.run('app', APP_ID);
    put.run('revision', '0');
    put.run('lastSavedAt', '');
    put.run('schemaVersion', String(SCHEMA_VERSION));
  },
];

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Looks at an existing file read-only and refuses anything that is not a healthy
 * planner database. Nothing is written, so a foreign or damaged file stays untouched.
 */
function inspectExisting(file: string): void {
  const { DatabaseSync } = loadSqlite();
  const refuse = (why: string): never => {
    throw new DatabaseOpenError(
      `Cannot use the planner database at ${file}: ${why} ` +
        'The file was left untouched and no other database was created. ' +
        'Move it aside (or restore a copy from the backups folder next to it) and start again.',
    );
  };
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(file, { readOnly: true });
  } catch (e) {
    return refuse(`it could not be opened (${describe(e)}).`);
  }
  try {
    let tables: string[];
    try {
      tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    } catch (e) {
      return refuse(`it is not a readable SQLite database (${describe(e)}).`);
    }
    if (tables.length === 0) return; // an empty SQLite file: safe to initialise
    for (const t of ['schema_migrations', 'records', 'meta']) {
      if (!tables.includes(t)) return refuse('it is a SQLite file, but not a planner database.');
    }
    const app = db.prepare("SELECT value FROM meta WHERE key = 'app'").get() as { value: string } | undefined;
    if (app?.value !== APP_ID) return refuse('it is a SQLite file, but not a planner database.');
    const v = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null };
    if ((v.v ?? 0) > MIGRATIONS.length) {
      return refuse(`it was written by a newer planner (database version ${v.v}, this app knows ${MIGRATIONS.length}). Update the app.`);
    }
    try {
      const check = db.prepare('PRAGMA quick_check').all() as Record<string, unknown>[];
      const first = check[0] ? String(Object.values(check[0])[0]) : 'no result';
      if (first !== 'ok') return refuse(`its integrity check failed (${first}).`);
    } catch (e) {
      return refuse(`its integrity check failed (${describe(e)}).`);
    }
  } finally {
    db.close();
  }
}

export class PlannerDb {
  readonly file: string;
  private db: DatabaseSync;
  private closed = false;

  constructor(readonly dataDir: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.file = join(dataDir, DB_FILENAME);
    const existed = existsSync(this.file);
    if (existed) {
      if (!statSync(this.file).isFile()) throw new DatabaseOpenError(`Cannot use ${this.file}: it is not a regular file.`);
      if (statSync(this.file).size > 0) inspectExisting(this.file);
    }
    const { DatabaseSync } = loadSqlite();
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(this.file);
      this.db = db;
      // WAL + synchronous=FULL: every committed transaction is fsynced before the
      // client is told "saved". Writes are tiny and single-user, so durability wins.
      db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
      this.migrate();
    } catch (e) {
      try {
        db?.close();
      } catch {
        /* already closed */
      }
      if (e instanceof DatabaseOpenError) throw e;
      throw new DatabaseOpenError(`Cannot open the planner database at ${this.file}: ${describe(e)}. No other database was created.`);
    }
    if (!existed) {
      try {
        chmodSync(this.file, 0o600);
      } catch {
        /* best effort */
      }
    }
  }

  private migrate(): void {
    this.tx(() => {
      this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT)');
      const row = this.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null };
      const current = row.v ?? 0;
      if (current > MIGRATIONS.length) throw new DatabaseOpenError(`The database at ${this.file} was written by a newer planner. Update the app.`);
      for (let v = current; v < MIGRATIONS.length; v++) {
        MIGRATIONS[v](this.db);
        this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(v + 1, new Date().toISOString());
      }
    });
  }

  /** BEGIN IMMEDIATE … COMMIT, ROLLBACK on any error. */
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* the transaction is already gone */
      }
      throw e;
    }
  }

  private meta(key: string): string {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? '';
  }

  revision(): number {
    return Number(this.meta('revision')) || 0;
  }

  lastSavedAt(): string | null {
    return this.meta('lastSavedAt') || null;
  }

  recordCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM records').get() as { n: number }).n;
  }

  records(): RecordsByCollection {
    const out = {} as RecordsByCollection;
    for (const c of COLLECTIONS) out[c] = [];
    const rows = this.db.prepare('SELECT collection, json FROM records ORDER BY collection, id').all() as { collection: string; json: string }[];
    for (const r of rows) {
      const list = (out as Record<string, unknown[]>)[r.collection];
      if (list) list.push(JSON.parse(r.json));
    }
    return out;
  }

  private bump(expected: number, now: string): number {
    const current = this.revision();
    if (current !== expected) throw new StaleRevisionError(current);
    const next = current + 1;
    const set = this.db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    set.run('revision', String(next));
    set.run('lastSavedAt', now);
    set.run('schemaVersion', String(SCHEMA_VERSION));
    return next;
  }

  /** Applies validated ops atomically. Throws StaleRevisionError when baseRevision is not current. */
  commit(baseRevision: number, ops: Op[], now: string): number {
    return this.tx(() => {
      const next = this.bump(baseRevision, now);
      const upsert = this.db.prepare(
        'INSERT INTO records(collection, id, json, updated_at) VALUES (?, ?, ?, ?) ' +
          'ON CONFLICT(collection, id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at',
      );
      const del = this.db.prepare('DELETE FROM records WHERE collection = ? AND id = ?');
      for (const op of ops) {
        if (op.v === null) del.run(op.c, op.id);
        else upsert.run(op.c, op.id, JSON.stringify(op.v), now);
      }
      return next;
    });
  }

  /** Replaces every record atomically. `beforeWrite` runs inside the transaction after the revision check. */
  replaceAll(baseRevision: number, data: RecordsByCollection, now: string, beforeWrite?: () => void): number {
    return this.tx(() => {
      const next = this.bump(baseRevision, now);
      beforeWrite?.();
      this.db.exec('DELETE FROM records');
      const insert = this.db.prepare('INSERT INTO records(collection, id, json, updated_at) VALUES (?, ?, ?, ?)');
      for (const c of COLLECTIONS) {
        for (const r of data[c] ?? []) insert.run(c, (r as { id: string }).id, JSON.stringify(r), now);
      }
      return next;
    });
  }

  /** Database size on disk, including the write-ahead log. */
  bytes(): number {
    let total = 0;
    for (const f of [this.file, `${this.file}-wal`]) {
      try {
        total += statSync(f).size;
      } catch {
        /* no wal yet */
      }
    }
    return total;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      /* best effort */
    }
    this.db.close();
  }
}
