// Cards 10–14 — The List, Streaks, One Line a Day, Mood, Energy.
import {
  Angry, Archive, CalendarPlus, Flame, Frown, History, Laugh, List, Meh, MoreHorizontal, PenLine, Pencil, Plus, RotateCcw, Smile, SmilePlus, Star, Trash2, Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addCounter, addPriority, addTask, archiveCounter, deleteTask, reorderList, resetCounter, scheduleTask, setCheckin, setJournal, toggleDone, updateCounter,
} from '../../data/actions';
import { openDay, openEditor, setView, useDb, useNow, useStoreState } from '../../data/hooks';
import { toast } from '../../data/toast';
import { fmtDayShort, fmtMonthDay } from '../../domain/dates';
import { counterDays } from '../../domain/stats';
import type { Counter, Task } from '../../domain/types';
import { Calendar, DateField } from '../../ui/fields';
import { confirmDialog, Modal, openMenu, Popover } from '../../ui/overlays';
import { Button, Card, Check, Empty, IconButton, Strike, cx } from '../../ui/primitives';
import { Sortable } from '../../ui/Sortable';
import type { DayProps } from './TodayView';

// ───────────── 10 · The List ─────────────

export function ListCard({ date }: DayProps) {
  const db = useDb();
  const [text, setText] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [sched, setSched] = useState<{ el: HTMLElement; task: Task } | null>(null);

  const { open, done } = useMemo(() => {
    const all = Object.values(db.tasks).filter((t) => !t.date);
    return {
      open: all.filter((t) => !db.completions[`${t.id}@once`]).sort((a, b) => a.order - b.order),
      done: all.filter((t) => db.completions[`${t.id}@once`]).sort((a, b) => (db.completions[`${b.id}@once`].doneAt < db.completions[`${a.id}@once`].doneAt ? -1 : 1)),
    };
  }, [db.tasks, db.completions]);

  const add = () => {
    const title = text.trim();
    if (!title) return;
    addTask({ title: title[0].toUpperCase() + title.slice(1), date: null, time: null, durationMin: null, rrule: null, source: title });
    setText('');
  };

  const row = (t: Task, isDone: boolean, grip?: React.ReactNode) => (
    <>
      {grip}
      <Check checked={isDone} label={`${isDone ? 'Reopen' : 'Complete'}: ${t.title}`} onChange={() => toggleDone(t.id, 'once')} />
      <span className="row-title" data-testid="list-item" data-title={t.title} data-done={isDone} onDoubleClick={() => openEditor({ kind: 'occurrence', occ: { taskId: t.id, occ: 'once' } })}>
        <Strike done={isDone}>{t.title}</Strike>
      </span>
      <span className="row-actions">
        {!isDone && (
          <>
            <IconButton label="Schedule" plain sm data-testid="list-schedule" onClick={(e) => setSched({ el: e.currentTarget, task: t })}><CalendarPlus /></IconButton>
            <IconButton label="Pin to Top 3" plain sm data-testid="list-pin" onClick={() => toast(addPriority(date, { taskId: t.id, occ: 'once', title: t.title }) ? 'Pinned to Top 3' : 'Top 3 is full or already has it')}><Star /></IconButton>
          </>
        )}
        <IconButton label="More" plain sm tip={false} onClick={(e) => openMenu(e, [
          { label: 'Edit…', icon: <Pencil />, onSelect: () => openEditor({ kind: 'occurrence', occ: { taskId: t.id, occ: 'once' } }) },
          { label: 'Do it today', icon: <CalendarPlus />, onSelect: () => { scheduleTask(t.id, date, null); toast(`Moved to ${fmtDayShort(date)}`); } },
          { sep: true },
          { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => deleteTask(t.id) },
        ])}><MoreHorizontal /></IconButton>
      </span>
    </>
  );

  return (
    <Card className="c-list list" index={9} icon={<List />} title="The List" meta={<span data-testid="list-count">{open.length} open</span>}>
      <div className="list-scroll scroll-y">
        {open.length === 0 && !showDone && <Empty title="Nothing waiting" hint="Loose to-dos land here until you give them a day." />}
        <Sortable items={open} getId={(t) => t.id} itemLabel={(t) => t.title} onReorder={reorderList} render={(t, grip) => row(t, false, grip)} />
        {showDone && done.map((t) => <div className="row done" key={t.id}>{row(t, true)}</div>)}
      </div>
      <div className="list-foot">
        <div className="add-inline">
          <span className="slot" aria-hidden="true"><Plus /></span>
          <input data-testid="list-input" aria-label="Add to The List" placeholder="Add to the list" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && add()} />
        </div>
        {done.length > 0 && (
          <button type="button" className="meta-btn" data-testid="list-toggle-done" aria-pressed={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? 'hide done' : `${done.length} done`}</button>
        )}
      </div>
      <Popover anchorEl={sched?.el ?? null} onClose={() => setSched(null)}>
        {sched && (
          <Calendar value={null} onPick={(d) => { scheduleTask(sched.task.id, d, null); toast(`Scheduled for ${fmtDayShort(d)}`, { actionLabel: 'Set time', action: () => openEditor({ kind: 'occurrence', occ: { taskId: sched.task.id, occ: 'once' } }) }); setSched(null); }} />
        )}
      </Popover>
    </Card>
  );
}

// ───────────── 11 · Streaks ─────────────

function CounterDialog({ counter, onClose }: { counter: Counter | null; onClose: () => void }) {
  const now = useNow();
  const db = useDb();
  const [name, setName] = useState(counter?.name ?? '');
  const [start, setStart] = useState<string>(counter?.startDate ?? now.date);
  const resets = counter ? Object.values(db.counterResets).filter((r) => r.counterId === counter.id).sort((a, b) => (a.at < b.at ? 1 : -1)) : [];
  const save = () => {
    if (!name.trim()) return;
    if (start > now.date) return;
    if (counter) updateCounter(counter.id, { name: name.trim(), startDate: start });
    else addCounter(name, start);
    onClose();
  };
  return (
    <Modal
      title={counter ? 'Edit streak' : 'New streak'}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          {counter && <Button variant="ghost" onClick={() => { archiveCounter(counter.id); onClose(); }}><Archive />Archive</Button>}
          <span className="spacer" />
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" data-testid="counter-save" disabled={!name.trim() || start > now.date} onClick={save}>{counter ? 'Save' : 'Start counting'}</Button>
        </>
      }
    >
      <label className="field">
        <span>What did you quit?</span>
        <input className="input" data-testid="counter-name" value={name} maxLength={200} placeholder="No soda" onChange={(e) => setName(e.target.value)} data-autofocus="" />
      </label>
      <div className="field">
        <span>Since</span>
        <DateField label="Start date" value={start} onChange={(d) => d && setStart(d)} />
      </div>
      {start > now.date && <p className="error-text">The start date can’t be in the future.</p>}
      {resets.length > 0 && (
        <div className="field">
          <span>Reset history</span>
          {resets.map((r) => <p key={r.id} className="meta">{fmtDayShort(r.date)} · reset after {r.days} {r.days === 1 ? 'day' : 'days'} (since {fmtDayShort(r.previousStart)})</p>)}
        </div>
      )}
    </Modal>
  );
}

export function StreaksCard() {
  const db = useDb();
  const now = useNow();
  const [dialog, setDialog] = useState<{ counter: Counter | null } | null>(null);
  const counters = useMemo(() => Object.values(db.counters).filter((c) => !c.archivedAt).sort((a, b) => a.order - b.order), [db.counters]);
  const reset = async (c: Counter) => {
    const days = counterDays(c.startDate, now.date);
    const ok = await confirmDialog({ title: `Reset “${c.name}”?`, message: `This sets the counter back to day 0 and keeps ${days} ${days === 1 ? 'day' : 'days'} in its history. You can undo right after.`, confirmLabel: 'Reset', danger: true });
    if (ok) resetCounter(c.id);
  };
  return (
    <Card className="c-streaks streaks" index={10} icon={<Flame />} title="Streaks" meta={<IconButton label="New streak" plain sm data-testid="counter-add" onClick={() => setDialog({ counter: null })}><Plus /></IconButton>}>
      {counters.length === 0 ? (
        <Empty icon={<Flame />} title="Days since…" hint="Count the days since you quit something." action={<Button sm variant="primary" onClick={() => setDialog({ counter: null })}><Plus />Add a streak</Button>} />
      ) : (
        <div className="streaks-scroll scroll-y">
          {counters.map((c) => {
            const days = counterDays(c.startDate, now.date);
            return (
              <div className="row" key={c.id} data-testid="counter" data-name={c.name} onContextMenu={(e) => openMenu(e, [{ label: 'Reset…', icon: <RotateCcw />, onSelect: () => void reset(c) }], true)}>
                <span className="row-title" onDoubleClick={() => setDialog({ counter: c })}>{c.name}</span>
                <span className="row-actions">
                  <IconButton label="Streak options" plain sm tip={false} onClick={(e) => openMenu(e, [
                    { label: 'Reset to day 0…', icon: <RotateCcw />, onSelect: () => void reset(c) },
                    { label: 'Edit / history…', icon: <Pencil />, onSelect: () => setDialog({ counter: c }) },
                    { label: 'Archive', icon: <Archive />, onSelect: () => archiveCounter(c.id) },
                  ])}><MoreHorizontal /></IconButton>
                </span>
                <span className="streak-pill" data-testid="counter-days" aria-label={`${days} days`}>{days} {days === 1 ? 'day' : 'days'}</span>
              </div>
            );
          })}
        </div>
      )}
      {dialog && <CounterDialog counter={dialog.counter} onClose={() => setDialog(null)} />}
    </Card>
  );
}

// ───────────── 12 · One Line a Day ─────────────

export function JournalCard({ date, isToday }: DayProps) {
  const db = useDb();
  const { save } = useStoreState();
  const stored = db.journal[date]?.text ?? '';
  const [text, setText] = useState(stored);
  const [dirty, setDirty] = useState(false);
  const [calEl, setCalEl] = useState<HTMLElement | null>(null);
  const latest = useRef({ text, date, dirty });
  latest.current = { text, date, dirty };

  // new date or external change (while not typing) → adopt stored text
  useEffect(() => {
    setText(stored);
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);
  useEffect(() => {
    if (!latest.current.dirty) setText(stored);
  }, [stored]);

  // autosave while typing
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => {
      setJournal(date, text);
      setDirty(false);
    }, 600);
    return () => clearTimeout(t);
  }, [text, dirty, date]);
  // never lose a draft on navigation
  useEffect(() => () => {
    const l = latest.current;
    if (l.dirty) setJournal(l.date, l.text);
  }, [date]);

  const state = save === 'error' ? 'not saved' : dirty || save === 'saving' ? 'saving…' : stored ? 'saved' : '';
  return (
    <Card
      className="c-journal"
      index={11}
      icon={<PenLine />}
      title="One line a day"
    >
      <div className="journal-area">
        <textarea
          className="textarea scroll-y"
          data-testid="journal-input"
          aria-label={`One line for ${fmtDayShort(date)}`}
          placeholder={isToday ? 'One line about today.' : `One line about ${fmtDayShort(date)}.`}
          value={text}
          maxLength={20000}
          onChange={(e) => { setText(e.target.value); setDirty(true); }}
          onBlur={() => { if (dirty) { setJournal(date, text); setDirty(false); } }}
        />
      </div>
      <div className="journal-foot">
        <span style={{ display: 'flex', alignItems: 'center', gap: '.3rem' }}>
          <button type="button" className="meta-btn" data-testid="journal-date" aria-label={`${fmtMonthDay(date)}. Open another day's line`} onClick={(e) => setCalEl(calEl ? null : e.currentTarget)}>{fmtMonthDay(date)}</button>
          <span className={cx('meta', save === 'error' && 'error-text')} data-testid="journal-state" role="status">{state}</span>
        </span>
        <button type="button" className="meta-btn" data-testid="journal-history" onClick={() => setView({ tab: 'notes', noteId: 'journal' })}><History size={11} style={{ verticalAlign: '-1px', marginRight: '.3rem' }} />all entries</button>
      </div>
      <Popover anchorEl={calEl} onClose={() => setCalEl(null)}>
        <Calendar value={date} onPick={(d) => { setCalEl(null); openDay(d); }} />
      </Popover>
    </Card>
  );
}

// ───────────── 13 · Mood, 14 · Energy ─────────────

const MOODS = [
  { v: 1, label: 'Rough', Icon: Angry },
  { v: 2, label: 'Low', Icon: Frown },
  { v: 3, label: 'Okay', Icon: Meh },
  { v: 4, label: 'Good', Icon: Smile },
  { v: 5, label: 'Great', Icon: Laugh },
];
const ENERGY = ['Drained', 'Low', 'Steady', 'High', 'Charged'];

export function MoodCard({ date }: DayProps) {
  const db = useDb();
  const mood = db.checkins[date]?.mood ?? null;
  return (
    <Card className="c-mood" index={12} icon={<SmilePlus />} title="Mood" meta={mood ? MOODS[mood - 1].label.toLowerCase() : undefined}>
      <div className="levels mood" role="radiogroup" aria-label="Mood">
        {MOODS.map(({ v, label, Icon }) => (
          <button type="button" key={v} role="radio" aria-checked={mood === v} aria-label={`${label}${mood === v ? ' (selected, tap to clear)' : ''}`} data-tip={label} data-testid={`mood-${v}`} className={cx(mood === v && 'on sel')} onClick={() => setCheckin(date, { mood: mood === v ? null : v })}>
            <Icon />
          </button>
        ))}
      </div>
    </Card>
  );
}

export function EnergyCard({ date }: DayProps) {
  const db = useDb();
  const energy = db.checkins[date]?.energy ?? null;
  return (
    <Card className="c-energy" index={13} icon={<Zap />} title="Energy" meta={energy ? ENERGY[energy - 1].toLowerCase() : undefined}>
      <div className="levels energy" role="radiogroup" aria-label="Energy">
        {ENERGY.map((label, i) => {
          const v = i + 1;
          return (
            <button type="button" key={v} role="radio" aria-checked={energy === v} aria-label={`${label}${energy === v ? ' (selected, tap to clear)' : ''}`} data-tip={label} data-testid={`energy-${v}`} className={cx(energy !== null && v <= energy && 'on', energy === v && 'sel')} onClick={() => setCheckin(date, { energy: energy === v ? null : v })}>
              <Zap />
            </button>
          );
        })}
      </div>
    </Card>
  );
}
