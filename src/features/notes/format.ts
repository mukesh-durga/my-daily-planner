// Timestamp formatting for notes, always in the user's time zone.
import { addDays, fmtMonthDay, fmtTime, parts, zoned } from '../../domain/dates';
import type { CivilDate } from '../../domain/types';

const cache = new Map<string, Intl.DateTimeFormat>();

function stampFmt(timeZone: string, hour12: boolean): Intl.DateTimeFormat {
  const key = `${timeZone}|${hour12}`;
  let f = cache.get(key);
  if (!f) {
    const base: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12 };
    try {
      f = new Intl.DateTimeFormat('en-US', { ...base, timeZone });
    } catch {
      f = new Intl.DateTimeFormat('en-US', base);
    }
    cache.set(key, f);
  }
  return f;
}

/** "Dec 15, 2026, 1:27 PM" / "Dec 15, 2026, 13:27" */
export function fmtStamp(iso: string, timeZone: string, hour12: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return stampFmt(timeZone, hour12).format(d);
}

/** Short list date: a time for today, "Yesterday", "Dec 15", or "Dec 15, 2025". */
export function fmtListDate(iso: string, today: CivilDate, timeZone: string, hour12: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const z = zoned(d, timeZone);
  if (z.date === today) return fmtTime(z.time, hour12);
  if (z.date === addDays(today, -1)) return 'Yesterday';
  if (parts(z.date).y === parts(today).y) return fmtMonthDay(z.date);
  return `${fmtMonthDay(z.date)}, ${parts(z.date).y}`;
}
