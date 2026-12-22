// Management lists on Me: habits, books and streak counters (active + archived).
import { Archive, ArchiveRestore, BookOpen, Check, Flame, Library, ListChecks, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import * as actions from '../../data/actions';
import { useDb, useNow, useSettings } from '../../data/hooks';
import { toastError } from '../../data/toast';
import { activeHabits, bookPages, counterDays, habitDaysOn, habitLongest, habitStreak } from '../../domain/stats';
import type { Book, Counter, Habit } from '../../domain/types';
import { DayPicker } from '../../ui/fields';
import { confirmDialog, Modal } from '../../ui/overlays';
import { Button, Card, Empty, IconButton, InlineEdit } from '../../ui/primitives';
import { Sortable } from '../../ui/Sortable';
import { fmtDate, safe } from './format';

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

// ───────────── habits ─────────────

export function HabitsCard({ index }: { index: number }) {
  const db = useDb();
  const now = useNow();
  const settings = useSettings();
  const [title, setTitle] = useState('');
  const [days, setDays] = useState<number[]>(ALL_DAYS);

  const active = activeHabits(db);
  const archived = Object.values(db.habits).filter((h) => h.archivedAt).sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? ''));
  const stats = useMemo(() => {
    const m = new Map<string, { streak: number; longest: number }>();
    for (const h of Object.values(db.habits)) m.set(h.id, { streak: habitStreak(db, h, now.date), longest: habitLongest(db, h, now.date) });
    return m;
  }, [db, now.date]);

  const add = () => {
    const t = title.trim();
    if (!t) return;
    if (!days.length) {
      toastError('Pick at least one day for the habit.');
      return;
    }
    if (safe(() => actions.addHabit(t, days))) {
      setTitle('');
      setDays(ALL_DAYS);
    }
  };

  const setHabitDays = (h: Habit, next: number[]) => {
    if (!next.length) {
      toastError('A habit needs at least one day. Archive it to pause it.');
      return;
    }
    safe(() => actions.updateHabit(h.id, { days: next }));
  };

  const remove = async (h: Habit) => {
    const ok = await confirmDialog({
      title: 'Delete this habit forever?',
      message: <>“{h.title}” and all of its check-offs will be removed. Archive it instead if you want to keep the history.</>,
      confirmLabel: 'Delete forever',
      danger: true,
    });
    if (ok) safe(() => actions.deleteHabit(h.id));
  };

  return (
    <Card icon={<ListChecks />} title="Habits" index={index} className="me-habits" meta={`${active.length} active${archived.length ? ` · ${archived.length} archived` : ''}`}>
      {active.length === 0 ? (
        <Empty icon={<ListChecks />} title="No habits yet" hint="Add one below and it appears on Today on its days." />
      ) : (
        <Sortable
          items={active}
          getId={(h) => h.id}
          onReorder={(ids) => safe(() => actions.reorderHabits(ids))}
          itemLabel={(h) => h.title}
          className="me-sortable"
          render={(h, grip) => {
            const s = stats.get(h.id);
            return (
              <div className="me-habit" data-testid="me-habit" data-title={h.title}>
                {grip}
                <InlineEdit className="row-title" value={h.title} label={`Rename habit ${h.title}`} maxLength={200} onCommit={(v) => safe(() => actions.updateHabit(h.id, { title: v }))} />
                <DayPicker value={habitDaysOn(h, now.date)} onChange={(d) => setHabitDays(h, d)} label={`Days for ${h.title}`} />
                <span className="me-streak" aria-label={`Current streak ${s?.streak ?? 0} days, longest ${s?.longest ?? 0} days`}>
                  <b>{s?.streak ?? 0}d</b>
                  <span className="meta">best {s?.longest ?? 0}d</span>
                </span>
                <span className="me-row-actions">
                  <IconButton label={`Archive ${h.title}`} tip={false} title="Archive" plain sm onClick={() => safe(() => actions.archiveHabit(h.id, true))}><Archive /></IconButton>
                  <IconButton label={`Delete ${h.title} forever`} tip={false} title="Delete" plain sm onClick={() => void remove(h)}><Trash2 /></IconButton>
                </span>
              </div>
            );
          }}
        />
      )}

      <form className="me-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="input sm" placeholder="New habit, e.g. Read before bed" aria-label="New habit name" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} data-testid="habit-add-input" />
        <DayPicker value={days} onChange={setDays} label="Days for the new habit" />
        <Button sm variant="primary" type="submit" disabled={!title.trim()} data-testid="habit-add"><Plus />Add</Button>
      </form>
      <p className="hint">Changing the days only affects today onward; earlier results are kept.</p>

      {archived.length > 0 && (
        <>
          <h3 className="field-label me-group">Archived</h3>
          <ul className="me-list" aria-label="Archived habits">
            {archived.map((h) => (
              <li key={h.id} className="me-item" data-testid="me-habit" data-title={h.title} data-archived="true">
                <div className="me-item-main">
                  <span className="me-item-title muted">{h.title}</span>
                  <span className="meta">archived {fmtDate((h.archivedAt ?? '').slice(0, 10), settings.dateFormat)} · best {stats.get(h.id)?.longest ?? 0}d</span>
                </div>
                <Button sm onClick={() => safe(() => actions.archiveHabit(h.id, false))}><ArchiveRestore />Restore</Button>
                <IconButton label={`Delete ${h.title} forever`} tip={false} title="Delete" plain sm onClick={() => void remove(h)}><Trash2 /></IconButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

// ───────────── books ─────────────

function BookModal({ book, onClose }: { book: Book | null; onClose: () => void }) {
  const [title, setTitle] = useState(book?.title ?? '');
  const [author, setAuthor] = useState(book?.author ?? '');
  const [pages, setPages] = useState(book?.totalPages ? String(book.totalPages) : '');
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const t = title.trim();
    if (!t) {
      setError('Give the book a title.');
      return;
    }
    let total: number | null = null;
    if (pages.trim()) {
      total = Number(pages);
      if (!Number.isInteger(total) || total < 1 || total > 100000) {
        setError('Total pages must be a whole number between 1 and 100,000, or empty.');
        return;
      }
    }
    const ok = safe(() => {
      if (book) actions.updateBook(book.id, { title: t.slice(0, 300), author: author.trim().slice(0, 200), totalPages: total });
      else actions.addBook(t, author, total);
    });
    if (ok) onClose();
  };

  return (
    <Modal
      title={book ? 'Edit book' : 'Add a book'}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} data-testid="book-save">{book ? 'Save' : 'Add book'}</Button>
        </>
      }
    >
      <label className="field">
        <span>Title</span>
        <input className="input" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} data-autofocus="" data-testid="book-title" />
      </label>
      <div className="field-row">
        <label className="field">
          <span>Author</span>
          <input className="input" value={author} maxLength={200} onChange={(e) => setAuthor(e.target.value)} data-testid="book-author" />
        </label>
        <label className="field me-narrow">
          <span>Total pages</span>
          <input className="input" inputMode="numeric" value={pages} placeholder="Optional" onChange={(e) => setPages(e.target.value)} data-testid="book-pages" />
        </label>
      </div>
      {!book && <p className="hint">A new book becomes the current one on Today.</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

export function BooksCard({ index }: { index: number }) {
  const db = useDb();
  const settings = useSettings();
  const [editing, setEditing] = useState<Book | 'new' | null>(null);
  const books = Object.values(db.books).sort((a, b) => {
    const ca = a.id === settings.currentBookId ? 0 : a.finishedOn ? 2 : 1;
    const cb = b.id === settings.currentBookId ? 0 : b.finishedOn ? 2 : 1;
    return ca - cb || b.startedOn.localeCompare(a.startedOn) || b.createdAt.localeCompare(a.createdAt);
  });

  const remove = async (b: Book) => {
    const ok = await confirmDialog({
      title: 'Delete this book?',
      message: <>“{b.title}” and the pages you logged for it will be removed from your reading history.</>,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (ok) safe(() => actions.deleteBook(b.id));
  };

  return (
    <Card icon={<Library />} title="Books" index={index} className="me-books" meta={`${books.length} book${books.length === 1 ? '' : 's'}`}>
      {books.length === 0 ? (
        <Empty icon={<BookOpen />} title="No books yet" hint="Add what you are reading to track pages on Today." />
      ) : (
        <ul className="me-list" aria-label="Books">
          {books.map((b) => {
            const read = bookPages(db, b.id);
            const current = b.id === settings.currentBookId;
            return (
              <li key={b.id} className="me-item" data-testid="me-book" data-title={b.title}>
                <div className="me-item-main">
                  <span className="me-item-title">
                    <span className="me-ellipsis">{b.title}</span>
                    {current && <span className="me-tag">Current</span>}
                    {b.finishedOn && <span className="me-tag quiet">Finished</span>}
                  </span>
                  <span className="meta">
                    {b.author ? `${b.author} · ` : ''}
                    {read}{b.totalPages ? ` / ${b.totalPages}` : ''} pages · started {fmtDate(b.startedOn, settings.dateFormat)}
                    {b.finishedOn ? ` · finished ${fmtDate(b.finishedOn, settings.dateFormat)}` : ''}
                  </span>
                </div>
                <span className="me-row-actions">
                  {!current && <IconButton label={`Make ${b.title} the current book`} tip={false} title="Make current" plain sm onClick={() => safe(() => actions.setCurrentBook(b.id))}><BookOpen /></IconButton>}
                  {!b.finishedOn && <IconButton label={`Mark ${b.title} finished`} tip={false} title="Mark finished" plain sm onClick={() => safe(() => actions.finishBook(b.id))}><Check /></IconButton>}
                  <IconButton label={`Edit ${b.title}`} tip={false} title="Edit" plain sm onClick={() => setEditing(b)}><Pencil /></IconButton>
                  <IconButton label={`Delete ${b.title}`} tip={false} title="Delete" plain sm onClick={() => void remove(b)}><Trash2 /></IconButton>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="me-actions end">
        <Button sm onClick={() => setEditing('new')} data-testid="book-add"><Plus />Add book</Button>
      </div>
      {editing && <BookModal book={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

// ───────────── streak counters ─────────────

export function CountersCard({ index }: { index: number }) {
  const db = useDb();
  const now = useNow();
  const settings = useSettings();
  const all = Object.values(db.counters).sort((a, b) => a.order - b.order);
  const active = all.filter((c) => !c.archivedAt);
  const archived = all.filter((c) => c.archivedAt);
  const resets = useMemo(() => {
    const m = new Map<string, Array<{ id: string; date: string; days: number }>>();
    for (const r of Object.values(db.counterResets)) {
      const list = m.get(r.counterId) ?? [];
      list.push(r);
      m.set(r.counterId, list);
    }
    for (const list of m.values()) list.sort((a, b) => b.date.localeCompare(a.date));
    return m;
  }, [db.counterResets]);

  const remove = async (c: Counter) => {
    const ok = await confirmDialog({
      title: 'Delete this streak forever?',
      message: <>“{c.name}” and its reset history will be removed.</>,
      confirmLabel: 'Delete forever',
      danger: true,
    });
    if (ok) safe(() => actions.deleteCounter(c.id));
  };

  const [name, setName] = useState('');
  const add = () => {
    const n = name.trim();
    if (n && safe(() => actions.addCounter(n, now.date))) setName('');
  };

  const row = (c: Counter) => {
    const days = counterDays(c.startDate, now.date);
    const history = resets.get(c.id) ?? [];
    return (
      <li key={c.id} className="me-item wrap" data-testid="me-counter" data-title={c.name} data-archived={c.archivedAt ? 'true' : undefined}>
        <div className="me-item-main">
          <span className={`me-item-title${c.archivedAt ? ' muted' : ''}`}><span className="me-ellipsis">{c.name}</span></span>
          <span className="meta">since {fmtDate(c.startDate, settings.dateFormat)}{history.length ? ` · ${history.length} reset${history.length === 1 ? '' : 's'}` : ''}</span>
        </div>
        <span className={`me-days${c.archivedAt ? ' quiet' : ''}`}>{days} day{days === 1 ? '' : 's'}</span>
        <span className="me-row-actions">
          {c.archivedAt
            ? <IconButton label={`Restore ${c.name}`} tip={false} title="Restore" plain sm onClick={() => safe(() => actions.archiveCounter(c.id, false))}><ArchiveRestore /></IconButton>
            : <IconButton label={`Archive ${c.name}`} tip={false} title="Archive" plain sm onClick={() => safe(() => actions.archiveCounter(c.id, true))}><Archive /></IconButton>}
          <IconButton label={`Delete ${c.name} forever`} tip={false} title="Delete" plain sm onClick={() => void remove(c)}><Trash2 /></IconButton>
        </span>
        {history.length > 0 && (
          <details className="me-history">
            <summary>Reset history</summary>
            <ul>
              {history.map((r) => (
                <li key={r.id}><span>{fmtDate(r.date, settings.dateFormat)}</span><span className="muted">reset after {r.days} day{r.days === 1 ? '' : 's'}</span></li>
              ))}
            </ul>
          </details>
        )}
      </li>
    );
  };

  return (
    <Card icon={<Flame />} title="Streak counters" index={index} className="me-counters" meta={`${active.length} active${archived.length ? ` · ${archived.length} archived` : ''}`}>
      {all.length === 0 ? (
        <Empty icon={<Flame />} title="No streaks yet" hint="Count the days since you started, or stopped, something." />
      ) : (
        <>
          {active.length > 0 && <ul className="me-list" aria-label="Active streaks">{active.map(row)}</ul>}
          {archived.length > 0 && (
            <>
              <h3 className="field-label me-group">Archived</h3>
              <ul className="me-list" aria-label="Archived streaks">{archived.map(row)}</ul>
            </>
          )}
        </>
      )}
      <form className="me-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="input sm" placeholder="New streak, e.g. No soda" aria-label="New streak name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} data-testid="counter-add-input" />
        <Button sm type="submit" disabled={!name.trim()}><Plus />Start today</Button>
      </form>
    </Card>
  );
}
