// Civil-date maths. Pure functions that never depend on the machine's local zone:
// dates are computed on a UTC day-number line, and "now" is projected into an
// explicit IANA zone with Intl.
import type { CivilDate, WallTime } from './types';

const DAY_MS = 86_400_000;

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n: number, l = 2) => String(n).padStart(l, '0');

export function ymd(y: number, m: number, d: number): CivilDate {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

export function parts(date: CivilDate): { y: number; m: number; d: number } {
  return { y: +date.slice(0, 4), m: +date.slice(5, 7), d: +date.slice(8, 10) };
}

export function isValidDate(s: unknown): s is CivilDate {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = parts(s);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m) && y >= 1900 && y <= 2200;
}

export function isValidTime(s: unknown): s is WallTime {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

export function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

export function daysInYear(y: number): number {
  return isLeap(y) ? 366 : 365;
}

/** Days since 1970-01-01 */
export function toDayNum(date: CivilDate): number {
  const { y, m, d } = parts(date);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function fromDayNum(n: number): CivilDate {
  const dt = new Date(n * DAY_MS);
  return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: CivilDate, n: number): CivilDate {
  return fromDayNum(toDayNum(date) + n);
}

export function diffDays(a: CivilDate, b: CivilDate): number {
  return toDayNum(a) - toDayNum(b);
}

/** 0=Sun..6=Sat */
export function weekday(date: CivilDate): number {
  return (((toDayNum(date) + 4) % 7) + 7) % 7;
}

export function startOfWeek(date: CivilDate, weekStart: number): CivilDate {
  const back = (weekday(date) - weekStart + 7) % 7;
  return addDays(date, -back);
}

export function weekDates(date: CivilDate, weekStart: number): CivilDate[] {
  const s = startOfWeek(date, weekStart);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
}

export function addMonths(date: CivilDate, n: number): CivilDate {
  const { y, m, d } = parts(date);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return ymd(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function timeToMin(t: WallTime): number {
  return +t.slice(0, 2) * 60 + +t.slice(3, 5);
}

export function minToTime(min: number): WallTime {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

export interface ZonedNow {
  date: CivilDate;
  time: WallTime;
  /** minutes since local midnight (wall clock) */
  minutes: number;
  seconds: number;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function zoneFmt(timeZone: string): Intl.DateTimeFormat {
  let f = fmtCache.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    } catch {
      f = new Intl.DateTimeFormat('en-US', {
        hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    }
    fmtCache.set(timeZone, f);
  }
  return f;
}

/** Project an instant into wall-clock parts of an IANA zone. */
export function zoned(instant: Date, timeZone: string): ZonedNow {
  const p: Record<string, string> = {};
  for (const part of zoneFmt(timeZone).formatToParts(instant)) p[part.type] = part.value;
  const h = +p.hour % 24;
  const mi = +p.minute;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${pad(h)}:${pad(mi)}`,
    minutes: h * 60 + mi,
    seconds: +p.second,
  };
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

// ---------- formatting ----------

/** "7:30am", "9am", "4:30pm"; or "07:30" in 24h mode */
export function fmtTime(t: WallTime, hour12 = true): string {
  if (!hour12) return t;
  const min = timeToMin(t);
  const h = Math.floor(min / 60);
  const m = min % 60;
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${pad(m)}${suffix}`;
}

/** Clock style: always shows minutes. "1:27pm" */
export function fmtClock(t: WallTime, hour12 = true): string {
  if (!hour12) return t;
  const min = timeToMin(t);
  const h = Math.floor(min / 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad(min % 60)}${h < 12 ? 'am' : 'pm'}`;
}

export function fmtHourLabel(h: number, hour12 = true): string {
  if (!hour12) return `${pad(h)}:00`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${h < 12 ? 'am' : 'pm'}`;
}

/** "30 min", "1h", "1h 30m", "2h" */
export function fmtDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** "Tue Dec 15" */
export function fmtDayShort(date: CivilDate): string {
  const { m, d } = parts(date);
  return `${DAYS_SHORT[weekday(date)]} ${MONTHS_SHORT[m - 1]} ${d}`;
}

/** "Dec 15" */
export function fmtMonthDay(date: CivilDate): string {
  const { m, d } = parts(date);
  return `${MONTHS_SHORT[m - 1]} ${d}`;
}

/** Long, respecting the user's date format: "Tue, Dec 15, 2026" / "Tue, 15 Dec 2026" / "2026-12-15" */
export function fmtDateLong(date: CivilDate, format: 'mdy' | 'dmy' | 'ymd' = 'mdy'): string {
  const { y, m, d } = parts(date);
  const wd = DAYS_SHORT[weekday(date)];
  if (format === 'ymd') return `${wd} ${date}`;
  if (format === 'dmy') return `${wd}, ${d} ${MONTHS_SHORT[m - 1]} ${y}`;
  return `${wd}, ${MONTHS_SHORT[m - 1]} ${d}, ${y}`;
}

/** "DEC 14 – 20", "DEC 28 – JAN 3" */
export function fmtWeekRange(dates: CivilDate[]): string {
  const a = parts(dates[0]);
  const b = parts(dates[dates.length - 1]);
  const am = MONTHS_SHORT[a.m - 1].toUpperCase();
  const bm = MONTHS_SHORT[b.m - 1].toUpperCase();
  return a.m === b.m ? `${am} ${a.d} – ${b.d}` : `${am} ${a.d} – ${bm} ${b.d}`;
}

export function greetingFor(minutes: number): string {
  if (minutes < 5 * 60) return 'Good night';
  if (minutes < 12 * 60) return 'Good morning';
  if (minutes < 17 * 60) return 'Good afternoon';
  return 'Good evening';
}

/** Fraction of the month elapsed at the given moment (0..1). */
export function monthElapsed(date: CivilDate, minutes: number): number {
  const { y, m, d } = parts(date);
  return Math.min(1, (d - 1 + minutes / 1440) / daysInMonth(y, m));
}

/** Whole calendar days until next Jan 1. */
export function daysToNewYear(date: CivilDate): number {
  const { y } = parts(date);
  return diffDays(ymd(y + 1, 1, 1), date);
}
