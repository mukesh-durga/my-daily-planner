// Record validation shared by the browser store, the SQLite server and backup
// restore. Anything that fails here is never written.
import { isValidDate, isValidTime, isValidTimeZone } from './dates';
import { isHex } from './themes';
import { COLLECTIONS, LIFE_AREAS, type CollectionName, type Op } from './types';

type V = (v: unknown) => boolean;

const str = (max: number, min = 0): V => (v) => typeof v === 'string' && v.length >= min && v.length <= max;
// Ids key plain-object maps (Db), so names inherited from Object.prototype ('__proto__', 'constructor', …) are refused.
const id: V = (v) => typeof v === 'string' && v.length >= 1 && v.length <= 120 && !/[\u0000-\u001f]/.test(v) && !(v in Object.prototype);
const date: V = (v) => isValidDate(v);
const time: V = (v) => isValidTime(v);
const iso: V = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
const bool: V = (v) => typeof v === 'boolean';
const int = (min: number, max: number): V => (v) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const num = (min: number, max: number): V => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const nul = (inner: V): V => (v) => v === null || inner(v);
const opt = (inner: V): V & { optional: true } => Object.assign((v: unknown) => v === undefined || inner(v), { optional: true as const });
const oneOf = (...xs: unknown[]): V => (v) => xs.includes(v);
const arr = (inner: V, max: number): V => (v) => Array.isArray(v) && v.length <= max && v.every(inner);
const weekdays: V = (v) => Array.isArray(v) && v.length <= 7 && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) && new Set(v).size === v.length;

function obj(shape: Record<string, V>): V {
  const keys = Object.keys(shape);
  return (v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!Object.hasOwn(shape, k)) return false;
    for (const k of keys) {
      const check = shape[k] as V & { optional?: true };
      if (!(k in o) && !check.optional) return false;
      if (!check(o[k])) return false;
    }
    return true;
  };
}

const order = num(-1e9, 1e9);
const rrule = nul(obj({
  freq: oneOf('daily', 'weekly', 'monthly', 'yearly'),
  interval: int(1, 365),
  byDay: opt(weekdays),
  until: opt(nul(date)),
}));
const area = oneOf(...LIFE_AREAS);
const themeOverrides = obj({
  bg: opt(isHex), card: opt(isHex), raised: opt(isHex), border: opt(isHex), text: opt(isHex), muted: opt(isHex),
  accent: opt(isHex), chart: opt(isHex), chartMuted: opt(isHex),
  glass: opt(num(0.2, 1)), blur: opt(num(0, 40)), glow: opt(num(0, 2)), radius: opt(num(0, 32)), texture: opt(bool),
});

const SCHEMAS: Record<CollectionName, V> = {
  settings: obj({
    id: oneOf('main'), name: str(60), timeZone: (v) => typeof v === 'string' && v.length <= 64 && isValidTimeZone(v),
    dateFormat: oneOf('mdy', 'dmy', 'ymd'), hour12: bool, weekStart: int(0, 6),
    planningYear: nul(int(1900, 2200)), historyYear: nul(int(1900, 2200)), onboardingDone: bool,
    motion: oneOf('system', 'reduced', 'full'), currentBookId: nul(id), captureDraft: str(20000),
    themePreset: str(40), themeOverrides, lastBackupAt: nul(iso), overdueDismissed: nul(date), updatedAt: iso,
  }),
  tasks: obj({
    id, title: str(300, 1), notes: str(5000), date: nul(date), time: nul(time), durationMin: nul(int(5, 1440)),
    rrule, order, source: str(500), createdAt: iso, updatedAt: iso,
  }),
  exceptions: obj({
    id, taskId: id, origDate: date, cancelled: bool, date: opt(date), time: opt(nul(time)),
    durationMin: opt(nul(int(5, 1440))), title: opt(str(300, 1)), updatedAt: iso,
  }),
  completions: obj({ id, taskId: id, occ: (v) => v === 'once' || isValidDate(v), day: date, doneAt: iso }),
  priorities: obj({
    id, date, order, title: str(300), taskId: nul(id), occ: nul((v) => v === 'once' || isValidDate(v)),
    done: bool, doneAt: nul(iso), createdAt: iso,
  }),
  habits: obj({
    id, title: str(200, 1), schedules: arr(obj({ from: date, days: weekdays }), 500), order, startDate: date,
    archivedAt: nul(iso), createdAt: iso,
  }),
  habitLogs: obj({ id, habitId: id, date, at: iso }),
  water: obj({ id: date, date, count: int(0, 200), updatedAt: iso }),
  sleep: obj({ id: date, date, hours: num(0, 24), updatedAt: iso }),
  moves: obj({ id, date, minutes: int(1, 1440), at: iso }),
  checkins: obj({ id: date, date, mood: nul(int(1, 5)), energy: nul(int(1, 5)), updatedAt: iso }),
  books: obj({ id, title: str(300, 1), author: str(200), totalPages: nul(int(1, 100000)), startedOn: date, finishedOn: nul(date), createdAt: iso }),
  reading: obj({ id, bookId: id, date, pages: int(0, 10000), updatedAt: iso }),
  targets: obj({ id, kind: oneOf('water', 'sleep', 'move', 'read'), from: date, value: num(0.25, 10000), enabled: bool }),
  counters: obj({ id, name: str(200, 1), startDate: date, order, archivedAt: nul(iso), createdAt: iso }),
  counterResets: obj({ id, counterId: id, date, previousStart: date, days: int(0, 100000), at: iso }),
  journal: obj({ id: date, date, text: str(20000), updatedAt: iso }),
  notes: obj({ id, title: str(300), body: str(200000), pinned: bool, createdAt: iso, updatedAt: iso, deletedAt: nul(iso) }),
  yearPlans: obj({ id, year: int(1900, 2200), word: str(40), line: str(300), reflection: str(5000), updatedAt: iso }),
  ratings: obj({ id, year: int(1900, 2200), area, value: int(1, 10), updatedAt: iso }),
  goals: obj({
    id, year: int(1900, 2200), title: str(300, 1), description: str(5000), area: nul(area), order, done: bool,
    completedAt: nul(iso), createdAt: iso,
  }),
  goalSteps: obj({ id, goalId: id, title: str(300, 1), done: bool, doneAt: nul(iso), order }),
};

/** Composite ids must agree with their fields. */
function idRule(c: CollectionName, r: any): boolean {
  switch (c) {
    case 'exceptions': return r.id === `${r.taskId}@${r.origDate}`;
    case 'completions': return r.id === `${r.taskId}@${r.occ}`;
    case 'habitLogs': return r.id === `${r.habitId}@${r.date}`;
    case 'water': case 'sleep': case 'checkins': case 'journal': return r.id === r.date;
    case 'reading': return r.id === `${r.bookId}@${r.date}`;
    case 'targets': return r.id === `${r.kind}@${r.from}`;
    case 'yearPlans': return r.id === String(r.year);
    case 'ratings': return r.id === `${r.year}@${r.area}`;
    default: return true;
  }
}

export function isCollection(c: unknown): c is CollectionName {
  return typeof c === 'string' && (COLLECTIONS as string[]).includes(c);
}

/** Returns null when valid, otherwise a short reason. */
export function validateRecord(c: CollectionName, v: unknown): string | null {
  const schema = SCHEMAS[c];
  if (!schema) return `unknown collection ${c}`;
  if (!schema(v)) return `invalid ${c} record`;
  if (!idRule(c, v)) return `inconsistent ${c} id`;
  return null;
}

export const MAX_OPS = 20000;

export function validateOps(ops: unknown): string | null {
  if (!Array.isArray(ops)) return 'ops must be an array';
  if (ops.length === 0) return 'no ops';
  if (ops.length > MAX_OPS) return 'too many ops';
  for (const op of ops as Op[]) {
    if (typeof op !== 'object' || op === null) return 'bad op';
    if (!isCollection(op.c)) return 'bad collection';
    if (!id(op.id)) return 'bad id';
    if (op.v === null) continue;
    const err = validateRecord(op.c, op.v);
    if (err) return err;
    if ((op.v as { id: string }).id !== op.id) return 'op id mismatch';
  }
  return null;
}
