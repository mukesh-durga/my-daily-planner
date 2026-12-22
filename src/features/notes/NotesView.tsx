// Notes: a searchable list on the left, the editor (or the journal history) on the right.
import { FileText, MoreHorizontal, Pencil, Pin, PinOff, Plus, RotateCcw, Search, TextCursorInput, Trash2, X } from 'lucide-react';
import { useMemo, useState, type MouseEvent } from 'react';
import * as actions from '../../data/actions';
import { setView, useDb, useNow, useSettings, useView } from '../../data/hooks';
import { toast } from '../../data/toast';
import type { Note } from '../../domain/types';
import { confirmDialog, openMenu, type MenuItem } from '../../ui/overlays';
import { Button, Empty, IconButton, cx } from '../../ui/primitives';
import { fmtListDate } from './format';
import { JournalPane } from './JournalPane';
import { previewOf } from './markdown';
import { NoteEditor, type NoteMode } from './NoteEditor';

/** `view.noteId` value that selects the One Line a Day journal instead of a note. */
export const JOURNAL_NOTE_ID = 'journal';

// remembered while the app stays open, so coming back to Notes keeps the mode
let lastMode: NoteMode = 'edit';

function byUpdated(a: Note, b: Note): number {
  return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.createdAt < b.createdAt ? 1 : -1;
}

export function NotesView() {
  const db = useDb();
  const now = useNow();
  const { timeZone, hour12 } = useSettings();
  const view = useView();
  const [query, setQuery] = useState('');
  const [showTrash, setShowTrash] = useState(false);
  const [mode, setModeState] = useState<NoteMode>(lastMode);
  const [focusReq, setFocusReq] = useState<{ id: string; n: number } | null>(null);

  const setMode = (m: NoteMode) => {
    lastMode = m;
    setModeState(m);
  };

  const { live, trashed } = useMemo(() => {
    const live: Note[] = [];
    const trashed: Note[] = [];
    for (const n of Object.values(db.notes)) (n.deletedAt ? trashed : live).push(n);
    live.sort(byUpdated);
    trashed.sort((a, b) => ((a.deletedAt ?? '') < (b.deletedAt ?? '') ? 1 : -1));
    return { live, trashed };
  }, [db.notes]);

  const journalCount = useMemo(() => Object.keys(db.journal).length, [db.journal]);
  const q = query.trim().toLowerCase();
  const matches = (n: Note) => !q || n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q);
  const shown = (showTrash ? trashed : live).filter(matches);
  const pinned = shown.filter((n) => n.pinned);
  const others = shown.filter((n) => !n.pinned);
  const journalHits = useMemo(
    () => (q ? Object.values(db.journal).filter((e) => e.text.toLowerCase().includes(q)).length : journalCount),
    [db.journal, q, journalCount],
  );
  const latestLine = useMemo(() => {
    let best: { date: string; text: string } | null = null;
    for (const e of Object.values(db.journal)) if (!best || e.date > best.date) best = e;
    return best?.text ?? '';
  }, [db.journal]);

  // Selection: the explicit one when it is still valid, otherwise the first note.
  const explicitNote = view.noteId && view.noteId !== JOURNAL_NOTE_ID ? db.notes[view.noteId] : undefined;
  const validNote = explicitNote && !explicitNote.deletedAt ? explicitNote : undefined;
  const journalOpen = view.noteId === JOURNAL_NOTE_ID;
  const current = journalOpen ? undefined : validNote ?? live[0];
  const paneOpen = journalOpen || !!validNote; // drives the stacked layout on small screens

  const select = (id: string, opts: { focus?: boolean } = {}) => {
    setView({ noteId: id });
    setFocusReq((r) => (opts.focus ? { id, n: (r?.n ?? 0) + 1 } : null));
  };

  const newNote = () => {
    const id = actions.createNote();
    setQuery('');
    setShowTrash(false);
    setMode('edit');
    select(id, { focus: true });
  };

  const menuFor = (n: Note): MenuItem[] => [
    { label: n.pinned ? 'Unpin' : 'Pin to top', icon: n.pinned ? <PinOff /> : <Pin />, onSelect: () => actions.updateNote(n.id, { pinned: !n.pinned }) },
    { label: 'Rename', icon: <TextCursorInput />, onSelect: () => requestAnimationFrame(() => select(n.id, { focus: true })) },
    { sep: true },
    { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => actions.trashNote(n.id) },
  ];

  const restore = (n: Note) => {
    actions.restoreNote(n.id);
    toast('Note restored');
    if (trashed.length === 1) setShowTrash(false);
    setView({ noteId: n.id });
  };

  const deleteForever = async (n: Note) => {
    const ok = await confirmDialog({
      title: 'Delete forever?',
      message: <>“{n.title.trim() || 'Untitled'}” will be removed permanently. This can&rsquo;t be undone.</>,
      confirmLabel: 'Delete forever',
      danger: true,
    });
    if (ok) actions.deleteNoteForever(n.id);
  };

  const emptyTrash = async () => {
    const ok = await confirmDialog({
      title: 'Empty trash?',
      message: `${trashed.length === 1 ? '1 note' : `${trashed.length} notes`} will be removed permanently. This can’t be undone.`,
      confirmLabel: 'Empty trash',
      danger: true,
    });
    if (!ok) return;
    for (const n of trashed) actions.deleteNoteForever(n.id);
    setShowTrash(false);
  };

  const row = (n: Note) => {
    const title = n.title.trim() || 'Untitled';
    const preview = previewOf(n.body);
    const selected = !showTrash && current?.id === n.id;
    return (
      <li
        key={n.id}
        className={cx('note-item', selected && 'sel', showTrash && 'trashed')}
        data-testid="note-item"
        data-title={n.title}
        data-pinned={n.pinned || undefined}
        onContextMenu={showTrash ? undefined : (e: MouseEvent) => openMenu(e, menuFor(n), true)}
      >
        <button
          type="button"
          className="note-hit"
          aria-current={selected ? 'true' : undefined}
          disabled={showTrash}
          onClick={() => select(n.id)}
          onKeyDown={(e) => {
            if (showTrash) return;
            if (e.key === 'F2') { e.preventDefault(); select(n.id, { focus: true }); }
            if ((e.key === 'Delete' || e.key === 'Backspace') && (e.metaKey || e.key === 'Delete')) { e.preventDefault(); actions.trashNote(n.id); }
          }}
        >
          <span className="note-item-top">
            {n.pinned && <Pin className="note-item-pin" aria-label="Pinned" />}
            <span className={cx('note-item-title', !n.title.trim() && 'untitled')}>{title}</span>
            <span className="note-item-date">
              {showTrash ? fmtListDate(n.deletedAt ?? n.updatedAt, now.date, timeZone, hour12) : fmtListDate(n.updatedAt, now.date, timeZone, hour12)}
            </span>
          </span>
          <span className="note-item-preview">{preview || 'No text yet'}</span>
        </button>
        {showTrash ? (
          <span className="note-item-actions always">
            <IconButton label={`Restore ${title}`} sm tip={false} data-testid="note-restore" onClick={() => restore(n)}><RotateCcw /></IconButton>
            <IconButton label={`Delete ${title} forever`} sm tip={false} className="danger" data-testid="note-delete-forever" onClick={() => void deleteForever(n)}><Trash2 /></IconButton>
          </span>
        ) : (
          <span className="note-item-actions">
            <IconButton label={`Actions for ${title}`} sm plain tip={false} aria-haspopup="menu" onClick={(e) => openMenu(e, menuFor(n))}><MoreHorizontal /></IconButton>
          </span>
        )}
      </li>
    );
  };

  const showJournalItem = !showTrash && (!q || journalHits > 0);
  const nothingMatches = !!q && shown.length === 0 && !showJournalItem;
  const countLabel = showTrash ? `${trashed.length} deleted` : live.length === 1 ? '1 note' : `${live.length} notes`;

  return (
    <div className={cx('notes', paneOpen && 'pane-open')}>
      <section className="card notes-list" aria-label="Notes list">
        <header className="card-head">
          <span className="tile" aria-hidden="true">{showTrash ? <Trash2 /> : <FileText />}</span>
          <h2 className="label">{showTrash ? 'Trash' : 'Notes'}</h2>
          <span className="meta">{countLabel}</span>
        </header>

        <div className="notes-tools">
          <label className="notes-search">
            <Search aria-hidden="true" />
            <input
              className="input pill"
              type="text"
              data-testid="note-search"
              aria-label="Search notes"
              placeholder="Search notes"
              value={query}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
              }}
            />
            {query && (
              <button type="button" className="notes-search-clear" aria-label="Clear search" onClick={() => setQuery('')}><X aria-hidden="true" /></button>
            )}
          </label>
          <IconButton label="New note" accent tip="below" data-testid="note-new" onClick={newNote}><Plus /></IconButton>
        </div>

        <div className="notes-scroll scroll-y">
          {showJournalItem && (
            <button
              type="button"
              className={cx('journal-item', journalOpen && 'sel')}
              data-testid="journal-item"
              aria-current={journalOpen ? 'true' : undefined}
              onClick={() => select(JOURNAL_NOTE_ID)}
            >
              <span className="tile" aria-hidden="true"><Pencil /></span>
              <span className="journal-item-text">
                <b>One Line a Day</b>
                <span>{latestLine ? previewOf(latestLine) : 'Your journal, one line per day'}</span>
              </span>
              <span className="journal-item-count">
                {q ? `${journalHits} ${journalHits === 1 ? 'match' : 'matches'}` : journalCount === 1 ? '1 entry' : `${journalCount} entries`}
              </span>
            </button>
          )}

          {nothingMatches || (q && shown.length === 0 && showTrash) ? (
            <Empty icon={<Search />} title="No matches" hint={<>Nothing contains &ldquo;{query.trim()}&rdquo;.</>} action={<Button sm variant="ghost" onClick={() => setQuery('')}>Clear search</Button>} />
          ) : showTrash && trashed.length === 0 ? (
            <Empty icon={<Trash2 />} title="Trash is empty" hint="Deleted notes wait here until you restore or remove them." />
          ) : !showTrash && live.length === 0 ? (
            <Empty
              icon={<FileText />}
              title="Nothing here yet."
              hint="Start a note for the things that don’t belong to a single day."
              action={<Button sm variant="primary" onClick={newNote}><Plus />Start a note</Button>}
            />
          ) : (
            <>
              {pinned.length > 0 && (
                <>
                  <h3 className="notes-group">Pinned</h3>
                  <ul className="notes-items">{pinned.map(row)}</ul>
                </>
              )}
              {others.length > 0 && (
                <>
                  {(pinned.length > 0 || showJournalItem) && !showTrash && <h3 className="notes-group">{pinned.length > 0 ? 'Notes' : q ? 'Matching notes' : 'Notes'}</h3>}
                  <ul className="notes-items">{others.map(row)}</ul>
                </>
              )}
            </>
          )}
        </div>

        <footer className="notes-foot">
          <button type="button" className={cx('notes-trash', showTrash && 'on')} data-testid="note-trash-toggle" aria-pressed={showTrash} onClick={() => setShowTrash((v) => !v)}>
            <Trash2 aria-hidden="true" />
            Trash ({trashed.length})
          </button>
          {showTrash && trashed.length > 0 && (
            <button type="button" className="notes-trash danger" onClick={() => void emptyTrash()}>Empty trash</button>
          )}
          {showTrash && <button type="button" className="notes-trash" onClick={() => setShowTrash(false)}>Done</button>}
        </footer>
      </section>

      {journalOpen ? (
        <JournalPane query={query} onClearQuery={() => setQuery('')} onBack={() => setView({ noteId: null })} />
      ) : current ? (
        <NoteEditor key={current.id} note={current} mode={mode} onMode={setMode} focusTitle={focusReq?.id === current.id ? focusReq.n : 0} onBack={() => setView({ noteId: null })} />
      ) : (
        <section className="card note-editor note-blank" aria-label="No note selected" style={{ ['--i' as string]: 1 }}>
          <Empty
            icon={<FileText />}
            title="No note open"
            hint="Notes you start show up here, and save as you type."
          />
        </section>
      )}
    </div>
  );
}
