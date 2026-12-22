// Single source of truth. Views read `state.db`; every change goes through
// `tx()`, which applies it in memory immediately and queues a row-level,
// revision-checked commit. A failed commit is never reported as saved.
import { dbToRecords, recordsToDb, type RecordsByCollection } from '../domain/backup';
import { deviceTimeZone } from '../domain/dates';
import { DEFAULT_PRESET } from '../domain/themes';
import { emptyDb, type CollectionName, type Collections, type Db, type Op, type Settings } from '../domain/types';
import { validateRecord } from '../domain/validate';
import { StaleError, type Repository } from './repository';
import { clearToasts } from './toast';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface StoreState {
  status: 'loading' | 'ready' | 'fatal';
  fatal: string | null;
  db: Db;
  revision: number;
  save: SaveState;
  saveError: string | null;
  lastSavedAt: string | null;
  pending: number;
}

export class Tx {
  ops: Op[] = [];
  inverse: Op[] = [];
  private touched = new Set<string>();
  private copied = new Set<CollectionName>();
  db: Db;

  constructor(base: Db, readonly now: Date) {
    this.db = { ...base };
  }

  get nowIso(): string {
    return this.now.toISOString();
  }

  get<C extends CollectionName>(c: C, id: string): Collections[C] | undefined {
    return this.db[c][id];
  }

  all<C extends CollectionName>(c: C): Collections[C][] {
    return Object.values(this.db[c]);
  }

  private touch(c: CollectionName, id: string) {
    const key = `${c}\u0000${id}`;
    if (!this.touched.has(key)) {
      this.touched.add(key);
      const prior = this.db[c][id];
      this.inverse.unshift({ c, id, v: prior === undefined ? null : prior });
    }
    if (!this.copied.has(c)) {
      this.copied.add(c);
      (this.db as Record<string, unknown>)[c] = { ...this.db[c] };
    }
  }

  put<C extends CollectionName>(c: C, rec: Collections[C]): Collections[C] {
    const err = validateRecord(c, rec);
    if (err) throw new Error(err);
    this.touch(c, rec.id);
    (this.db[c] as Record<string, unknown>)[rec.id] = rec;
    this.ops.push({ c, id: rec.id, v: rec });
    return rec;
  }

  /** Shallow-merge a patch into an existing record. */
  patch<C extends CollectionName>(c: C, id: string, patch: Partial<Collections[C]>): Collections[C] | undefined {
    const cur = this.db[c][id];
    if (!cur) return undefined;
    return this.put(c, { ...cur, ...patch });
  }

  del(c: CollectionName, id: string): void {
    if (!(id in this.db[c])) return;
    this.touch(c, id);
    delete (this.db[c] as Record<string, unknown>)[id];
    this.ops.push({ c, id, v: null });
  }
}

export function defaultSettings(now: Date, timeZone = deviceTimeZone()): Settings {
  return {
    id: 'main',
    name: '',
    timeZone,
    dateFormat: 'mdy',
    hour12: true,
    weekStart: 1,
    planningYear: null,
    historyYear: null,
    onboardingDone: false,
    motion: 'system',
    currentBookId: null,
    captureDraft: '',
    themePreset: DEFAULT_PRESET,
    themeOverrides: {},
    lastBackupAt: null,
    overdueDismissed: null,
    updatedAt: now.toISOString(),
  };
}

function applyOps(db: Db, ops: Op[]): Db {
  const next = { ...db } as Record<string, Record<string, unknown>>;
  const copied = new Set<string>();
  for (const op of ops) {
    if (!copied.has(op.c)) {
      copied.add(op.c);
      next[op.c] = { ...next[op.c] };
    }
    if (op.v === null) delete next[op.c][op.id];
    else next[op.c][op.id] = op.v;
  }
  return next as unknown as Db;
}

function coalesce(ops: Op[]): Op[] {
  const last = new Map<string, Op>();
  for (const op of ops) {
    const key = `${op.c}\u0000${op.id}`;
    last.delete(key);
    last.set(key, op);
  }
  return [...last.values()];
}

export interface ChannelLike {
  postMessage(msg: unknown): void;
   
  onmessage: ((ev: any) => void) | null;
  close(): void;
}

export interface StoreOptions {
  now?: () => Date;
  channel?: ChannelLike | null;
  /** ms to wait before committing, lets rapid edits batch */
  flushDelay?: number;
  retryDelay?: number;
}

export class PlannerStore {
  private state: StoreState = {
    status: 'loading', fatal: null, db: emptyDb(), revision: 0, save: 'idle', saveError: null, lastSavedAt: null, pending: 0,
  };
  private listeners = new Set<() => void>();
  private queue: Op[] = [];
  private inflight: Op[] | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> | null = null;
  private failures = 0;
  readonly now: () => Date;
  private channel: ChannelLike | null;
  private flushDelay: number;
  private retryDelay: number;

  constructor(readonly repo: Repository, opts: StoreOptions = {}) {
    this.now = opts.now ?? (() => new Date());
    this.flushDelay = opts.flushDelay ?? 30;
    this.retryDelay = opts.retryDelay ?? 4000;
    this.channel = opts.channel ?? null;
    if (this.channel) {
      this.channel.onmessage = (ev: { data: unknown }) => {
        const d = ev.data as { revision?: number } | null;
        if (d && typeof d.revision === 'number' && d.revision !== this.state.revision) void this.syncExternal();
      };
    }
  }

  getState = (): StoreState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(patch: Partial<StoreState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  get db(): Db {
    return this.state.db;
  }

  async init(): Promise<void> {
    try {
      await this.repo.open();
      const snap = await this.repo.load();
      this.set({ status: 'ready', db: recordsToDb(snap.records), revision: snap.revision, lastSavedAt: snap.lastSavedAt });
      if (!this.state.db.settings.main) {
        // First launch of an empty store: create the settings row only. Never sample data.
        this.tx((t) => t.put('settings', defaultSettings(t.now)));
      }
    } catch (e) {
      this.set({ status: 'fatal', fatal: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Run a mutation. Returns the callback's result plus the inverse ops (for undo). */
  tx<T>(fn: (t: Tx) => T): { result: T; inverse: Op[] } {
    if (this.state.status !== 'ready') throw new Error('Storage is not ready.');
    const t = new Tx(this.state.db, this.now());
    const result = fn(t);
    if (t.ops.length) {
      this.queue.push(...t.ops);
      this.set({ db: t.db, pending: this.queue.length + (this.inflight?.length ?? 0), save: this.state.save === 'error' ? 'error' : 'saving' });
      this.schedule();
    }
    return { result, inverse: t.inverse };
  }

  /** Apply raw ops (undo). */
  apply(ops: Op[]): void {
    if (!ops.length) return;
    this.tx((t) => {
      for (const op of ops) {
        if (op.v === null) t.del(op.c, op.id);
        else t.put(op.c, op.v as never);
      }
    });
  }

  private schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.flushDelay);
  }

  /** Commit everything queued. Resolves when the queue is empty or a save failed. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.flushing) {
      this.flushing = this.run().finally(() => {
        this.flushing = null;
      });
    }
    return this.flushing;
  }

  private async run(): Promise<void> {
    while (this.queue.length) {
      const batch = coalesce(this.queue);
      this.inflight = batch;
      this.queue = [];
      let attempts = 0;
      for (;;) {
        try {
          const res = await this.repo.commit(this.state.revision, batch);
          this.inflight = null;
          this.failures = 0;
          this.set({
            revision: res.revision, lastSavedAt: res.savedAt, saveError: null,
            pending: this.queue.length, save: this.queue.length ? 'saving' : 'saved',
          });
          this.channel?.postMessage({ revision: res.revision });
          break;
        } catch (e) {
          if (e instanceof StaleError && attempts < 4) {
            attempts++;
            // Another tab wrote first. Take its state, lay our pending rows on top, try again.
            try {
              const snap = await this.repo.load();
              const merged = applyOps(recordsToDb(snap.records), [...batch, ...this.queue]);
              this.set({ db: merged, revision: snap.revision });
              continue;
            } catch (loadErr) {
              e = loadErr;
            }
          }
          this.queue = [...(this.inflight ?? []), ...this.queue];
          this.inflight = null;
          this.failures++;
          this.set({ save: 'error', saveError: e instanceof Error ? e.message : String(e), pending: this.queue.length });
          this.scheduleRetry();
          return;
        }
      }
    }
  }

  private scheduleRetry() {
    if (this.retryTimer || this.retryDelay <= 0) return;
    const delay = Math.min(30000, this.retryDelay * Math.max(1, this.failures));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.queue.length) void this.flush();
    }, delay);
  }

  /** Manual retry from the "not saved" banner. */
  retry(): Promise<void> {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    return this.flush();
  }

  hasPending(): boolean {
    return this.queue.length > 0 || !!this.inflight;
  }

  /** Another tab/window may have written: pull its state when we have nothing unsaved. */
  async syncExternal(): Promise<void> {
    if (this.state.status !== 'ready') return;
    if (this.hasPending()) {
      void this.flush();
      return;
    }
    try {
      const rev = await this.repo.revision();
      if (rev === this.state.revision || this.hasPending()) return;
      const snap = await this.repo.load();
      if (this.hasPending()) return;
      this.set({ db: recordsToDb(snap.records), revision: snap.revision, lastSavedAt: snap.lastSavedAt });
    } catch {
      /* next save will surface the problem */
    }
  }

  /** Atomic restore / reset. Pending edits are flushed first so the safety snapshot is complete. */
  async replaceAll(data: RecordsByCollection, reason: string): Promise<void> {
    await this.flush();
    if (this.hasPending()) throw new Error('Unsaved changes could not be written, so the restore was not started.');
    let res;
    try {
      res = await this.repo.replaceAll(this.state.revision, data, reason);
    } catch (e) {
      // Same rejection as before, but in words the restore / reset dialog can show.
      if (e instanceof StaleError) e.message = 'The planner was changed in another window since this one loaded it. Reload this page to see the latest data, then try again.';
      throw e;
    }
    clearToasts(); // stale Undo actions must not touch the new data
    this.set({ db: recordsToDb(data), revision: res.revision, lastSavedAt: res.savedAt, save: 'saved', saveError: null, pending: 0 });
    if (!this.state.db.settings.main) this.tx((t) => t.put('settings', defaultSettings(t.now)));
    this.channel?.postMessage({ revision: res.revision });
  }

  records(): RecordsByCollection {
    return dbToRecords(this.state.db);
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.channel?.close();
  }
}
