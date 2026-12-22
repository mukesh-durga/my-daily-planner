// Editor for one note: local draft, debounced autosave, markdown toolbar, read mode.
import { Bold, ChevronLeft, FileText, Heading, Italic, List, ListChecks, Pin, PinOff, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import * as actions from '../../data/actions';
import { useSettings, useStoreState } from '../../data/hooks';
import type { Note } from '../../domain/types';
import { IconButton, cx } from '../../ui/primitives';
import { applyEdit, continueListEdit, prefixEdit, ReadView, toggleCheckLine, wrapEdit, type BlockKind, type TextEdit } from './markdown';
import { fmtStamp } from './format';

export type NoteMode = 'edit' | 'read';

const SAVE_DELAY = 500;
const TITLE_MAX = 200;

interface NoteEditorProps {
  note: Note;
  mode: NoteMode;
  onMode: (m: NoteMode) => void;
  /** changes whenever the title should take focus (new note, rename) */
  focusTitle: number;
  onBack: () => void;
}

export function NoteEditor({ note, mode, onMode, focusTitle, onBack }: NoteEditorProps) {
  const { timeZone, hour12 } = useSettings();
  const save = useStoreState().save;
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [dirty, setDirty] = useState(false);
  const draft = useRef({ title: note.title, body: note.body });
  const dirtyRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const id = note.id;

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    setDirty(false);
    actions.updateNote(id, { title: draft.current.title, body: draft.current.body });
  }, [id]);

  const edit = useCallback((patch: { title?: string; body?: string }) => {
    draft.current = { ...draft.current, ...patch };
    if (patch.title !== undefined) setTitle(patch.title);
    if (patch.body !== undefined) setBody(patch.body);
    dirtyRef.current = true;
    setDirty(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY);
  }, [flush]);

  // Save when leaving: another note (this component is keyed by note id), another
  // tab of the app, or the page itself going away.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onHide);
      flush();
    };
  }, [flush]);

  // The note changed elsewhere (undo, restore, another window): adopt it unless a draft is pending.
  useEffect(() => {
    if (dirtyRef.current) return;
    if (draft.current.title === note.title && draft.current.body === note.body) return;
    draft.current = { title: note.title, body: note.body };
    setTitle(note.title);
    setBody(note.body);
  }, [note.title, note.body]);

  useEffect(() => {
    if (!focusTitle) return;
    const el = titleRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [focusTitle]);

  const run = (make: (value: string, s: number, e: number) => TextEdit | null) => {
    const ta = bodyRef.current;
    if (!ta) return false;
    const e = make(ta.value, ta.selectionStart, ta.selectionEnd);
    if (!e) return false;
    const next = applyEdit(ta, e);
    edit({ body: next });
    return true;
  };
  const wrap = (marker: '**' | '*') => run((v, s, e) => wrapEdit(v, s, e, marker));
  const block = (kind: BlockKind) => run((v, s, e) => prefixEdit(v, s, e, kind));

  const onBodyKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && !e.shiftKey && (e.key === 'b' || e.key === 'B')) {
      e.preventDefault();
      wrap('**');
    } else if (mod && !e.altKey && !e.shiftKey && (e.key === 'i' || e.key === 'I')) {
      e.preventDefault();
      wrap('*');
    } else if (e.key === 'Enter' && !mod && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing) {
      if (run(continueListEdit)) e.preventDefault();
    }
  };

  const toggleLine = (line: number) => {
    const next = toggleCheckLine(draft.current.body, line);
    if (next === draft.current.body) return;
    edit({ body: next });
    flush();
  };

  const togglePin = () => {
    flush();
    actions.updateNote(id, { pinned: !note.pinned });
  };

  const remove = () => {
    flush(); // so Undo brings back exactly what was on screen
    actions.trashNote(id);
  };

  const setMode = (m: NoteMode) => {
    if (m === mode) return;
    flush();
    onMode(m);
    if (m === 'edit') requestAnimationFrame(() => bodyRef.current?.focus());
  };

  const state: 'error' | 'saving' | 'saved' = save === 'error' ? 'error' : dirty || save === 'saving' ? 'saving' : 'saved';
  const tools = mode === 'edit';

  return (
    <section className="card note-editor" aria-label={title.trim() ? `Note: ${title.trim()}` : 'Untitled note'} style={{ ['--i' as string]: 1 }}>
      <header className="card-head">
        <IconButton label="Back to notes" plain tip={false} className="notes-back" data-testid="notes-back" onClick={() => { flush(); onBack(); }}><ChevronLeft /></IconButton>
        <span className="tile" aria-hidden="true"><FileText /></span>
        <h2 className="label">Note</h2>
        <span className={cx('note-save', state)} data-testid="note-save-state" data-state={state} role="status" aria-live="polite">
          <i aria-hidden="true" />
          {state === 'error' ? 'Not saved' : state === 'saving' ? 'Saving…' : 'Saved'}
        </span>
        <IconButton label={note.pinned ? 'Unpin note' : 'Pin note'} plain tip="below" aria-pressed={note.pinned} className={cx('note-pin', note.pinned && 'on')} data-testid="note-pin" onClick={togglePin}>
          {note.pinned ? <PinOff /> : <Pin />}
        </IconButton>
        <IconButton label="Delete note" plain tip="below" className="note-del" data-testid="note-delete" onClick={remove}><Trash2 /></IconButton>
      </header>

      <input
        ref={titleRef}
        className="note-title"
        data-testid="note-title"
        aria-label="Note title"
        placeholder="Untitled"
        value={title}
        maxLength={TITLE_MAX}
        spellCheck
        onChange={(e) => edit({ title: e.target.value })}
        onBlur={flush}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === 'ArrowDown') && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (mode === 'edit') bodyRef.current?.focus();
            else e.currentTarget.blur();
          }
        }}
      />
      <div className="note-stamps meta">
        <span>Created {fmtStamp(note.createdAt, timeZone, hour12)}</span>
        <span>Updated {fmtStamp(note.updatedAt, timeZone, hour12)}</span>
      </div>

      <div className="note-bar">
        <div className="note-tools" role="toolbar" aria-label="Formatting">
          {/* mousedown is cancelled so the textarea keeps its selection */}
          <IconButton label="Bold (⌘B)" plain sm disabled={!tools} onMouseDown={(e) => e.preventDefault()} onClick={() => wrap('**')}><Bold /></IconButton>
          <IconButton label="Italic (⌘I)" plain sm disabled={!tools} onMouseDown={(e) => e.preventDefault()} onClick={() => wrap('*')}><Italic /></IconButton>
          <span className="note-tools-sep" aria-hidden="true" />
          <IconButton label="Heading" plain sm disabled={!tools} onMouseDown={(e) => e.preventDefault()} onClick={() => block('heading')}><Heading /></IconButton>
          <IconButton label="Bullet list" plain sm disabled={!tools} onMouseDown={(e) => e.preventDefault()} onClick={() => block('bullet')}><List /></IconButton>
          <IconButton label="Checklist" plain sm disabled={!tools} onMouseDown={(e) => e.preventDefault()} onClick={() => block('check')}><ListChecks /></IconButton>
        </div>
        <div className="seg note-mode" role="radiogroup" aria-label="Editor mode">
          <button type="button" role="radio" aria-checked={mode === 'edit'} data-testid="note-mode-edit" onClick={() => setMode('edit')}>Edit</button>
          <button type="button" role="radio" aria-checked={mode === 'read'} data-testid="note-mode-read" onClick={() => setMode('read')}>Read</button>
        </div>
      </div>

      {mode === 'edit' ? (
        <textarea
          ref={bodyRef}
          className="note-body scroll-y"
          data-testid="note-body"
          aria-label="Note text"
          placeholder="Write anything. Use the toolbar for headings, lists and checklists."
          maxLength={200000}
          value={body}
          spellCheck
          onChange={(e) => edit({ body: e.target.value })}
          onBlur={flush}
          onKeyDown={onBodyKey}
        />
      ) : (
        <ReadView body={body} onToggle={toggleLine} onEmptyClick={() => setMode('edit')} />
      )}
    </section>
  );
}
