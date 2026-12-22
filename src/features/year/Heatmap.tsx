// "[year] in days": one square per calendar date, in week columns.
import { CalendarDays } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { openDay, useDb, useNow, useSettings } from '../../data/hooks';
import { DAYS_SHORT, MONTHS_SHORT, parts, weekday } from '../../domain/dates';
import { yearHeatmap, type HeatCell } from '../../domain/stats';
import type { CivilDate, Settings } from '../../domain/types';
import { Card, cx } from '../../ui/primitives';
import { YearNav } from './controls';

function fmtDay(date: CivilDate, format: Settings['dateFormat']): string {
  const { m, d } = parts(date);
  const wd = DAYS_SHORT[weekday(date)];
  if (format === 'ymd') return `${wd} ${date}`;
  if (format === 'dmy') return `${wd}, ${d} ${MONTHS_SHORT[m - 1]}`;
  return `${wd}, ${MONTHS_SHORT[m - 1]} ${d}`;
}

function summaryOf(cell: HeatCell): string {
  if (cell.kinds.length) return cell.kinds.join(', ');
  return cell.future ? 'Nothing logged yet' : 'Nothing logged';
}

interface Tip {
  date: CivilDate;
  /** centre x and top y of the cell, relative to the grid wrapper */
  x: number;
  y: number;
  bottom: number;
}

interface Props {
  year: number;
  fallbackYear: number;
  onYear: (year: number | null) => void;
  index?: number;
}

export function HeatmapCard({ year, fallbackYear, onYear, index }: Props) {
  const db = useDb();
  const now = useNow();
  const settings = useSettings();
  const heat = useMemo(() => yearHeatmap(db, year, now.date, settings.weekStart), [db, year, now.date, settings.weekStart]);
  const byDate = useMemo(() => new Map(heat.cells.map((c, i) => [c.date, i])), [heat]);

  const wrap = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const tipEl = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<CivilDate | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [tipPos, setTipPos] = useState<{ left: number; top: number } | null>(null);

  // roving tab stop: the last focused day, else today, else the first day of the year
  const todayCell = heat.cells.find((c) => c.today);
  const tabDate = active !== null && byDate.has(active) ? active : (todayCell?.date ?? heat.cells[0]?.date);

  const show = (cell: HeatCell, el: HTMLElement) => {
    const w = wrap.current;
    if (!w) return;
    const a = el.getBoundingClientRect();
    const b = w.getBoundingClientRect();
    setTip({ date: cell.date, x: a.left - b.left + a.width / 2, y: a.top - b.top, bottom: a.bottom - b.top });
  };
  const hide = (date: CivilDate) => setTip((t) => (t && t.date === date ? null : t));

  useLayoutEffect(() => {
    const el = tipEl.current;
    const w = wrap.current;
    if (!tip || !el || !w) {
      setTipPos(null);
      return;
    }
    const tw = el.offsetWidth;
    const th = el.offsetHeight;
    const left = Math.max(0, Math.min(w.clientWidth - tw, tip.x - tw / 2));
    // above the square; below it when there is no room above within the viewport
    const above = tip.y - th - 7;
    const roomAbove = w.getBoundingClientRect().top + above > 4;
    setTipPos({ left, top: roomAbove ? above : tip.bottom + 7 });
  }, [tip]);

  // narrow screens scroll the grid sideways: start with today (or the year's end) in view
  const anchorDate = todayCell?.date ?? null;
  useEffect(() => {
    const sc = scroller.current;
    if (!sc || sc.scrollWidth <= sc.clientWidth + 1) return;
    const el = anchorDate ? sc.querySelector<HTMLElement>(`[data-date="${anchorDate}"]`) : null;
    sc.scrollLeft = el ? Math.max(0, el.offsetLeft - sc.clientWidth / 2) : 0;
  }, [year, anchorDate]);

  const focusIndex = (i: number) => {
    const cell = heat.cells[i];
    if (!cell) return;
    wrap.current?.querySelector<HTMLElement>(`[data-date="${cell.date}"]`)?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, cell: HeatCell) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const i = byDate.get(cell.date) ?? 0;
    const n = heat.cells.length;
    let j = i;
    switch (e.key) {
      case 'ArrowLeft':
        j = i - 7;
        break;
      case 'ArrowRight':
        j = i + 7;
        break;
      case 'ArrowUp':
        j = cell.row > 0 ? i - 1 : i;
        break;
      case 'ArrowDown':
        j = cell.row < 6 ? i + 1 : i;
        break;
      case 'Home':
        j = i % 7;
        break;
      case 'End':
        j = i + 7 * Math.floor((n - 1 - i) / 7);
        break;
      default:
        return;
    }
    e.preventDefault();
    if (j >= 0 && j < n && j !== i) focusIndex(j);
  };

  const open = (cell: HeatCell) => openDay(cell.today ? null : cell.date);
  const tipCell = tip ? heat.cells[byDate.get(tip.date) ?? -1] : undefined;

  return (
    <Card
      icon={<CalendarDays />}
      title={`${year} in days`}
      meta={
        <>
          <span data-testid="heat-count">{heat.logged} logged</span>
          <YearNav year={year} fallback={fallbackYear} onChange={onYear} what="history year" testId="history-year" />
        </>
      }
      className="year-heat"
      index={index}
    >
      <div className="heat-wrap" ref={wrap}>
        <div className="heat-scroll" ref={scroller} onScroll={() => setTip(null)}>
        <div className="heat-grid" role="group" aria-label={`${year}, one square per day. ${heat.logged} days logged. Arrow keys move between days, Enter opens a day.`} style={{ gridTemplateColumns: `repeat(${heat.columns}, minmax(0, 1fr))` }}>
          {heat.cells.map((cell) => (
            <button
              key={cell.date}
              type="button"
              className={cx('heat-cell', cell.future && 'future', cell.today && 'today')}
              style={{ gridColumn: cell.col + 1, gridRow: cell.row + 1 }}
              tabIndex={cell.date === tabDate ? 0 : -1}
              aria-label={`${fmtDay(cell.date, settings.dateFormat)}${cell.today ? ', today' : ''}: ${summaryOf(cell)}`}
              aria-current={cell.today ? 'date' : undefined}
              data-testid="heat-cell"
              data-date={cell.date}
              data-level={cell.level}
              onMouseEnter={(e) => show(cell, e.currentTarget)}
              onMouseLeave={() => hide(cell.date)}
              onFocus={(e) => {
                setActive(cell.date);
                show(cell, e.currentTarget);
              }}
              onBlur={() => hide(cell.date)}
              onKeyDown={(e) => onKey(e, cell)}
              onClick={() => open(cell)}
            />
          ))}
        </div>
        </div>
        {tip && tipCell && (
          <div ref={tipEl} className="heat-tip" role="tooltip" data-testid="heat-tooltip" style={tipPos ? { left: tipPos.left, top: tipPos.top } : { left: 0, top: 0, visibility: 'hidden' }}>
            <b>{fmtDay(tipCell.date, settings.dateFormat)}</b>
            <span aria-hidden="true"> · </span>
            <span className={tipCell.kinds.length ? undefined : 'none'}>{summaryOf(tipCell)}</span>
          </div>
        )}
      </div>
    </Card>
  );
}
