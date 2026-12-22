// Week calendar: natural-language entry, 24h time grid, drag to move / resize.
// Everything is positioned from wall-clock strings (no Date maths), so DST days
// are simply 24 uniform hours. Records come straight from the store.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, KeyboardEvent as RKeyboardEvent, MouseEvent as RMouseEvent, PointerEvent as RPointerEvent } from 'react';
import { Check as CheckIcon, ChevronLeft, ChevronRight, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import * as actions from '../../data/actions';
import { openEditor, setView, useDb, useNow, useSettings, useView } from '../../data/hooks';
import { toast } from '../../data/toast';
import { DAYS_LONG, DAYS_SHORT, addDays, fmtClock, fmtDayShort, fmtHourLabel, fmtMonthDay, fmtTime, fmtWeekRange, minToTime, parts, timeToMin, weekDates, weekday } from '../../domain/dates';
import { describeParsed, parseLine, type ParseChoice, type ParsedItem } from '../../domain/parser';
import { effectiveDuration, occurrencesInRange, type Occurrence } from '../../domain/recurrence';
import type { CivilDate } from '../../domain/types';
import { chooseDialog, openMenu, type MenuItem } from '../../ui/overlays';
import { Button, IconButton, cx } from '../../ui/primitives';
import { DAY_MIN, SNAP_MIN, clamp, layoutWeek, snap, type Seg } from './layout';

const EXAMPLES = ['pilates every mon wed 8am', 'team call thu 11am for 45 min', 'date night sat 7:30pm', "mom's birthday jan 20"];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const START_HOUR = 7;
const DRAG_THRESHOLD = 4;

interface DragState {
  key: string;
  title: string;
  mode: 'move' | 'resize';
  date: CivilDate;
  start: number;
  dur: number;
}

type EvPointer = (e: RPointerEvent<HTMLButtonElement>, o: Occurrence) => void;
type EvKey = (e: RKeyboardEvent<HTMLButtonElement>, o: Occurrence) => void;
type EvMouse = (e: RMouseEvent<HTMLButtonElement>, o: Occurrence) => void;

const top = (min: number): string => `calc(var(--hh) * ${(min / 60).toFixed(4)})`;

function rangeLabel(start: number, dur: number, hour12: boolean): string {
  return `${fmtTime(minToTime(start), hour12)} – ${fmtTime(minToTime(start + dur), hour12)}`;
}

function eventLabel(o: Occurrence, hour12: boolean): string {
  const when = o.time ? rangeLabel(timeToMin(o.time), effectiveDuration(o), hour12) : 'all day';
  return `${o.title}, ${fmtDayShort(o.date)}, ${when}${o.recurring ? ', repeats' : ''}${o.done ? ', done' : ''}`;
}

// ───────────── one day column ─────────────

interface DayColumnProps {
  date: CivilDate;
  isToday: boolean;
  segs: Seg[];
  nowMin: number;
  hour12: boolean;
  dragKey: string | null;
  ghost: DragState | null;
  onEmpty: (e: RMouseEvent<HTMLDivElement>, date: CivilDate) => void;
  onPointerDown: EvPointer;
  onOpen: EvMouse;
  onKey: EvKey;
  onMenu: EvMouse;
}

const DayColumn = memo(function DayColumn({ date, isToday, segs, nowMin, hour12, dragKey, ghost, onEmpty, onPointerDown, onOpen, onKey, onMenu }: DayColumnProps) {
  return (
    <div
      className={cx('wk-col', isToday && 'today')}
      data-testid="day-col"
      data-date={date}
      role="group"
      aria-label={`${DAYS_LONG[weekday(date)]}, ${fmtMonthDay(date)}`}
      onClick={(e) => onEmpty(e, date)}
    >
      {segs.map((s) => {
        const o = s.o;
        const len = s.vend - s.start;
        const style: CSSProperties = {
          top: top(s.start),
          height: `calc(var(--hh) * ${(len / 60).toFixed(4)} - 2px)`,
          left: `calc(${((s.col / s.cols) * 100).toFixed(3)}% + 1px)`,
          width: `calc(${((s.span / s.cols) * 100).toFixed(3)}% - 2px)`,
        };
        const size = len < 30 ? 'xs' : len < 45 ? 'sm' : 'md';
        const dur = effectiveDuration(o);
        return (
          <button
            key={s.cont ? `${o.key}+` : o.key}
            type="button"
            className={cx('wk-ev', o.recurring ? 'series' : 'single', o.done && 'done', s.cont && 'cont', s.more && 'more', dragKey === o.key && 'dragging')}
            style={style}
            data-testid={s.cont ? 'event-cont' : 'event'}
            data-key={o.key}
            data-date={o.date}
            data-time={o.time ?? ''}
            data-duration={dur}
            data-done={o.done ? 'true' : 'false'}
            data-size={size}
            aria-label={eventLabel(o, hour12)}
            title={`${o.title} · ${rangeLabel(timeToMin(o.time!), dur, hour12)}`}
            onPointerDown={s.cont ? undefined : (e) => onPointerDown(e, o)}
            onClick={(e) => onOpen(e, o)}
            onKeyDown={(e) => onKey(e, o)}
            onContextMenu={(e) => onMenu(e, o)}
          >
            <span className="wk-ev-title">{o.title}</span>
            {size === 'md' && <span className="wk-ev-time">{s.cont ? `from ${fmtTime(o.time!, hour12)}` : fmtTime(o.time!, hour12)}</span>}
            {!s.cont && !s.more && <span className="wk-ev-resize" data-testid="event-resize" aria-hidden="true" />}
          </button>
        );
      })}
      {ghost && (
        <div
          className={cx('wk-ghost', ghost.mode)}
          style={{ top: top(ghost.start), height: `calc(var(--hh) * ${(Math.min(ghost.dur, DAY_MIN - ghost.start) / 60).toFixed(4)} - 2px)` }}
          aria-hidden="true"
        >
          <b>{ghost.title}</b>
          <span>{rangeLabel(ghost.start, ghost.dur, hour12)}</span>
        </div>
      )}
      {isToday && nowMin >= 0 && <div className="wk-now" data-testid="now-line" style={{ top: top(nowMin) }} aria-hidden="true" />}
    </div>
  );
});

// ───────────── the view ─────────────

interface Pending {
  item: ParsedItem;
}

export function WeekView() {
  const db = useDb();
  const now = useNow();
  const settings = useSettings();
  const view = useView();
  const hour12 = settings.hour12;

  const anchor = view.week ?? now.date;
  const days = useMemo(() => weekDates(anchor, settings.weekStart), [anchor, settings.weekStart]);
  const first = days[0];
  const last = days[days.length - 1];
  const isThisWeek = days.includes(now.date);

  const occs = useMemo(() => occurrencesInRange(db, addDays(first, -1), last), [db, first, last]);
  const layout = useMemo(() => layoutWeek(occs, days), [occs, days]);

  const gridRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const refocusKey = useRef<string | null>(null);
  const [live, setLive] = useState('');

  // ── initial scroll (≈ 7am) on mount and whenever the visible week changes
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const body = bodyRef.current;
    if (!grid || !body) return;
    grid.scrollTop = (body.offsetHeight / 24) * START_HOUR;
  }, [first]);

  // ── keep keyboard focus on a block after it was moved with the keyboard
  useEffect(() => {
    const key = refocusKey.current;
    if (!key) return;
    refocusKey.current = null;
    const el = [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-testid="event"], [data-testid="allday-item"]') ?? [])].find((n) => n.dataset.key === key);
    if (el && document.activeElement !== el) el.focus();
  }, [occs, first]);

  // ───────────── natural-language entry ─────────────
  const [text, setText] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);

  const create = (item: ParsedItem) => {
    const res = actions.addParsedBatch([{ ...item, issues: [] }]);
    if (!res) return;
    setText('');
    setPending(null);
    const where = describeParsed(item, now.date, hour12);
    toast(item.date ? `Added · ${where}` : 'Added to The List · no day or time found', {
      tone: 'success',
      actionLabel: 'Undo',
      action: () => actions.undoOps(res.inverse),
    });
    if (item.date && !days.includes(item.date)) setView({ week: item.date });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setPending(null);
      return;
    }
    const item = parseLine(text, { today: now.date, nowMinutes: now.minutes, mode: 'week', weekStartDate: first, weekStart: settings.weekStart });
    if (item.issues.length) setPending({ item });
    else create(item);
  };

  const applyChoice = (issueIndex: number, choice: ParseChoice) => {
    if (!pending) return;
    const item: ParsedItem = { ...pending.item, ...choice.patch, issues: pending.item.issues.filter((_, i) => i !== issueIndex) };
    if (item.issues.length) setPending({ item });
    else create(item);
  };

  const keepEditing = () => {
    setPending(null);
    inputRef.current?.focus();
  };

  const fillExample = (eg: string) => {
    setText(eg);
    setPending(null);
    const el = inputRef.current;
    if (el) {
      el.focus();
      requestAnimationFrame(() => el.setSelectionRange(eg.length, eg.length));
    }
  };

  // ───────────── event actions ─────────────
  const ctx = useRef({ days, hour12 });
  ctx.current = { days, hour12 };

  const remove = useCallback((o: Occurrence) => {
    if (!o.recurring) {
      actions.deleteOccurrence(o, 'one');
      return;
    }
    void chooseDialog({
      title: 'Delete repeating item',
      message: `“${o.title}” repeats. What should be removed?`,
      choices: [
        { label: 'Only this one', value: 'one' },
        { label: 'This and following', value: 'following' },
        { label: 'Whole series', value: 'all', variant: 'danger' },
      ],
    }).then((scope) => {
      if (scope) actions.deleteOccurrence(o, scope as actions.Scope);
    });
  }, []);

  const menuFor = useCallback((o: Occurrence): MenuItem[] => [
    { label: o.done ? 'Mark not done' : 'Mark done', icon: o.done ? <RotateCcw /> : <CheckIcon />, onSelect: () => actions.toggleOccurrence(o) },
    { label: 'Edit', icon: <Pencil />, onSelect: () => openEditor({ kind: 'occurrence', occ: { taskId: o.taskId, occ: o.occ } }) },
    { sep: true },
    { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => remove(o) },
  ], [remove]);

  const suppressClick = useRef(false);

  const onOpen = useCallback<EvMouse>((e, o) => {
    e.stopPropagation();
    if (suppressClick.current) return;
    openEditor({ kind: 'occurrence', occ: { taskId: o.taskId, occ: o.occ } });
  }, []);

  const onMenu = useCallback<EvMouse>((e, o) => openMenu(e, menuFor(o), true), [menuFor]);

  const onKey = useCallback<EvKey>((e, o) => {
    const k = e.key;
    if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight')) {
      e.preventDefault();
      e.stopPropagation();
      const { days: visible, hour12: h12 } = ctx.current;
      const ref = { taskId: o.taskId, occ: o.occ };
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        const date = addDays(o.date, k === 'ArrowLeft' ? -1 : 1);
        refocusKey.current = o.key;
        actions.moveOccurrence(ref, date, o.time);
        if (!visible.includes(date)) setView({ week: date });
        setLive(`${o.title} moved to ${fmtDayShort(date)}`);
        return;
      }
      if (!o.time) return;
      const start = timeToMin(o.time);
      const dur = effectiveDuration(o);
      const step = k === 'ArrowUp' ? -SNAP_MIN : SNAP_MIN;
      if (e.shiftKey) {
        const next = clamp(dur + step, SNAP_MIN, DAY_MIN);
        if (next === dur) return;
        refocusKey.current = o.key;
        actions.resizeOccurrence(ref, next);
        setLive(`${o.title} now ${rangeLabel(start, next, h12)}`);
      } else {
        const next = clamp(start + step, 0, DAY_MIN - SNAP_MIN);
        if (next === start) return;
        refocusKey.current = o.key;
        actions.moveOccurrence(ref, o.date, minToTime(next));
        setLive(`${o.title} moved to ${fmtTime(minToTime(next), h12)}`);
      }
      return;
    }
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    if (k === 'x' || k === 'X') {
      openMenu(e, menuFor(o), true);
      // MenuHost focuses its first item while the menu is still hidden on first open; make sure it lands.
      requestAnimationFrame(() => {
        const menu = document.querySelector<HTMLElement>('.menu');
        if (menu && !menu.contains(document.activeElement)) menu.querySelector<HTMLElement>('button:not([disabled])')?.focus();
      });
    }
    else if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      remove(o);
    }
  }, [menuFor, remove]);

  // ───────────── pointer drag (move / resize) ─────────────
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragLatest = useRef<DragState | null>(null);
  const endDrag = useRef<((commit: boolean) => void) | null>(null);
  useEffect(() => () => endDrag.current?.(false), []);

  /** Which day column and minute of day is under a viewport point? */
  const locate = useCallback((x: number, y: number): { date: CivilDate; minute: number } | null => {
    const cols = gridRef.current?.querySelectorAll<HTMLElement>('[data-testid="day-col"]');
    if (!cols || !cols.length) return null;
    let hit = cols[cols.length - 1];
    for (const c of cols) {
      if (x < c.getBoundingClientRect().right) {
        hit = c;
        break;
      }
    }
    const r = hit.getBoundingClientRect();
    if (!r.height) return null;
    return { date: hit.dataset.date as CivilDate, minute: ((y - r.top) / r.height) * DAY_MIN };
  }, []);

  const onPointerDown = useCallback<EvPointer>((e, o) => {
    if (e.button !== 0 || e.pointerType === 'touch' || !o.time || endDrag.current) return;
    const el = e.currentTarget;
    const origin = locate(e.clientX, e.clientY);
    if (!origin) return;
    const mode: DragState['mode'] = (e.target as HTMLElement).closest('.wk-ev-resize') ? 'resize' : 'move';
    const start0 = timeToMin(o.time);
    const dur0 = effectiveDuration(o);
    const grab = origin.minute - start0;
    const pointerId = e.pointerId;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let x = x0;
    let y = y0;
    let active = false;
    let raf = 0;

    const update = () => {
      const p = locate(x, y);
      if (!p) return;
      const prev = dragLatest.current;
      let next: DragState;
      if (mode === 'move') {
        next = { key: o.key, title: o.title, mode, date: p.date, start: clamp(snap(p.minute - grab), 0, DAY_MIN - SNAP_MIN), dur: dur0 };
      } else {
        next = { key: o.key, title: o.title, mode, date: o.date, start: start0, dur: clamp(snap(p.minute - start0), SNAP_MIN, Math.max(SNAP_MIN, DAY_MIN - start0)) };
      }
      if (prev && prev.date === next.date && prev.start === next.start && prev.dur === next.dur) return;
      dragLatest.current = next;
      setDrag(next);
    };

    // scroll the grid while the pointer rests near its top / bottom edge
    const autoScroll = () => {
      const grid = gridRef.current;
      if (grid) {
        const r = grid.getBoundingClientRect();
        const edge = 34;
        const topEdge = r.top + (headRef.current?.offsetHeight ?? 0);
        let dy = 0;
        if (y < topEdge + edge) dy = -Math.ceil((topEdge + edge - y) / 5);
        else if (y > r.bottom - edge) dy = Math.ceil((y - (r.bottom - edge)) / 5);
        if (dy) {
          const before = grid.scrollTop;
          grid.scrollTop = before + clamp(dy, -18, 18);
          if (grid.scrollTop !== before) update();
        }
      }
      raf = requestAnimationFrame(autoScroll);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      x = ev.clientX;
      y = ev.clientY;
      if (!active) {
        if (Math.hypot(x - x0, y - y0) < DRAG_THRESHOLD) return;
        active = true;
        document.body.classList.add(mode === 'move' ? 'wk-dragging-move' : 'wk-dragging-resize');
        raf = requestAnimationFrame(autoScroll);
      }
      update();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && active) {
        ev.preventDefault();
        ev.stopPropagation();
        finish(false);
      }
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish(ev.type === 'pointerup');
    };

    const finish = (commit: boolean) => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      window.removeEventListener('keydown', onKeyDown, true);
      cancelAnimationFrame(raf);
      document.body.classList.remove('wk-dragging-move', 'wk-dragging-resize');
      try {
        el.releasePointerCapture(pointerId);
      } catch {
        /* already released */
      }
      endDrag.current = null;
      const d = dragLatest.current;
      dragLatest.current = null;
      if (!active) return;
      // the click that follows a real drag must not open the editor
      suppressClick.current = true;
      setTimeout(() => {
        suppressClick.current = false;
      }, 80);
      setDrag(null);
      if (!commit || !d) return;
      const ref = { taskId: o.taskId, occ: o.occ };
      if (mode === 'move') {
        if (d.date !== o.date || d.start !== start0) {
          actions.moveOccurrence(ref, d.date, minToTime(d.start));
          setLive(`${o.title} moved to ${fmtDayShort(d.date)} ${fmtTime(minToTime(d.start), ctx.current.hour12)}`);
        }
      } else if (d.dur !== dur0) {
        actions.resizeOccurrence(ref, d.dur);
        setLive(`${o.title} now ${rangeLabel(start0, d.dur, ctx.current.hour12)}`);
      }
    };

    try {
      el.setPointerCapture(pointerId);
    } catch {
      /* synthetic pointer — events still bubble to the element */
    }
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    window.addEventListener('keydown', onKeyDown, true);
    endDrag.current = finish;
  }, [locate]);

  const onEmpty = useCallback((e: RMouseEvent<HTMLDivElement>, date: CivilDate) => {
    if (e.target !== e.currentTarget || suppressClick.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.height) return;
    const minute = clamp(Math.floor((((e.clientY - r.top) / r.height) * DAY_MIN) / 30) * 30, 0, DAY_MIN - 30);
    openEditor({ kind: 'new', date, time: minToTime(minute), durationMin: 60 });
  }, []);

  // ───────────── render ─────────────
  const nowLabelHidden = (h: number) => isThisWeek && Math.abs(now.minutes - h * 60) < 20;
  const issues = pending?.item.issues ?? [];
  const canList = !!pending && issues.some((i) => i.code === 'invalid-time' || i.code === 'invalid-date');

  return (
    <section className="card warm wk" aria-label="Week calendar">
      <div className="wk-top">
        <div className="wk-title">
          <h1 className="display wk-range" data-testid="week-range">{fmtWeekRange(days)}</h1>
          <div className="wk-nav">
            <IconButton label="Previous week" data-testid="week-prev" onClick={() => setView({ week: addDays(anchor, -7) })}><ChevronLeft /></IconButton>
            <button type="button" className={cx('chip wk-this', isThisWeek && 'current')} data-testid="week-this" aria-pressed={isThisWeek} onClick={() => setView({ week: null })}>This week</button>
            <IconButton label="Next week" data-testid="week-next" onClick={() => setView({ week: addDays(anchor, 7) })}><ChevronRight /></IconButton>
          </div>
        </div>
        <div className="wk-entry">
          <form onSubmit={submit}>
            <input
              ref={inputRef}
              className="input pill"
              data-testid="week-input"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (pending) setPending(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && pending) {
                  e.stopPropagation();
                  setPending(null);
                }
              }}
              placeholder="Type it like you would say it: dentist tue 4pm"
              aria-label="Add to your week in plain language"
              aria-describedby={pending ? 'wk-issue' : undefined}
              aria-invalid={pending ? true : undefined}
              maxLength={300}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
            />
          </form>
          {pending && (
            <div className="wk-issue" id="wk-issue" data-testid="week-issue" role="alert">
              {issues.map((issue, i) => (
                <div className="wk-issue-row" key={`${issue.code}-${i}`}>
                  <p>{issue.message}</p>
                  {issue.choices && issue.choices.length > 0 && (
                    <div className="wk-issue-actions">
                      {issue.choices.map((c) => (
                        <Button key={c.label} sm variant={issue.choices![0] === c ? 'primary' : 'default'} onClick={() => applyChoice(i, c)}>{c.label}</Button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              <div className="wk-issue-actions end">
                {canList && (
                  <Button sm onClick={() => create({ ...pending.item, date: null, time: null, durationMin: null, rrule: null, issues: [] })}>Add to The List</Button>
                )}
                <Button sm variant="ghost" onClick={keepEditing}>Keep editing</Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="wk-egs" aria-label="Examples">
        {EXAMPLES.map((eg) => (
          <button key={eg} type="button" className="wk-eg" onClick={() => fillExample(eg)} aria-label={`Use example: ${eg}`}>{eg}</button>
        ))}
      </div>

      <div className="wk-frame scroll-y" data-testid="week-grid" ref={gridRef}>
        <div className="wk-inner">
          <div className="wk-head" ref={headRef}>
            <div className="wk-days">
              <div className="wk-corner" />
              {days.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={cx('wk-day', d === now.date && 'today')}
                  aria-label={`Add an item on ${DAYS_LONG[weekday(d)]}, ${fmtMonthDay(d)}`}
                  aria-current={d === now.date ? 'date' : undefined}
                  onClick={() => openEditor({ kind: 'new', date: d, time: null })}
                >
                  <span className="wk-dow">{DAYS_SHORT[weekday(d)]}</span>
                  <span className="wk-num">{parts(d).d}</span>
                </button>
              ))}
            </div>
            {layout.hasAllDay && (
              <div className="wk-allday">
                <div className="wk-corner"><span>all day</span></div>
                {days.map((d) => (
                  <div key={d} className={cx('wk-allday-cell', d === now.date && 'today')}>
                    {layout.allDay[d].map((o) => (
                      <button
                        key={o.key}
                        type="button"
                        className={cx('wk-chip', o.recurring ? 'series' : 'single', o.done && 'done')}
                        data-testid="allday-item"
                        data-key={o.key}
                        data-date={o.date}
                        data-done={o.done ? 'true' : 'false'}
                        aria-label={eventLabel(o, hour12)}
                        title={o.title}
                        onClick={(e) => onOpen(e, o)}
                        onKeyDown={(e) => onKey(e, o)}
                        onContextMenu={(e) => onMenu(e, o)}
                      >
                        <span>{o.title}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="wk-body" ref={bodyRef} key={first}>
            <div className="wk-lines" aria-hidden="true">
              {HOURS.map((h) => <i key={h} style={{ top: top(h * 60) }} />)}
            </div>
            <div className="wk-gutter" aria-hidden="true">
              {HOURS.map((h) => (
                <span key={h} className={cx('wk-hour', nowLabelHidden(h) && 'hide')} style={{ top: top(h * 60) }}>{fmtHourLabel(h, hour12)}</span>
              ))}
              {isThisWeek && <span className="wk-hour now" style={{ top: top(now.minutes) }}>{fmtClock(now.time, hour12)}</span>}
            </div>
            {days.map((d) => (
              <DayColumn
                key={d}
                date={d}
                isToday={d === now.date}
                segs={layout.timed[d]}
                nowMin={d === now.date ? now.minutes : -1}
                hour12={hour12}
                dragKey={drag ? drag.key : null}
                ghost={drag && drag.date === d ? drag : null}
                onEmpty={onEmpty}
                onPointerDown={onPointerDown}
                onOpen={onOpen}
                onKey={onKey}
                onMenu={onMenu}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="sr-only" aria-live="polite">{live}</div>
    </section>
  );
}
