// Card 2 — Clear your head: one thought per line → sorted into the plan and The List.
import { ArrowRight, Mic, Sparkles, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { addParsedBatch, undoOps, updateSettings } from '../../data/actions';
import { openEditor, useNow, useSettings } from '../../data/hooks';
import { toast } from '../../data/toast';
import { describeParsed, parseDraft, parseLine, type ParseContext, type ParsedItem } from '../../domain/parser';
import type { Op } from '../../domain/types';
import { Modal, Popover } from '../../ui/overlays';
import { Button, Card, IconButton, cx } from '../../ui/primitives';

const EXAMPLES = ['call Mom sat 10am', 'walk every day 6pm', 'buy flowers', 'team call thu 11am for 45 min'];

// ───────────── on-device voice ─────────────

type VoiceState = 'idle' | 'checking' | 'listening' | 'denied' | 'unavailable' | 'downloadable' | 'error';

interface SRLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function speechCtor(): (new () => SRLike) & { available?: (o: object) => Promise<string>; install?: (o: object) => Promise<boolean> } | null {
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Only "yes" when the browser confirms recognition can run fully on this device. */
async function localSpeech(): Promise<'yes' | 'downloadable' | 'no'> {
  const SR = speechCtor();
  if (!SR || typeof SR.available !== 'function') return 'no';
  try {
    const r = await SR.available({ langs: ['en-US'], processLocally: true });
    if (r === 'available') return 'yes';
    if (r === 'downloadable' || r === 'downloading') return 'downloadable';
    return 'no';
  } catch {
    return 'no';
  }
}

function useVoice(onText: (line: string) => void) {
  const [state, setState] = useState<VoiceState>('idle');
  const [interim, setInterim] = useState('');
  const rec = useRef<SRLike | null>(null);
  const captured = useRef<string[]>([]);
  const cancelled = useRef(false);

  const begin = () => {
    const SR = speechCtor();
    if (!SR) return setState('unavailable');
    const r = new SR();
    r.lang = 'en-US';
    r.continuous = true;
    r.interimResults = true;
    r.processLocally = true; // never fall back to a network recognizer
    captured.current = [];
    cancelled.current = false;
    r.onresult = (e: any) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          const line = String(res[0].transcript).trim();
          if (line) {
            captured.current.push(line);
            onText(line);
          }
        } else live += res[0].transcript;
      }
      setInterim(live);
    };
    r.onerror = (e: any) => {
      const code = e?.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') setState('denied');
      else if (code === 'language-not-supported') setState('unavailable');
      else if (code !== 'aborted' && code !== 'no-speech') setState('error');
    };
    r.onend = () => {
      rec.current = null;
      setInterim('');
      setState((s) => (s === 'listening' ? 'idle' : s));
    };
    try {
      r.start();
      rec.current = r;
      setState('listening');
    } catch {
      setState('error');
    }
  };

  const start = async () => {
    setState('checking');
    const avail = await localSpeech();
    if (avail === 'yes') begin();
    else setState(avail === 'downloadable' ? 'downloadable' : 'unavailable');
  };

  const install = async () => {
    const SR = speechCtor();
    setState('checking');
    try {
      const ok = await SR?.install?.({ langs: ['en-US'], processLocally: true });
      if (ok) begin();
      else setState('unavailable');
    } catch {
      setState('unavailable');
    }
  };

  const stop = () => rec.current?.stop();
  const cancel = () => {
    cancelled.current = true;
    rec.current?.abort();
    setState('idle');
    return captured.current;
  };
  useEffect(() => () => rec.current?.abort(), []);
  return { state, interim, start, stop, cancel, install, reset: () => setState('idle') };
}

// ───────────── review dialog (ambiguous input) ─────────────

interface ReviewRow {
  raw: string;
  item: ParsedItem;
}

function Review({ rows: initial, ctx, onCancel, onConfirm }: { rows: ReviewRow[]; ctx: ParseContext; onCancel: () => void; onConfirm: (items: ParsedItem[]) => void }) {
  const { hour12 } = useSettings();
  const [rows, setRows] = useState(initial);
  const set = (i: number, row: ReviewRow) => setRows(rows.map((r, j) => (j === i ? row : r)));
  const open = rows.filter((r) => r.item.issues.length).length;
  return (
    <Modal
      title="Check before sorting"
      size="wide"
      onClose={onCancel}
      footer={
        <>
          <span className="hint">{open ? `${open} line${open === 1 ? '' : 's'} still need${open === 1 ? 's' : ''} an answer.` : 'All clear.'}</span>
          <span className="spacer" />
          <Button variant="ghost" onClick={onCancel}>Back to editing</Button>
          <Button variant="primary" disabled={open > 0} data-testid="review-confirm" onClick={() => onConfirm(rows.map((r) => r.item).filter((it) => it.title.trim()))}>Sort {rows.length}</Button>
        </>
      }
    >
      <div data-testid="review">
        {rows.map((row, i) => (
          <div className="review-row" key={i} data-testid="review-row">
            <input
              className="input sm"
              aria-label={`Line ${i + 1}`}
              value={row.raw}
              onChange={(e) => set(i, { raw: e.target.value, item: parseLine(e.target.value, ctx) })}
            />
            <div className="review-dest">
              <b>{row.item.title || '—'}</b>
              <ArrowRight size={13} />
              <span className="to" data-testid="review-dest">{describeParsed(row.item, ctx.today, hour12)}</span>
            </div>
            {row.item.issues.map((issue, k) => (
              <div className="issue" key={k} role="alert" data-testid="review-issue">
                <span>{issue.message}</span>
                {issue.choices?.map((c) => (
                  <Button key={c.label} sm onClick={() => set(i, { raw: row.raw, item: { ...row.item, ...c.patch, issues: row.item.issues.filter((x) => x !== issue) } })}>{c.label}</Button>
                ))}
                <Button sm variant="ghost" data-testid="review-keep" onClick={() => set(i, { raw: row.raw, item: { ...row.item, title: row.raw.trim() ? row.raw.trim()[0].toUpperCase() + row.raw.trim().slice(1) : row.item.title, date: null, time: null, durationMin: null, rrule: null, issues: [] } })}>
                  Keep in The List as typed
                </Button>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ───────────── card ─────────────

interface SortedState {
  rows: Array<{ id: string; occ: string; title: string; dest: string }>;
  inverse: Op[];
}

export function CaptureCard() {
  const settings = useSettings();
  const now = useNow();
  const [draft, setDraft] = useState(settings.captureDraft);
  const saved = useRef(settings.captureDraft);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const area = useRef<HTMLTextAreaElement>(null);
  const [review, setReview] = useState<ReviewRow[] | null>(null);
  const [sorted, setSorted] = useState<SortedState | null>(null);
  const [micEl, setMicEl] = useState<HTMLElement | null>(null);

  const ctx: ParseContext = { today: now.date, nowMinutes: now.minutes, mode: 'capture', weekStart: settings.weekStart };

  // adopt changes made elsewhere (undo, another tab)
  useEffect(() => {
    if (settings.captureDraft !== saved.current) {
      saved.current = settings.captureDraft;
      setDraft(settings.captureDraft);
    }
  }, [settings.captureDraft]);

  const persist = (text: string) => {
    if (text === saved.current) return;
    saved.current = text;
    updateSettings({ captureDraft: text });
  };
  // keep the unsorted draft across navigation and restarts
  useEffect(() => {
    const t = setTimeout(() => persist(draft), 500);
    return () => clearTimeout(t);
  }, [draft]);
  useEffect(() => () => persist(draftRef.current), []);

  const appendLine = (line: string) => {
    setSorted(null);
    setDraft((d) => (d.trim() ? `${d.replace(/\s+$/, '')}\n${line}` : line));
  };
  const voice = useVoice(appendLine);

  const commit = (items: ParsedItem[]) => {
    if (!items.length) return;
    persist(draftRef.current);
    const res = addParsedBatch(items, { captureDraft: '' });
    if (!res) return; // duplicate submit
    saved.current = '';
    setDraft('');
    setReview(null);
    const rows = items.map((it, i) => ({ id: res.ids[i], occ: it.rrule && it.date ? it.date : 'once', title: it.title, dest: describeParsed(it, now.date, settings.hour12) }));
    setSorted({ rows, inverse: res.inverse });
    const listed = items.filter((i) => !i.date).length;
    const planned = items.length - listed;
    toast(`Sorted ${items.length}: ${planned} scheduled, ${listed} to The List`, {
      actionLabel: 'Undo',
      action: () => {
        undoOps(res.inverse);
        setSorted(null);
      },
    });
  };

  const sortIt = () => {
    const items = parseDraft(draft, ctx);
    if (!items.length) {
      area.current?.focus();
      return;
    }
    if (items.some((i) => i.issues.length)) setReview(items.map((item) => ({ raw: item.raw, item })));
    else commit(items);
  };

  const onMic = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (voice.state === 'listening') {
      voice.stop();
      return;
    }
    setMicEl(e.currentTarget);
    void voice.start();
  };
  const closeMic = () => {
    setMicEl(null);
    if (voice.state !== 'listening') voice.reset();
  };

  return (
    <Card className="c-capture" index={1} icon={<Sparkles />} title="Clear your head" meta="one thought per line">
      <div className="capture-area">
        {sorted ? (
          <div className="sorted scroll-y" data-testid="sorted">
            {sorted.rows.map((r) => (
              <button type="button" key={r.id} className="sorted-row" onClick={() => openEditor({ kind: 'occurrence', occ: { taskId: r.id, occ: r.occ } })} aria-label={`${r.title}: ${r.dest}. Edit`}>
                <b>{r.title}</b>
                <span className="meta">{r.dest}</span>
              </button>
            ))}
          </div>
        ) : (
          <textarea
            ref={area}
            className="textarea scroll-y"
            data-testid="capture-input"
            aria-label="Clear your head. One thought per line"
            placeholder={'dentist tue 4pm\ngym every mon wed fri 7am\nbuy flowers'}
            value={draft}
            maxLength={20000}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => persist(draft)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                sortIt();
              }
            }}
          />
        )}
      </div>
      <div className="capture-foot">
        <IconButton label={voice.state === 'listening' ? 'Stop listening' : 'Speak (on-device)'} className={cx('mic', voice.state === 'listening' && 'listening')} data-testid="capture-mic" onClick={onMic}>
          {voice.state === 'listening' ? <Square /> : <Mic />}
        </IconButton>
        {sorted ? (
          <>
            <span className="hint" style={{ flex: 1 }}>Tap a line to correct it.</span>
            <Button sm variant="ghost" data-testid="sorted-undo" onClick={() => { undoOps(sorted.inverse); setSorted(null); }}>Undo</Button>
            <Button sm data-testid="sorted-done" onClick={() => { setSorted(null); requestAnimationFrame(() => area.current?.focus()); }}>Done</Button>
          </>
        ) : (
          <>
            <div className="capture-chips">
              {EXAMPLES.map((ex) => (
                <button type="button" key={ex} className="chip" onClick={() => appendLine(ex)} aria-label={`Add example: ${ex}`}>{ex}</button>
              ))}
            </div>
            <Button variant="primary" data-testid="sort-it" onClick={sortIt}>Sort it <ArrowRight /></Button>
          </>
        )}
      </div>

      <Popover anchorEl={micEl} onClose={closeMic}>
        <div className="voice-pop" data-testid="voice-pop" role="status">
          {voice.state === 'checking' && <span>Checking for on-device speech recognition…</span>}
          {voice.state === 'listening' && (
            <>
              <b>Listening on this device…</b>
              <span className="muted">{voice.interim || 'Say one thought, pause, then the next. Each becomes a line you can edit.'}</span>
              <div style={{ display: 'flex', gap: '.5rem' }}>
                <Button sm variant="primary" onClick={() => { voice.stop(); setMicEl(null); }}>Stop</Button>
                <Button sm variant="ghost" onClick={() => {
                  const lines = voice.cancel();
                  if (lines.length) setDraft((d) => d.split('\n').filter((l, i, arr) => !(i >= arr.length - lines.length && lines.includes(l.trim()))).join('\n'));
                  setMicEl(null);
                }}>Cancel</Button>
              </div>
            </>
          )}
          {voice.state === 'idle' && <span>Stopped. Your words are in the box, ready to edit.</span>}
          {voice.state === 'denied' && (
            <>
              <b>Microphone access was denied.</b>
              <span className="muted">Allow the microphone for this page in Chrome’s site settings, or use your Mac’s dictation: click in the box, then press the 🎤 key (or Fn twice).</span>
            </>
          )}
          {voice.state === 'downloadable' && (
            <>
              <b>On-device recognition needs a one-time download.</b>
              <span className="muted">Chrome can fetch its English speech model once; after that, nothing you say leaves this Mac.</span>
              <div style={{ display: 'flex', gap: '.5rem' }}>
                <Button sm variant="primary" onClick={() => void voice.install()}>Download and start</Button>
                <Button sm variant="ghost" onClick={closeMic}>Not now</Button>
              </div>
            </>
          )}
          {(voice.state === 'unavailable' || voice.state === 'error') && (
            <>
              <b>{voice.state === 'error' ? 'Voice capture stopped unexpectedly.' : 'On-device voice isn’t available in this browser.'}</b>
              <span className="muted">
                This planner never sends audio to a transcription service. Use your Mac’s own dictation instead: click in the box, then press the 🎤 key (or Fn twice), or choose Edit › Start Dictation.
              </span>
              <Button sm onClick={() => { closeMic(); setSorted(null); requestAnimationFrame(() => area.current?.focus()); }}>Put the cursor in the box</Button>
            </>
          )}
        </div>
      </Popover>

      {review && <Review rows={review} ctx={ctx} onCancel={() => setReview(null)} onConfirm={commit} />}
    </Card>
  );
}
