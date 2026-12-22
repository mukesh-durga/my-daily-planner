// Card 1 — Today overview: big date, greeting, next up, countdown, month bar, progress ring.
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { updateSettings } from '../../data/actions';
import { setView, useDb, useNow, useSettings } from '../../data/hooks';
import { addDays, DAYS_LONG, daysToNewYear, fmtTime, greetingFor, monthElapsed, MONTHS_LONG, MONTHS_SHORT, parts, weekday } from '../../domain/dates';
import { dayScore, nextUp } from '../../domain/stats';
import { Bar, Ring } from '../../ui/charts';
import { Calendar } from '../../ui/fields';
import { Popover, promptDialog } from '../../ui/overlays';
import type { DayProps } from './TodayView';

const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function DayCard({ date, isToday }: DayProps) {
  const db = useDb();
  const now = useNow();
  const settings = useSettings();
  const { y, m, d } = parts(date);
  const score = useMemo(() => dayScore(db, date), [db, date]);
  const next = useMemo(() => (isToday ? nextUp(db, date, now.minutes) : null), [db, date, isToday, now.minutes]);
  const [ringEl, setRingEl] = useState<HTMLElement | null>(null);
  const [calEl, setCalEl] = useState<HTMLElement | null>(null);

  const toNewYear = daysToNewYear(date);
  const elapsed = monthElapsed(date, isToday ? now.minutes : date < now.date ? 1440 : 0);
  const go = (to: string) => setView({ day: to === now.date ? null : to });

  const rename = async () => {
    const v = await promptDialog({ title: 'What should I call you?', label: 'Name', initial: settings.name, placeholder: 'Your name', confirmLabel: 'Save' });
    if (v !== null) updateSettings({ name: v.trim().slice(0, 60) });
  };

  let greeting: React.ReactNode;
  let sub: string;
  if (isToday) {
    greeting = (
      <>
        {greetingFor(now.minutes)}
        {settings.name ? ', ' : ''}
        <button type="button" onClick={rename} aria-label={settings.name ? `Change name (${settings.name})` : 'Add your name'} data-testid="greeting-name">
          {settings.name || ''}
        </button>
        .{!settings.name && <button type="button" className="linkish" onClick={rename} style={{ marginLeft: '.4rem', fontWeight: 400 }}>Add your name</button>}
      </>
    );
    sub = next ? `Next up: ${next.title} at ${fmtTime(next.time!, settings.hour12)}.` : score.parts[0].total ? 'Nothing else on the clock today.' : 'Nothing scheduled yet. Type a plan below.';
  } else {
    const diff = Math.round((Date.parse(date) - Date.parse(now.date)) / 86_400_000);
    greeting = diff === -1 ? 'Yesterday.' : diff === 1 ? 'Tomorrow.' : diff < 0 ? `${-diff} days ago.` : `In ${diff} days.`;
    sub = diff < 0 ? 'Looking back. Anything you change here is saved to that day.' : 'Looking ahead. Plan it now, thank yourself later.';
  }

  return (
    <section className="card warm c-today" aria-label="Today" style={{ ['--i' as string]: 0 }}>
      <div className="day-top">
        <span className="weekday" data-testid="weekday">{DAYS_LONG[weekday(date)]}</span>
        <span className="day-nav">
          <button type="button" aria-label="Previous day" data-testid="day-prev" onClick={() => go(addDays(date, -1))}><ChevronLeft /></button>
          <button type="button" aria-label="Next day" data-testid="day-next" onClick={() => go(addDays(date, 1))}><ChevronRight /></button>
        </span>
      </div>
      <button type="button" className="bigdate" data-testid="bigdate" aria-label={`${MONTHS_LONG[m - 1]} ${d}, ${y}. Choose another date`} onClick={(e) => setCalEl(calEl ? null : e.currentTarget)}>
        <span>{MONTHS_SHORT[m - 1].toUpperCase()}</span>
        <span className="d">{d}</span>
      </button>
      <Popover anchorEl={calEl} onClose={() => setCalEl(null)}>
        <Calendar value={date} onPick={(to) => { go(to); setCalEl(null); }} />
      </Popover>
      <p className="greeting" data-testid="greeting">{greeting}</p>
      <p className="nextup" data-testid="nextup">{sub}</p>
      {!isToday && (
        <button type="button" className="chip on back-today" data-testid="back-today" onClick={() => setView({ day: null })}>Back to today</button>
      )}
      <div className="day-foot">
        <div className="line">
          <span data-testid="countdown">{toNewYear} {toNewYear === 1 ? 'day' : 'days'} to {y + 1}</span>
          <span>{MONTHS_LONG[m - 1]} {y}</span>
        </div>
        <Bar value={elapsed} label={`${Math.round(elapsed * 100)}% of ${MONTHS_LONG[m - 1]} elapsed`} />
      </div>
      <button type="button" className="day-ring" data-testid="day-ring" aria-label={`${score.percent}% of ${isToday ? 'today' : 'the day'} done. Show breakdown`} aria-haspopup="dialog" onClick={(e) => setRingEl(ringEl ? null : e.currentTarget)}>
        <Ring value={score.percent / 100} size="7.6rem" stroke={8} label={`${score.percent} percent`} startAngle={0}>
          <span className="pct"><span data-testid="day-percent">{score.percent}</span><small>%</small></span>
          <span className="cap">{isToday ? 'today' : 'day'}</span>
        </Ring>
      </button>
      <Popover anchorEl={ringEl} onClose={() => setRingEl(null)}>
        <div className="breakdown" data-testid="breakdown">
          <h3>{score.percent}% — how it adds up</h3>
          {score.parts.map((p) => (
            <div key={p.key} className={`bd-row${p.included ? '' : ' off'}`} data-part={p.key}>
              <span>{p.label}</span>
              <Bar value={p.fraction} label={`${p.label} ${Math.round(p.fraction * 100)}%`} />
              <span className="meta">{p.included ? `${fmtNum(p.value)} / ${fmtNum(p.total)} ${p.unit}` : p.total > 0 ? 'off' : 'nothing due'}</span>
            </div>
          ))}
          <p className="hint">The ring is the average of the parts that apply, each capped at 100%.</p>
        </div>
      </Popover>
    </section>
  );
}
