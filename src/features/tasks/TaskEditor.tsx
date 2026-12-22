// One editor for every task, wherever it was opened from (Today, Week, The List).
import { ListTodo, Star, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addPriority, addTask, deleteOccurrence, editOccurrence, MAX_PRIORITIES, toggleDone, unscheduleTask, type Scope } from '../../data/actions';
import { setView, useDb, useNow, useSettings, type EditorTarget } from '../../data/hooks';
import { toast } from '../../data/toast';
import { fmtDayShort, weekday } from '../../domain/dates';
import { findOccurrence, repeatLabel } from '../../domain/recurrence';
import { prioritiesOn } from '../../domain/stats';
import type { CivilDate, Freq, Recurrence, WallTime } from '../../domain/types';
import { DateField, DayPicker, TimeField } from '../../ui/fields';
import { chooseDialog, Modal } from '../../ui/overlays';
import { Button, Check } from '../../ui/primitives';

type RepeatKind = 'none' | 'daily' | 'weekdays' | 'weekends' | 'weekly' | 'monthly' | 'yearly';

function kindOf(r: Recurrence | null): RepeatKind {
  if (!r) return 'none';
  if (r.freq === 'weekly') {
    const key = [...(r.byDay ?? [])].sort().join(',');
    if (key === '1,2,3,4,5' && r.interval === 1) return 'weekdays';
    if (key === '0,6' && r.interval === 1) return 'weekends';
    return 'weekly';
  }
  return r.freq;
}

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];

/** Canonical form of a rule, so "no end date" (missing vs null) and weekday order never read as a change. */
function ruleKey(r: Recurrence | null, start: CivilDate): string {
  if (!r) return 'none';
  const byDay = r.freq === 'weekly' ? [...(r.byDay?.length ? r.byDay : [weekday(start)])].sort() : [];
  return JSON.stringify([r.freq, r.interval ?? 1, byDay, r.until ?? null]);
}

async function askScope(verb: string, allowOne = true): Promise<Scope | null> {
  const v = await chooseDialog({
    title: `${verb} repeating item`,
    message: 'This item repeats. What should change?',
    choices: [
      ...(allowOne ? [{ label: 'Only this one', value: 'one' }] : []),
      { label: 'This and following', value: 'following' },
      { label: 'Whole series', value: 'all', variant: 'primary' as const },
    ],
  });
  return v as Scope | null;
}

export function TaskEditor({ target }: { target: EditorTarget }) {
  const db = useDb();
  const now = useNow();
  const { hour12 } = useSettings();
  const existing = useMemo(() => (target.kind === 'occurrence' ? findOccurrence(db, target.occ.taskId, target.occ.occ) : null), [db, target]);
  const task = existing?.task ?? null;

  const [title, setTitle] = useState(existing?.title ?? (target.kind === 'new' ? target.title ?? '' : ''));
  const [date, setDate] = useState<CivilDate | null>(existing ? existing.date || null : target.kind === 'new' ? target.date : null);
  const [time, setTime] = useState<WallTime | null>(existing ? existing.time : target.kind === 'new' ? target.time : null);
  const [duration, setDuration] = useState<number | null>(existing ? existing.durationMin : target.kind === 'new' ? target.durationMin ?? null : null);
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [kind, setKind] = useState<RepeatKind>(kindOf(task?.rrule ?? null));
  const [days, setDays] = useState<number[]>(task?.rrule?.byDay ?? (date ? [weekday(date)] : [1]));
  const [interval, setIntervalN] = useState(task?.rrule?.interval ?? 1);
  const [until, setUntil] = useState<CivilDate | null>(task?.rrule?.until ?? null);
  const [error, setError] = useState('');

  const close = () => setView({ editor: null });
  const recurring = !!existing?.recurring;

  if (target.kind === 'occurrence' && !existing) {
    return (
      <Modal title="Item not found" onClose={close} footer={<Button onClick={close}>Close</Button>}>
        <p className="hint">This item no longer exists. It may have been deleted in another tab.</p>
      </Modal>
    );
  }

  const buildRule = (): Recurrence | null => {
    if (!date || kind === 'none') return null;
    const n = Math.max(1, Math.min(365, Math.round(interval) || 1));
    const base = { interval: n, until };
    switch (kind) {
      case 'daily': return { freq: 'daily', ...base };
      case 'weekdays': return { freq: 'weekly', interval: 1, byDay: [1, 2, 3, 4, 5], until };
      case 'weekends': return { freq: 'weekly', interval: 1, byDay: [0, 6], until };
      case 'weekly': return { freq: 'weekly', ...base, byDay: days.length ? [...days].sort() : [weekday(date)] };
      default: return { freq: kind as Freq, ...base };
    }
  };

  const save = async () => {
    const clean = title.trim();
    if (!clean) {
      setError('Give it a name first.');
      return;
    }
    const rrule = buildRule();
    if (!existing) {
      addTask({ title: clean, notes, date, time: date ? time : null, durationMin: date && time ? duration : null, rrule, source: '' });
      toast(date ? `Added to ${date === now.date ? 'today' : fmtDayShort(date)}` : 'Added to The List');
      close();
      return;
    }
    if (!recurring) {
      if (!date) {
        // unscheduling: back to The List
        editOccurrence(existing, { title: clean, notes }, 'one');
        if (task!.date) unscheduleTask(task!.id);
      } else {
        editOccurrence(existing, { title: clean, notes, date, time, durationMin: time ? duration : null, rrule }, 'one');
      }
      close();
      return;
    }
    // recurring occurrence
    if (!date) {
      setError('A repeating item needs a date. Delete it instead, or set Repeat to “Does not repeat”.');
      return;
    }
    const ruleChanged = ruleKey(rrule, date) !== ruleKey(task!.rrule, task!.date ?? date);
    const notesChanged = notes !== task!.notes;
    const scope = await askScope('Edit', !ruleChanged && !notesChanged);
    if (!scope) return;
    if (scope === 'one') editOccurrence(existing, { title: clean, date, time, durationMin: time ? duration : null }, 'one');
    else {
      const patch: Parameters<typeof editOccurrence>[1] = { title: clean, notes, time, durationMin: time ? duration : null, rrule };
      if (date !== existing.date) patch.date = date;
      editOccurrence(existing, patch, scope);
    }
    close();
  };

  const remove = async () => {
    if (!existing) return;
    let scope: Scope = 'all';
    if (recurring) {
      const s = await askScope('Delete');
      if (!s) return;
      scope = s;
    }
    deleteOccurrence(existing, scope);
    close();
  };

  const pinned = existing ? Object.values(db.priorities).some((p) => p.taskId === existing.taskId && (p.occ ?? 'once') === existing.occ) : false;
  const pinDate = existing?.date || now.date;
  const canPin = !!existing && !pinned && prioritiesOn(db, pinDate).length < MAX_PRIORITIES;

  const rule = buildRule();

  return (
    <Modal
      title={existing ? 'Edit item' : 'New item'}
      onClose={close}
      onSubmit={save}
      footer={
        <>
          {existing && <Button variant="danger" onClick={remove}><Trash2 />Delete</Button>}
          {existing && !recurring && task?.date && (
            <Button variant="ghost" onClick={() => { unscheduleTask(task.id); toast('Moved to The List'); close(); }}><ListTodo />To The List</Button>
          )}
          <span className="spacer" />
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={save}>{existing ? 'Save' : 'Add'}</Button>
        </>
      }
    >
      <label className="field">
        <span>What</span>
        <input className="input" value={title} maxLength={300} placeholder="Dentist, call Mom, deep work…" onChange={(e) => { setTitle(e.target.value); setError(''); }} data-autofocus="" />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="field-row">
        <div className="field">
          <span>Date</span>
          <DateField label="Date" value={date} onChange={setDate} allowClear={!recurring} placeholder="No date · The List" />
        </div>
        <div className="field" style={{ opacity: date ? 1 : 0.45 }}>
          <span>Time</span>
          <TimeField label="Time" value={date ? time : null} onChange={(t) => { setTime(t); if (!date && t) setDate(now.date); }} />
        </div>
      </div>
      {date && (
        <div className="field-row">
          <label className="field" style={{ opacity: time ? 1 : 0.45 }}>
            <span>Length</span>
            <select className="select" value={time ? duration ?? '' : ''} disabled={!time} onChange={(e) => setDuration(e.target.value ? +e.target.value : null)}>
              <option value="">Not set (1h block)</option>
              {[...new Set([...DURATIONS, ...(duration ? [duration] : [])])].sort((a, b) => a - b).map((d) => (
                <option key={d} value={d}>{d < 60 ? `${d} min` : `${Math.floor(d / 60)}h${d % 60 ? ` ${d % 60}m` : ''}`}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Repeat</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as RepeatKind)}>
              <option value="none">Does not repeat</option>
              <option value="daily">Every day</option>
              <option value="weekdays">Weekdays</option>
              <option value="weekends">Weekends</option>
              <option value="weekly">Weekly on…</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </label>
        </div>
      )}
      {date && kind === 'weekly' && (
        <div className="field">
          <span>On these days</span>
          <DayPicker value={days} onChange={setDays} />
        </div>
      )}
      {date && kind !== 'none' && (
        <div className="field-row">
          {kind !== 'weekdays' && kind !== 'weekends' && (
            <label className="field" style={{ maxWidth: '9rem' }}>
              <span>Every</span>
              <input className="input" type="number" min={1} max={365} value={interval} aria-label="Repeat interval" onChange={(e) => setIntervalN(+e.target.value)} />
            </label>
          )}
          <div className="field">
            <span>Until</span>
            <DateField label="Repeat until" value={until} onChange={setUntil} allowClear placeholder="Forever" />
          </div>
        </div>
      )}
      {date && rule && <p className="hint">{`Summary: ${repeatLabel(rule, date)}${time ? '' : ', all day'}${until ? `, until ${fmtDayShort(until)}` : ''}.`}</p>}
      <label className="field">
        <span>Notes</span>
        <textarea className="textarea" rows={2} value={notes} maxLength={5000} placeholder="Optional" onChange={(e) => setNotes(e.target.value)} />
      </label>
      {existing && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '.7rem', flexWrap: 'wrap' }}>
          <Check checked={existing.done} label={existing.done ? 'Mark as not done' : 'Mark as done'} onChange={() => toggleDone(existing.taskId, existing.occ, existing.date || undefined)} />
          <span>{existing.done ? 'Done' : 'Not done yet'}</span>
          <span className="spacer" style={{ flex: 1 }} />
          <Button sm disabled={!canPin} onClick={() => { if (addPriority(pinDate, { taskId: existing.taskId, occ: existing.occ, title: existing.title })) toast('Pinned to Top 3'); }}>
            <Star />{pinned ? 'In Top 3' : 'Pin to Top 3'}
          </Button>
        </div>
      )}
      {existing?.task.source && existing.task.source !== existing.title && (
        <p className="meta">typed as “{existing.task.source}”{hour12 ? '' : ''}</p>
      )}
    </Modal>
  );
}
