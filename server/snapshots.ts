// Snapshot files: ordinary backup JSON written next to the database, so any of
// them can be restored through Backup → Restore in either storage mode.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeBackup, recordsToDb, type RecordsByCollection } from '../src/domain/backup';

export interface SnapshotMeta {
  id: string;
  createdAt: string;
  reason: string;
  bytes: number;
}

/** The only filenames ever read from or listed in the backups directory. */
export const SNAPSHOT_ID = /^planner-snapshot-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;

export const KEEP_DAILY = 14;
export const KEEP_OTHER = 10;
export const DAILY = 'daily';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function localDay(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

function stamp(d: Date): string {
  return `${localDay(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function slugReason(reason: unknown): string {
  const s = (typeof reason === 'string' ? reason : '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return s || 'manual';
}

function parse(id: string): { time: Date; slug: string } | null {
  const m = SNAPSHOT_ID.exec(id);
  if (!m || id.length > 120) return null;
  const time = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (Number.isNaN(time.getTime())) return null;
  return { time, slug: m[7] };
}

export function isSnapshotId(id: string): boolean {
  return parse(id) !== null;
}

export class SnapshotStore {
  readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'backups');
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  /** Newest first. */
  list(): SnapshotMeta[] {
    const out: (SnapshotMeta & { t: number })[] = [];
    for (const name of readdirSync(this.dir)) {
      const p = parse(name);
      if (!p) continue;
      try {
        const st = statSync(join(this.dir, name));
        if (!st.isFile()) continue;
        out.push({ id: name, createdAt: p.time.toISOString(), reason: p.slug.replace(/-/g, ' '), bytes: st.size, t: p.time.getTime() });
      } catch {
        /* vanished meanwhile */
      }
    }
    out.sort((a, b) => b.t - a.t || (a.id < b.id ? 1 : -1));
    return out.map(({ t: _t, ...info }) => info);
  }

  hasDailyFor(day: string): boolean {
    return readdirSync(this.dir).some((n) => n.startsWith(`planner-snapshot-${day}-`) && parse(n)?.slug === DAILY);
  }

  create(records: RecordsByCollection, reason: unknown, now = new Date()): SnapshotMeta {
    const slug = slugReason(reason);
    // One file per second at most: move forward until the name is free, which also keeps ordering stable.
    let at = new Date(Math.floor(now.getTime() / 1000) * 1000);
    // Never file a new snapshot before an existing one. In a quick burst the names run ahead of
    // the clock; reusing a freed earlier second would make this snapshot the oldest and prune it at once.
    const newest = this.list()[0];
    if (newest && Date.parse(newest.createdAt) >= at.getTime()) at = new Date(Date.parse(newest.createdAt) + 1000);
    let id = `planner-snapshot-${stamp(at)}-${slug}.json`;
    while (existsSync(join(this.dir, id)) || this.sameSecondExists(stamp(at))) {
      at = new Date(at.getTime() + 1000);
      id = `planner-snapshot-${stamp(at)}-${slug}.json`;
    }
    const text = JSON.stringify(makeBackup(recordsToDb(records), 'server', now));
    const tmp = join(this.dir, `.tmp-${process.pid}-${Date.now()}`);
    try {
      writeFileSync(tmp, text, { mode: 0o600, flush: true });
      renameSync(tmp, join(this.dir, id));
    } catch (e) {
      try {
        unlinkSync(tmp);
      } catch {
        /* nothing to clean */
      }
      throw e;
    }
    this.prune();
    return { id, createdAt: at.toISOString(), reason: slug.replace(/-/g, ' '), bytes: Buffer.byteLength(text) };
  }

  private sameSecondExists(prefix: string): boolean {
    return readdirSync(this.dir).some((n) => n.startsWith(`planner-snapshot-${prefix}-`) && parse(n) !== null);
  }

  /** Backup JSON text, or null when there is no such snapshot. The id must already satisfy isSnapshotId. */
  read(id: string): string | null {
    if (!isSnapshotId(id)) return null;
    const file = join(this.dir, id);
    try {
      if (!statSync(file).isFile()) return null;
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  }

  /** Keeps the newest 14 daily snapshots and the newest 10 of every other kind. */
  prune(): void {
    let daily = 0;
    let other = 0;
    for (const s of this.list()) {
      const isDaily = parse(s.id)?.slug === DAILY;
      const keep = isDaily ? ++daily <= KEEP_DAILY : ++other <= KEEP_OTHER;
      if (keep) continue;
      try {
        unlinkSync(join(this.dir, s.id));
      } catch {
        /* retried on the next prune */
      }
    }
  }
}
