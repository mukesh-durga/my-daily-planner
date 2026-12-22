// Date picker, time field, weekday picker, number stepper.
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNow, useSettings } from '../data/hooks';
import { addDays, addMonths, DAYS_SHORT, fmtDateLong, fmtTime, minToTime, MONTHS_LONG, parts, startOfWeek, timeToMin, ymd } from '../domain/dates';
import type { CivilDate, WallTime } from '../domain/types';
import { openMenu, Popover, type MenuItem } from './overlays';
import { Button, IconButton, cx } from './primitives';

// ───────────── calendar ─────────────

export function Calendar({ value, onPick, onClear }: { value: CivilDate | null; onPick: (d: CivilDate) => void; onClear?: () => void }) {
  const now = useNow();
  const { weekStart } = useSettings();
  const [month, setMonth] = useState(() => (value ?? now.date).slice(0, 7) + '-01');
  const { y, m } = parts(month);
  const first = startOfWeek(month, weekStart);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  return (
    <div className="cal">
      <div className="cal-head">
        <b>{MONTHS_LONG[m - 1]} {y}</b>
        <IconButton label="Previous month" plain sm tip={false} onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft /></IconButton>
        <IconButton label="Next month" plain sm tip={false} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight /></IconButton>
      </div>
      <div className="cal-grid">
        {Array.from({ length: 7 }, (_, i) => <span key={i}>{DAYS_SHORT[(weekStart + i) % 7].slice(0, 2)}</span>)}
        {days.map((d) => (
          <button key={d} type="button" aria-label={fmtDateLong(d)} aria-pressed={d === value} className={cx(parts(d).m !== m && 'out', d === now.date && 'today', d === value && 'sel')} onClick={() => onPick(d)}>
            {parts(d).d}
          </button>
        ))}
      </div>
      <div className="cal-foot">
        <Button sm onClick={() => onPick(now.date)}>Today</Button>
        <Button sm onClick={() => onPick(addDays(now.date, 1))}>Tomorrow</Button>
        {onClear && <Button sm variant="ghost" onClick={onClear}>No date</Button>}
      </div>
    </div>
  );
}

interface DateFieldProps {
  value: CivilDate | null;
  onChange: (d: CivilDate | null) => void;
  label: string;
  allowClear?: boolean;
  placeholder?: string;
  sm?: boolean;
}

export function DateField({ value, onChange, label, allowClear, placeholder = 'No date', sm }: DateFieldProps) {
  const { dateFormat } = useSettings();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" className={cx('input', sm && 'sm')} style={{ display: 'flex', alignItems: 'center', gap: '.55rem', textAlign: 'left' }} aria-label={`${label}: ${value ? fmtDateLong(value, dateFormat) : placeholder}`} aria-haspopup="dialog" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <CalendarDays size={15} style={{ color: 'var(--muted)', flex: 'none' }} />
        <span style={{ flex: 1, color: value ? undefined : 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value ? fmtDateLong(value, dateFormat) : placeholder}</span>
      </button>
      <Popover anchorEl={anchor} onClose={() => setAnchor(null)}>
        <Calendar
          value={value}
          onPick={(d) => { onChange(d); setAnchor(null); }}
          onClear={allowClear ? () => { onChange(null); setAnchor(null); } : undefined}
        />
      </Popover>
    </>
  );
}

// ───────────── time ─────────────

/** Loose clock text → HH:MM, or null. Accepts 4pm, 4:30 pm, 16:30, 1630, noon. */
export function readClock(text: string): WallTime | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  if (s === 'noon') return '12:00';
  if (s === 'midnight') return '00:00';
  const m = /^(\d{1,2})(?::?(\d{2}))?(am|pm|a|p)?$/.exec(s);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const ap = m[3]?.[0];
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap === 'p' ? 12 : 0);
  } else if (h > 23) return null;
  return minToTime(h * 60 + min);
}

interface TimeFieldProps {
  value: WallTime | null;
  onChange: (t: WallTime | null) => void;
  label: string;
  allowClear?: boolean;
  sm?: boolean;
  placeholder?: string;
}

export function TimeField({ value, onChange, label, allowClear = true, sm, placeholder = 'All day' }: TimeFieldProps) {
  const { hour12 } = useSettings();
  const show = (v: WallTime | null) => (v ? fmtTime(v, hour12) : '');
  const [text, setText] = useState(show(value));
  const [bad, setBad] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setText(show(value));
    setBad(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, hour12]);
  const commit = () => {
    if (!text.trim()) {
      if (allowClear) onChange(null);
      else setText(show(value));
      setBad(false);
      return;
    }
    const t = readClock(text);
    if (!t) {
      setBad(true);
      return;
    }
    setBad(false);
    onChange(t);
    setText(show(t));
  };
  const options = (): MenuItem[] => {
    const base = value ? Math.floor(timeToMin(value) / 30) * 30 : 9 * 60;
    const items: MenuItem[] = [];
    if (allowClear) items.push({ label: placeholder, onSelect: () => onChange(null) }, { sep: true });
    for (let i = -4; i <= 12; i++) {
      const t = minToTime(base + i * 30);
      items.push({ label: fmtTime(t, hour12), onSelect: () => onChange(t) });
    }
    return items;
  };
  return (
    <div ref={wrap} style={{ position: 'relative', display: 'flex' }}>
      <input
        className={cx('input', sm && 'sm')}
        style={{ paddingRight: '2.4rem', borderColor: bad ? 'var(--danger)' : undefined }}
        aria-label={label}
        aria-invalid={bad}
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const cur = value ? timeToMin(value) : 9 * 60;
            onChange(minToTime(cur + (e.key === 'ArrowUp' ? 15 : -15)));
          }
        }}
      />
      <button type="button" aria-label={`${label}: choose from list`} style={{ position: 'absolute', right: '.35rem', top: '50%', transform: 'translateY(-50%)', width: '1.9rem', height: '1.9rem', display: 'grid', placeItems: 'center', color: 'var(--muted)', borderRadius: '50%' }} onClick={(e) => openMenu({ currentTarget: wrap.current ?? e.currentTarget }, options())}>
        <Clock size={15} />
      </button>
    </div>
  );
}

// ───────────── weekdays ─────────────

export function DayPicker({ value, onChange, label = 'Days' }: { value: number[]; onChange: (days: number[]) => void; label?: string }) {
  const { weekStart } = useSettings();
  const order = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
  return (
    <div className="daypick" role="group" aria-label={label}>
      {order.map((d) => {
        const on = value.includes(d);
        return (
          <button key={d} type="button" aria-pressed={on} aria-label={DAYS_SHORT[d]} onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d].sort())}>
            {DAYS_SHORT[d].slice(0, 2)}
          </button>
        );
      })}
    </div>
  );
}

// ───────────── number stepper ─────────────

interface StepperProps {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  unit?: string;
}

export function Stepper({ value, onChange, min = 0, max = 9999, step = 1, label, unit }: StepperProps) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n / step) * step));
  const commit = () => {
    const n = parseFloat(text);
    if (Number.isFinite(n)) onChange(clamp(n));
    else setText(String(value));
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '.4rem' }}>
      <IconButton label={`Decrease ${label}`} sm tip={false} onClick={() => onChange(clamp(value - step))}><Minus /></IconButton>
      <input className="input sm" style={{ width: '4.6rem', textAlign: 'center' }} inputMode="decimal" aria-label={label} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} />
      <IconButton label={`Increase ${label}`} sm tip={false} onClick={() => onChange(clamp(value + step))}><Plus /></IconButton>
      {unit && <span className="meta">{unit}</span>}
    </div>
  );
}

export { ymd };
