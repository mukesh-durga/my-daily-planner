// Card 8 — Habits: check off, week dots, streaks, create / edit / archive / reorder.
import { Archive, MoreHorizontal, Pencil, Plus, Repeat } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addHabit, archiveHabit, reorderHabits, toggleHabit, updateHabit } from '../../data/actions';
import { useDb, useNow, useSettings } from '../../data/hooks';
import { DAYS_SHORT, fmtDayShort, weekDates, weekday } from '../../domain/dates';
import { activeHabits, habitDaysOn, habitDone, habitDue, habitLongest, habitStreak } from '../../domain/stats';
import type { Habit } from '../../domain/types';
import { DayPicker } from '../../ui/fields';
import { Modal, openMenu } from '../../ui/overlays';
import { Button, Card, Check, Empty, IconButton, cx } from '../../ui/primitives';
import { Sortable } from '../../ui/Sortable';
import type { DayProps } from './TodayView';

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

export function HabitDialog({ habit, onClose }: { habit: Habit | null; onClose: () => void }) {
  const now = useNow();
  const db = useDb();
  const [title, setTitle] = useState(habit?.title ?? '');
  const [days, setDays] = useState<number[]>(habit ? habitDaysOn(habit, now.date) : ALL_DAYS);
  const save = () => {
    if (!title.trim() || !days.length) return;
    if (habit) updateHabit(habit.id, { title, days });
    else addHabit(title, days);
    onClose();
  };
  return (
    <Modal
      title={habit ? 'Edit habit' : 'New habit'}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          {habit && <Button variant="ghost" onClick={() => { archiveHabit(habit.id); onClose(); }}><Archive />Archive</Button>}
          <span className="spacer" />
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" data-testid="habit-save" disabled={!title.trim() || !days.length} onClick={save}>{habit ? 'Save' : 'Add habit'}</Button>
        </>
      }
    >
      <label className="field">
        <span>Habit</span>
        <input className="input" data-testid="habit-title" value={title} maxLength={200} placeholder="Read before bed" onChange={(e) => setTitle(e.target.value)} data-autofocus="" />
      </label>
      <div className="field">
        <span>Which days count</span>
        <DayPicker value={days} onChange={setDays} />
      </div>
      <p className="hint">
        Days you leave out are neutral: they never break a streak. {habit ? 'A new schedule starts today; earlier results stay as they were.' : ''}
      </p>
      {habit && <p className="meta">current streak {habitStreak(db, habit, now.date)}d · longest {habitLongest(db, habit, now.date)}d · since {fmtDayShort(habit.startDate)}</p>}
    </Modal>
  );
}

export function HabitsCard({ date, isToday }: DayProps) {
  const db = useDb();
  const now = useNow();
  const { weekStart } = useSettings();
  const [dialog, setDialog] = useState<{ habit: Habit | null } | null>(null);
  const habits = useMemo(() => activeHabits(db).filter((h) => h.startDate <= date || isToday), [db, date, isToday]);
  const due = habits.filter((h) => habitDue(h, date));
  const doneCount = due.filter((h) => habitDone(db, h.id, date)).length;
  const week = weekDates(date, weekStart);

  return (
    <Card
      className="c-habits habits"
      index={7}
      icon={<Repeat />}
      title="Habits"
      meta={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '.5rem' }}>
          <span data-testid="habits-count">{doneCount}/{due.length} {isToday ? 'today' : 'that day'}</span>
          <IconButton label="New habit" plain sm data-testid="habit-add" onClick={() => setDialog({ habit: null })}><Plus /></IconButton>
        </span>
      }
    >
      {habits.length === 0 ? (
        <Empty icon={<Repeat />} title="No habits yet" hint="Pick the days each one counts and watch the streak build." action={<Button sm variant="primary" onClick={() => setDialog({ habit: null })}><Plus />Add a habit</Button>} />
      ) : (
        <Sortable
          className="habits-scroll scroll-y"
          items={habits}
          getId={(h) => h.id}
          itemLabel={(h) => h.title}
          onReorder={reorderHabits}
          rowClassName={(h) => cx(habitDone(db, h.id, date) && 'done', !habitDue(h, date) && 'off')}
          render={(h, grip) => {
            const done = habitDone(db, h.id, date);
            const isDue = habitDue(h, date);
            const streak = habitStreak(db, h, now.date);
            return (
              <>
                {grip}
                <Check checked={done} label={`${done ? 'Undo' : 'Complete'} habit: ${h.title}${isDue ? '' : ' (not scheduled this day)'}`} onChange={() => toggleHabit(h.id, date)} />
                <span className="row-title" data-testid="habit-item" data-title={h.title} data-done={done} data-due={isDue} onDoubleClick={() => setDialog({ habit: h })}>{h.title}</span>
                <span className="row-actions">
                  <IconButton label="Habit options" plain sm tip={false} onClick={(e) => openMenu(e, [
                    { label: 'Edit name and days…', icon: <Pencil />, onSelect: () => setDialog({ habit: h }) },
                    { label: 'Archive', icon: <Archive />, onSelect: () => archiveHabit(h.id) },
                  ])}><MoreHorizontal /></IconButton>
                </span>
                <span className="hwk" role="group" aria-label={`${h.title}, this week`}>
                  {week.map((d) => {
                    const dDone = habitDone(db, h.id, d);
                    const dDue = habitDue(h, d);
                    const future = d > now.date;
                    return (
                      <button
                        type="button"
                        key={d}
                        tabIndex={-1}
                        disabled={future}
                        className={cx(dDone && 'done', !dDue && !dDone && 'off', future && 'future', d === date && 'today')}
                        data-testid="habit-dot"
                        data-date={d}
                        data-done={dDone}
                        aria-label={`${DAYS_SHORT[weekday(d)]} ${fmtDayShort(d)}: ${dDone ? 'done' : dDue ? (future ? 'upcoming' : 'not done') : 'off day'}. Toggle`}
                        data-tip={`${fmtDayShort(d)} · ${dDone ? 'done' : dDue ? (future ? 'upcoming' : d === now.date ? 'not yet' : 'missed') : 'off day'}`}
                        onClick={() => !future && toggleHabit(h.id, d)}
                      />
                    );
                  })}
                </span>
                <span className={cx('streak', streak === 0 && 'zero')} data-testid="habit-streak" aria-label={`Streak ${streak} days`}>{streak}d</span>
              </>
            );
          }}
        />
      )}
      {dialog && <HabitDialog habit={dialog.habit} onClose={() => setDialog(null)} />}
    </Card>
  );
}
