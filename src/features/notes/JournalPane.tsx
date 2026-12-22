// Journal history: every "One Line a Day" entry, editable in place.
import { ArrowUpRight, ChevronLeft, Pencil, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as actions from '../../data/actions';
import { openDay, useDb, useNow, useSettings, useStoreState } from '../../data/hooks';
import { fmtDateLong, MONTHS_LONG, parts } from '../../domain/dates';
import type { CivilDate, JournalEntry } from '../../domain/types';
import { DateField } from '../../ui/fields';
import { Button, Empty, IconButton, cx } from '../../ui/primitives';
import { useAutoGrow } from './markdown';

const SAVE_DELAY = 500;
const MAX = 20000;

function EntryRow({ entry, today }: { entry: JournalEntry; today: CivilDate }) {
  const { dateFormat } = useSettings();
  const [text, setText] = useState(entry.text);
  const draft = useRef(entry.text);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const date = entry.date;
  useAutoGrow(ref, text);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!dirty.current) return;
    dirty.current = false;
    actions.setJournal(date, draft.current);
  }, [date]);

  useEffect(() => flush, [flush]);

  useEffect(() => {
    if (dirty.current || draft.current === entry.text) return;
    draft.current = entry.text;
    setText(entry.text);
  }, [entry.text]);

  const onChange = (v: string) => {
    draft.current = v;
    dirty.current = true;
    setText(v);
    if (timer.current) clearTimeout(timer.current);
    // An emptied line is only removed on blur, so clearing and retyping never loses the row.
    timer.current = v.trim() ? setTimeout(flush, SAVE_DELAY) : null;
  };

  const label = fmtDateLong(date, dateFormat);
  return (
    <li className={cx('journal-entry', date === today && 'today')} data-testid="journal-entry" data-date={date}>
      <div className="journal-entry-head">
        <span className="journal-date">{label}</span>
        {date === today && <span className="journal-today">Today</span>}
        <button type="button" className="journal-open" aria-label={`Open ${label} on Today`} onClick={() => { flush(); openDay(date); }}>
          Open day <ArrowUpRight aria-hidden="true" />
        </button>
      </div>
      <textarea
        ref={ref}
        className="journal-text"
        data-testid="journal-entry-text"
        aria-label={`Line for ${label}`}
        rows={1}
        maxLength={MAX}
        value={text}
        placeholder="Empty — click away to remove this line"
        onChange={(e) => onChange(e.target.value)}
        onBlur={flush}
      />
    </li>
  );
}

function AddRow({ today }: { today: CivilDate }) {
  const journal = useDb().journal;
  const [date, setDate] = useState<CivilDate>(today);
  const existing = journal[date]?.text ?? '';
  const [text, setText] = useState(existing);
  const touched = useRef(false);
  const live = useRef({ date, text });
  const ref = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(ref, text);
  live.current = { date, text };

  // Mirror the stored line for the chosen date until the user starts typing.
  useEffect(() => {
    if (!touched.current) setText(existing);
  }, [existing, date]);

  // Leaving the screen with a typed line keeps it.
  useEffect(() => () => {
    if (touched.current && live.current.text.trim()) actions.setJournal(live.current.date, live.current.text);
  }, []);

  const changed = text !== existing;
  const removing = !!existing && !text.trim();
  const submit = () => {
    if (!changed) return;
    touched.current = false;
    actions.setJournal(date, text);
    if (!text.trim()) setText('');
  };

  return (
    <div className="journal-add">
      <div className="journal-add-date">
        <DateField value={date} onChange={(d) => d && setDate(d)} label="Journal date" sm />
      </div>
      <textarea
        ref={ref}
        className="input journal-add-text"
        data-testid="journal-add-text"
        aria-label="Line for this date"
        rows={1}
        maxLength={MAX}
        value={text}
        placeholder={date === today ? 'One line about today…' : 'One line about this day…'}
        onChange={(e) => { touched.current = true; setText(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <Button variant={removing ? 'danger' : 'primary'} sm disabled={!changed || (!existing && !text.trim())} onClick={submit}>
        {removing ? 'Remove' : existing ? (changed ? 'Update' : 'Saved') : 'Add'}
      </Button>
    </div>
  );
}

export function JournalPane({ query, onClearQuery, onBack }: { query: string; onClearQuery: () => void; onBack: () => void }) {
  const db = useDb();
  const now = useNow();
  const save = useStoreState().save;
  const all = useMemo(() => Object.values(db.journal).sort((a, b) => (a.date < b.date ? 1 : -1)), [db.journal]);
  const q = query.trim().toLowerCase();
  const shown = useMemo(() => (q ? all.filter((e) => e.text.toLowerCase().includes(q)) : all), [all, q]);

  const groups: Array<{ key: string; title: string; entries: JournalEntry[] }> = [];
  for (const e of shown) {
    const { y, m } = parts(e.date);
    const key = e.date.slice(0, 7);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      g = { key, title: `${MONTHS_LONG[m - 1]} ${y}`, entries: [] };
      groups.push(g);
    }
    g.entries.push(e);
  }

  const count = all.length === 1 ? '1 entry' : `${all.length} entries`;
  return (
    <section className="card note-editor journal-pane" aria-label="One Line a Day journal" style={{ ['--i' as string]: 1 }}>
      <header className="card-head">
        <IconButton label="Back to notes" plain tip={false} className="notes-back" data-testid="notes-back" onClick={onBack}><ChevronLeft /></IconButton>
        <span className="tile" aria-hidden="true"><Pencil /></span>
        <h2 className="label">One Line a Day</h2>
        {save === 'error' && <span className="note-save error" role="status"><i aria-hidden="true" />Not saved</span>}
        <span className="meta">{q ? `${shown.length} of ${count}` : count}</span>
      </header>

      <AddRow today={now.date} />
      <p className="hint journal-hint">
        Lines you write on Today land here. Edit any line in place — it saves as you type. Clear a line and click away to remove that day&rsquo;s entry.
      </p>

      {q && (
        <div className="journal-filter">
          <span className="meta">Matching &ldquo;{query.trim()}&rdquo;</span>
          <button type="button" className="chip" onClick={onClearQuery}><X size={13} aria-hidden="true" />Clear search</button>
        </div>
      )}

      <div className="journal-scroll scroll-y">
        {all.length === 0 ? (
          <Empty icon={<Pencil />} title="No lines yet" hint="Write one line on Today — or add one above — and it shows up here, newest first." />
        ) : shown.length === 0 ? (
          <Empty icon={<Pencil />} title="No matches" hint={`No journal line contains “${query.trim()}”.`} />
        ) : (
          groups.map((g) => (
            <section key={g.key} className="journal-month" aria-label={g.title}>
              <h3 className="journal-month-head"><span>{g.title}</span><i aria-hidden="true" /><span className="journal-month-n">{g.entries.length}</span></h3>
              <ul>
                {g.entries.map((e) => <EntryRow key={e.date} entry={e} today={now.date} />)}
              </ul>
            </section>
          ))
        )}
      </div>
    </section>
  );
}
