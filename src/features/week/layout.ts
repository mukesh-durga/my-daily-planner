// Pure layout for the week grid: splits occurrences into per-day segments
// (handling blocks that cross midnight) and packs overlapping segments side by side.
import { addDays, timeToMin } from '../../domain/dates';
import { effectiveDuration, type Occurrence } from '../../domain/recurrence';
import type { CivilDate } from '../../domain/types';

export const DAY_MIN = 1440;
export const SNAP_MIN = 15;
/** Shortest block we draw, in minutes (a 15-minute item stays legible). */
export const MIN_VISUAL = 20;

export interface Seg {
  o: Occurrence;
  /** start / end of this segment in minutes of its day column */
  start: number;
  end: number;
  /** visual end (never shorter than MIN_VISUAL) */
  vend: number;
  /** remainder of a block that started the day before */
  cont: boolean;
  /** block continues past midnight into the next day */
  more: boolean;
  col: number;
  cols: number;
  span: number;
}

export interface WeekLayout {
  timed: Record<CivilDate, Seg[]>;
  allDay: Record<CivilDate, Occurrence[]>;
  hasAllDay: boolean;
}

function pack(segs: Seg[]): Seg[] {
  segs.sort((a, b) => a.start - b.start || b.vend - a.vend || (a.o.key < b.o.key ? -1 : 1));
  let cluster: Seg[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const colEnds: number[] = [];
    for (const s of cluster) {
      let c = colEnds.findIndex((end) => end <= s.start);
      if (c < 0) c = colEnds.length;
      colEnds[c] = s.vend;
      s.col = c;
    }
    const n = colEnds.length;
    for (const s of cluster) {
      s.cols = n;
      let span = 1;
      for (let c = s.col + 1; c < n; c++) {
        if (cluster.some((t) => t.col === c && t.start < s.vend && s.start < t.vend)) break;
        span++;
      }
      s.span = span;
    }
    cluster = [];
    clusterEnd = -1;
  };
  for (const s of segs) {
    if (cluster.length && s.start >= clusterEnd) flush();
    cluster.push(s);
    clusterEnd = Math.max(clusterEnd, s.vend);
  }
  if (cluster.length) flush();
  return segs;
}

const seg = (o: Occurrence, start: number, end: number, cont: boolean, more: boolean): Seg => ({
  o, start, end, vend: Math.min(DAY_MIN, Math.max(end, start + MIN_VISUAL)), cont, more, col: 0, cols: 1, span: 1,
});

/** `occs` must cover the day before the first visible day through the last visible day. */
export function layoutWeek(occs: Occurrence[], days: CivilDate[]): WeekLayout {
  const timed: Record<CivilDate, Seg[]> = {};
  const allDay: Record<CivilDate, Occurrence[]> = {};
  for (const d of days) {
    timed[d] = [];
    allDay[d] = [];
  }
  let hasAllDay = false;
  for (const o of occs) {
    if (!o.time) {
      if (allDay[o.date]) {
        allDay[o.date].push(o);
        hasAllDay = true;
      }
      continue;
    }
    const start = Math.min(timeToMin(o.time), DAY_MIN - 1);
    const end = start + Math.max(1, effectiveDuration(o));
    const more = end > DAY_MIN;
    if (timed[o.date]) timed[o.date].push(seg(o, start, Math.min(end, DAY_MIN), false, more));
    if (more) {
      const next = addDays(o.date, 1);
      if (timed[next]) timed[next].push(seg(o, 0, Math.min(end - DAY_MIN, DAY_MIN), true, false));
    }
  }
  for (const d of days) pack(timed[d]);
  return { timed, allDay, hasAllDay };
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const snap = (min: number, step = SNAP_MIN) => Math.round(min / step) * step;
