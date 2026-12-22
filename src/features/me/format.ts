// Small formatting + safety helpers shared by Me, Setup and the theme editor.
import { toastError } from '../../data/toast';
import { fmtTime, MONTHS_SHORT, parts, zoned } from '../../domain/dates';
import type { CivilDate, Settings } from '../../domain/types';

type DateFormat = Settings['dateFormat'];

/** "Dec 15, 2026" / "15 Dec 2026" / "2026-12-15" */
export function fmtDate(date: CivilDate, format: DateFormat): string {
  const { y, m, d } = parts(date);
  if (format === 'ymd') return date;
  if (format === 'dmy') return `${d} ${MONTHS_SHORT[m - 1]} ${y}`;
  return `${MONTHS_SHORT[m - 1]} ${d}, ${y}`;
}

/** An ISO timestamp shown in the user's zone and formats. */
export function fmtInstant(iso: string | null | undefined, s: Pick<Settings, 'timeZone' | 'dateFormat' | 'hour12'>): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'Unknown time';
  const z = zoned(new Date(t), s.timeZone);
  return `${fmtDate(z.date, s.dateFormat)}, ${fmtTime(z.time, s.hour12)}`;
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Run a mutation; a rejected value becomes an error toast instead of a crash. */
export function safe(fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch (e) {
    toastError(`Not changed: ${errorText(e)}`);
    return false;
  }
}

export function timeZoneList(...ensure: string[]): string[] {
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    zones = [];
  }
  return [...new Set([...zones, 'UTC', ...ensure.filter(Boolean)])].sort((a, b) => a.localeCompare(b));
}
