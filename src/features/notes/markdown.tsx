// Lightweight markdown for notes: textarea editing helpers and a safe read view.
// Nothing here ever produces HTML strings — the read view builds React elements,
// so anything that looks like markup is shown literally.
import { Fragment, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';

// ───────────── textarea edits ─────────────

/** Replace [from, to) with `insert`, then select [selStart, selEnd). */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
  selStart: number;
  selEnd: number;
}

const BLOCK_PREFIX = /^(\s*)(#{1,3} |- \[[ xX]\] |[-*] |\d+\. )?/;

function lineStartOf(value: string, pos: number): number {
  return value.lastIndexOf('\n', pos - 1) + 1;
}

function lineEndOf(value: string, pos: number): number {
  const i = value.indexOf('\n', pos);
  return i === -1 ? value.length : i;
}

/** Wrap the selection in an inline marker (`**` or `*`), or unwrap it if already wrapped. */
export function wrapEdit(value: string, s: number, e: number, marker: '**' | '*'): TextEdit {
  const m = marker.length;
  const sel = value.slice(s, e);
  const before = value.slice(Math.max(0, s - 3), s);
  const after = value.slice(e, e + 3);
  const lead = /\**$/.exec(before)![0].length;
  const trail = /^\**/.exec(after)![0].length;
  // bold is present with 2 or 3 stars around, italic with 1 or 3
  const wrappedOutside = marker === '**' ? lead >= 2 && trail >= 2 : (lead === 1 || lead === 3) && (trail === 1 || trail === 3);
  if (wrappedOutside) {
    return { from: s - m, to: e + m, insert: sel, selStart: s - m, selEnd: e - m };
  }
  if (sel.length >= m * 2 + 1 && sel.startsWith(marker) && sel.endsWith(marker) && (marker === '**' || !sel.startsWith('**') || sel.startsWith('***'))) {
    const inner = sel.slice(m, sel.length - m);
    return { from: s, to: e, insert: inner, selStart: s, selEnd: s + inner.length };
  }
  // keep surrounding whitespace outside the markers so the result still renders
  const core = sel.trim();
  if (sel && core) {
    const padL = sel.length - sel.trimStart().length;
    const padR = sel.length - sel.trimEnd().length;
    const insert = sel.slice(0, padL) + marker + core + marker + sel.slice(sel.length - padR);
    return { from: s, to: e, insert, selStart: s + padL + m, selEnd: s + padL + m + core.length };
  }
  return { from: s, to: e, insert: marker + sel + marker, selStart: s + m, selEnd: e + m };
}

export type BlockKind = 'heading' | 'bullet' | 'check';

function kindOf(prefix: string | undefined): BlockKind | null {
  if (!prefix) return null;
  if (prefix.startsWith('#')) return 'heading';
  if (prefix.startsWith('- [')) return 'check';
  if (prefix === '- ' || prefix === '* ') return 'bullet';
  return null;
}

/** Toggle a block prefix on every line touched by the selection. Heading cycles # → ## → none. */
export function prefixEdit(value: string, s: number, e: number, kind: BlockKind): TextEdit {
  const from = lineStartOf(value, s);
  const to = lineEndOf(value, e > s && value[e - 1] === '\n' ? e - 1 : e);
  const lines = value.slice(from, to).split('\n');
  const parsed = lines.map((line) => {
    const m = BLOCK_PREFIX.exec(line)!;
    return { indent: m[1], prefix: m[2] as string | undefined, rest: line.slice(m[0].length) };
  });
  const filled = parsed.filter((p) => p.rest.trim() || p.prefix || lines.length === 1);
  const allSame = filled.length > 0 && filled.every((p) => kindOf(p.prefix) === kind);
  let caretDelta = 0;
  const out = parsed.map((p, i) => {
    if (lines.length > 1 && !p.rest.trim() && !p.prefix) return lines[i];
    let next: string;
    if (kind === 'heading') next = !allSame ? '# ' : p.prefix === '# ' ? '## ' : '';
    else if (kind === 'bullet') next = allSame ? '' : '- ';
    else next = allSame ? '' : '- [ ] ';
    if (i === 0) caretDelta = next.length - (p.prefix?.length ?? 0);
    return p.indent + next + p.rest;
  });
  const insert = out.join('\n');
  if (s === e) {
    const caret = Math.max(from, Math.min(from + insert.length, s + caretDelta));
    return { from, to, insert, selStart: caret, selEnd: caret };
  }
  return { from, to, insert, selStart: from, selEnd: from + insert.length };
}

/** Enter inside a list item continues the list; Enter on an empty item ends it. Null = default behaviour. */
export function continueListEdit(value: string, s: number, e: number): TextEdit | null {
  if (s !== e) return null;
  const from = lineStartOf(value, s);
  const to = lineEndOf(value, s);
  const line = value.slice(from, to);
  const m = /^(\s*)(- \[[ xX]\] |[-*] |(\d+)\. )/.exec(line);
  if (!m || s - from < m[0].length) return null;
  if (!line.slice(m[0].length).trim()) {
    // empty item: drop the marker and leave a plain line
    return { from, to, insert: '', selStart: from, selEnd: from };
  }
  let marker = m[2];
  if (marker.startsWith('- [')) marker = '- [ ] ';
  else if (m[3]) marker = `${+m[3] + 1}. `;
  const insert = `\n${m[1]}${marker}`;
  return { from: s, to: s, insert, selStart: s + insert.length, selEnd: s + insert.length };
}

/**
 * Apply an edit to a live textarea. Goes through the browser's own editing
 * pipeline where possible so native undo/redo keeps working; returns the new value.
 */
export function applyEdit(ta: HTMLTextAreaElement, edit: TextEdit): string {
  ta.focus();
  if (edit.from !== edit.to || edit.insert !== '') {
    ta.setSelectionRange(edit.from, edit.to);
    let ok = false;
    try {
      ok = edit.insert === '' ? document.execCommand('delete') : document.execCommand('insertText', false, edit.insert);
    } catch {
      ok = false;
    }
    if (!ok) ta.setRangeText(edit.insert, edit.from, edit.to, 'end');
  }
  ta.setSelectionRange(edit.selStart, edit.selEnd);
  return ta.value;
}

/** Flip the checkbox on one line of a note body. */
export function toggleCheckLine(body: string, lineIndex: number): string {
  const lines = body.split('\n');
  const line = lines[lineIndex];
  if (line === undefined) return body;
  const m = /^(\s*- \[)([ xX])(\])/.exec(line);
  if (!m) return body;
  lines[lineIndex] = m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3] + line.slice(m[0].length);
  return lines.join('\n');
}

/** First meaningful line of a body with markdown markers removed, for list previews. */
export function previewOf(body: string): string {
  for (const raw of body.split('\n')) {
    const line = raw.replace(/^\s*(#{1,3} |- \[[ xX]\] |[-*] )/, '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/\*([^*\n]+)\*/g, '$1').trim();
    if (line) return line.slice(0, 160);
  }
  return '';
}

// ───────────── auto-growing textarea ─────────────

export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  };
  useLayoutEffect(fit);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== w) {
        w = el.clientWidth;
        fit();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  void value;
}

// ───────────── read view ─────────────

const INLINE = /(\*\*(?=\S)[^*\n]+?\*\*|\*(?=[^\s*])[^*\n]+?\*)/g;

function inline(text: string): ReactNode {
  const pieces = text.split(INLINE);
  if (pieces.length === 1) return text;
  return pieces.map((p, i) => {
    if (i % 2 === 0) return p ? <Fragment key={i}>{p}</Fragment> : null;
    if (p.startsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    return <em key={i}>{p.slice(1, -1)}</em>;
  });
}

type Block =
  | { kind: 'h'; level: 1 | 2 | 3; text: string; key: number }
  | { kind: 'p'; lines: string[]; key: number }
  | { kind: 'gap'; key: number }
  | { kind: 'list'; items: Array<{ line: number; text: string; checked: boolean | null; indent: number }>; key: number };

function parseBlocks(body: string): Block[] {
  const blocks: Block[] = [];
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((line, i) => {
    if (!line.trim()) {
      // every blank line stays visible as one line of space
      if (blocks.length) blocks.push({ kind: 'gap', key: i });
      return;
    }
    const last = blocks[blocks.length - 1];
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) {
      blocks.push({ kind: 'h', level: h[1].length as 1 | 2 | 3, text: h[2], key: i });
      return;
    }
    const c = /^(\s*)- \[([ xX])\] ?(.*)$/.exec(line);
    const b = c ? null : /^(\s*)[-*] (.*)$/.exec(line);
    if (c || b) {
      const item = c
        ? { line: i, text: c[3], checked: c[2] !== ' ', indent: Math.min(4, Math.floor(c[1].replace(/\t/g, '  ').length / 2)) }
        : { line: i, text: b![2], checked: null, indent: Math.min(4, Math.floor(b![1].replace(/\t/g, '  ').length / 2)) };
      if (last?.kind === 'list') last.items.push(item);
      else blocks.push({ kind: 'list', items: [item], key: i });
      return;
    }
    if (last?.kind === 'p') last.lines.push(line);
    else blocks.push({ kind: 'p', lines: [line], key: i });
  });
  while (blocks.length && blocks[blocks.length - 1].kind === 'gap') blocks.pop();
  return blocks;
}

interface ReadViewProps {
  body: string;
  /** line index (0-based, split on \n) of the checklist row that was toggled */
  onToggle: (lineIndex: number) => void;
  onEmptyClick?: () => void;
}

export function ReadView({ body, onToggle, onEmptyClick }: ReadViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const blocks = parseBlocks(body);
  return (
    <div ref={ref} className="note-read scroll-y" data-testid="note-read" tabIndex={0} aria-label="Note text">
      {blocks.length === 0 && (
        <p className="note-read-empty">
          Nothing written yet.{' '}
          {onEmptyClick && <button type="button" className="note-link" onClick={onEmptyClick}>Start writing</button>}
        </p>
      )}
      {blocks.map((b) => {
        if (b.kind === 'gap') return <div key={b.key} className="md-gap" aria-hidden="true" />;
        if (b.kind === 'h') {
          const Tag = b.level === 1 ? 'h3' : b.level === 2 ? 'h4' : 'h5';
          return <Tag key={b.key} className={`md-h md-h${b.level}`}>{inline(b.text)}</Tag>;
        }
        if (b.kind === 'p') return <p key={b.key} className="md-p">{inline(b.lines.join('\n'))}</p>;
        return (
          <ul key={b.key} className="md-list">
            {b.items.map((it) =>
              it.checked === null ? (
                <li key={it.line} className="md-bullet" style={{ marginLeft: `${it.indent * 1.3}rem` }}>
                  <span>{inline(it.text)}</span>
                </li>
              ) : (
                <li key={it.line} className={it.checked ? 'md-check done' : 'md-check'} style={{ marginLeft: `${it.indent * 1.3}rem` }}>
                  <label>
                    <input type="checkbox" checked={it.checked} onChange={() => onToggle(it.line)} />
                    <span>{inline(it.text)}</span>
                  </label>
                </li>
              ),
            )}
          </ul>
        );
      })}
    </div>
  );
}
