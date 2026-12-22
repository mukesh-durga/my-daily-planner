// Card 4 — Today's plan: vertical timeline grouped into morning / afternoon / evening.
import { CalendarClock, Clock, ListTodo, Pencil, Star, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addParsedBatch, addPriority, deleteOccurrence, moveOccurrence, moveOverdueToToday, toggleOccurrence, undoOps, unscheduleTask, updateSettings } from '../../data/actions';
import { openEditor, useDb, useNow, useSettings } from '../../data/hooks';
import { toast } from '../../data/toast';
import { addDays, fmtDayShort, fmtDuration, fmtTime, timeToMin } from '../../domain/dates';
import { describeParsed, parseLine, type ParsedItem } from '../../domain/parser';
import { effectiveDuration, occurrencesOn, shortRepeat, type Occurrence } from '../../domain/recurrence';
import { openMenu, type MenuItem } from '../../ui/overlays';
import { Button, Card, Check, Empty, Strike, cx } from '../../ui/primitives';
import type { DayProps } from './TodayView';

type GroupKey = 'Anytime' | 'Morning' | 'Afternoon' | 'Evening';

function groupOf(o: Occurrence): GroupKey {
  if (!o.time) return 'Anytime';
  const m = timeToMin(o.time);
  return m < 12 * 60 ? 'Morning' : m < 17 * 60 ? 'Afternoon' : 'Evening';
}

export function PlanCard({ date, isToday }: DayProps) {
  const db = useDb();
  const now = useNow();
  const settings = useSettings();
  const [text, setText] = useState('');
  const [pending, setPending] = useState<ParsedItem | null>(null);

  const occs = useMemo(() => occurrencesOn(db, date), [db, date]);
  const done = occs.filter((o) => o.done).length;

  // highlight what is happening now, otherwise the next thing
  const nowKey = useMemo(() => {
    if (!isToday) return null;
    const timed = occs.filter((o) => o.time && !o.done);
    const current = timed.find((o) => timeToMin(o.time!) <= now.minutes && now.minutes < timeToMin(o.time!) + effectiveDuration(o));
    return (current ?? timed.find((o) => timeToMin(o.time!) > now.minutes))?.key ?? null;
  }, [occs, isToday, now.minutes]);

  // unfinished single items from earlier days
  const overdue = useMemo(
    () => (isToday ? Object.values(db.tasks).filter((t) => t.date && !t.rrule && t.date < date && !db.completions[`${t.id}@once`]) : []),
    [db.tasks, db.completions, date, isToday],
  );

  const groups: Array<[GroupKey, Occurrence[]]> = (['Anytime', 'Morning', 'Afternoon', 'Evening'] as GroupKey[])
    .map((g) => [g, occs.filter((o) => groupOf(o) === g)] as [GroupKey, Occurrence[]])
    .filter(([, list]) => list.length);
  const timedKeys = occs.map((o) => o.key);

  const commit = (item: ParsedItem) => {
    const res = addParsedBatch([item]);
    if (!res) return;
    setText('');
    setPending(null);
    toast(`Added · ${describeParsed(item, now.date, settings.hour12)}`, { actionLabel: 'Undo', action: () => undoOps(res.inverse) });
  };

  const submit = () => {
    if (!text.trim()) return;
    const item = parseLine(text, { today: now.date, nowMinutes: now.minutes, mode: 'today', baseDate: date, weekStart: settings.weekStart });
    if (item.issues.length) setPending(item);
    else commit(item);
  };

  const menu = (o: Occurrence): MenuItem[] => [
    { label: o.done ? 'Mark not done' : 'Mark done', icon: <Clock />, onSelect: () => toggleOccurrence(o) },
    { label: 'Edit…', icon: <Pencil />, onSelect: () => openEditor({ kind: 'occurrence', occ: o }) },
    { label: 'Move to tomorrow', icon: <CalendarClock />, onSelect: () => { moveOccurrence(o, addDays(o.date, 1), o.time); toast(`Moved to ${fmtDayShort(addDays(o.date, 1))}`); } },
    ...(!o.recurring ? [{ label: 'Move to The List', icon: <ListTodo />, onSelect: () => unscheduleTask(o.taskId) }] : []),
    { label: 'Pin to Top 3', icon: <Star />, onSelect: () => { if (!addPriority(date, { taskId: o.taskId, occ: o.occ, title: o.title })) toast('Top 3 is full or already has it'); } },
    { sep: true },
    o.recurring
      ? { label: 'Delete…', icon: <Trash2 />, danger: true, onSelect: () => openEditor({ kind: 'occurrence', occ: o }) }
      : { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => deleteOccurrence(o, 'all') },
  ];

  return (
    <Card className="c-plan" index={3} icon={<Clock />} title={isToday ? "Today's plan" : `Plan · ${fmtDayShort(date)}`} meta={<span data-testid="plan-count">{done} of {occs.length}</span>}>
      {overdue.length > 0 && settings.overdueDismissed !== date && (
        <div className="overdue" data-testid="overdue">
          <span>{overdue.length} unfinished from earlier</span>
          <button type="button" onClick={() => moveOverdueToToday(overdue.map((t) => t.id), date)}>Move to today</button>
          <button type="button" className="q" onClick={() => updateSettings({ overdueDismissed: date })}>Leave</button>
        </div>
      )}
      <div className="plan-scroll scroll-y" data-testid="plan">
        {occs.length === 0 && (
          <Empty icon={<Clock />} title="A clear day" hint={<>Type something like <b>lunch with Sam 1pm</b> below.</>} />
        )}
        {groups.map(([name, list]) => (
          <div key={name}>
            <div className="plan-group">{name}</div>
            {list.map((o) => {
              const idx = timedKeys.indexOf(o.key);
              const sub = [o.time && o.durationMin ? fmtDuration(o.durationMin) : null, o.task.rrule ? shortRepeat(o.task.rrule) : null].filter(Boolean).join(' · ');
              return (
                <div
                  key={o.key}
                  className={cx('plan-row', o.done && 'done', o.key === nowKey && 'now', idx === 0 && 'first', idx === timedKeys.length - 1 && 'last')}
                  data-testid="plan-item"
                  data-key={o.key}
                  data-title={o.title}
                  data-done={o.done}
                  data-now={o.key === nowKey}
                  role="button"
                  tabIndex={0}
                  aria-label={`${o.title}${o.time ? ` at ${fmtTime(o.time, settings.hour12)}` : ''}${o.done ? ', done' : ''}. Edit`}
                  onClick={() => openEditor({ kind: 'occurrence', occ: o })}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter') openEditor({ kind: 'occurrence', occ: o });
                    if (e.key === ' ') { e.preventDefault(); toggleOccurrence(o); }
                    if (e.key === 'Delete' || e.key === 'Backspace') { if (o.recurring) openEditor({ kind: 'occurrence', occ: o }); else deleteOccurrence(o, 'all'); }
                  }}
                  onContextMenu={(e) => openMenu(e, menu(o), true)}
                >
                  <span className="t">{o.time ? fmtTime(o.time, settings.hour12) : ''}</span>
                  <span className="dotcol"><i className="plan-dot" /></span>
                  <span className="plan-main">
                    <Strike done={o.done} className="plan-title">{o.title}</Strike>
                    {sub && <span className="plan-sub">{sub}</span>}
                  </span>
                  <Check checked={o.done} label={`${o.done ? 'Reopen' : 'Complete'}: ${o.title}`} onChange={() => toggleOccurrence(o)} />
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {pending && (
        <div className="issue" role="alert" data-testid="plan-issue" style={{ marginTop: '.6rem' }}>
          <span>{pending.issues[0].message}</span>
          {pending.issues[0].choices?.map((c) => (
            <Button key={c.label} sm onClick={() => {
              const next = { ...pending, ...c.patch, issues: pending.issues.slice(1) };
              if (next.issues.length) setPending(next);
              else commit(next);
            }}>{c.label}</Button>
          ))}
          <Button sm variant="ghost" onClick={() => setPending(null)}>Keep editing</Button>
        </div>
      )}
      <form className="plan-add" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <input
          className="input pill"
          data-testid="plan-input"
          aria-label={isToday ? 'Add to today' : `Add to ${fmtDayShort(date)}`}
          placeholder={isToday ? 'Add to today: lunch with Sam 1pm' : `Add to ${fmtDayShort(date)}: lunch with Sam 1pm`}
          value={text}
          maxLength={300}
          onChange={(e) => { setText(e.target.value); setPending(null); }}
        />
      </form>
    </Card>
  );
}
