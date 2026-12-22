// Cards 5, 6, 7, 9 — Water, Sleep, Move, Reading.
import { BookOpen, BookPlus, Check as CheckIcon, Droplet, Footprints, Minus, Moon, Pencil, Plus, Repeat2 } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { addBook, addMove, addPages, addWater, finishBook, setCurrentBook, setPages, setSleep, setTarget, undoMove, updateBook } from '../../data/actions';
import { openDay, useDb } from '../../data/hooks';
import { toast, toastError } from '../../data/toast';
import { fmtDayShort } from '../../domain/dates';
import { bookPages, moveEntriesOn, moveOn, pagesOn, sleepMean, sleepOn, sleepWeek, targetFor, waterOn } from '../../domain/stats';
import type { TargetKind } from '../../domain/types';
import { Bar, Ring } from '../../ui/charts';
import { openMenu, promptDialog, type MenuItem } from '../../ui/overlays';
import { Button, Card, Empty, IconButton, cx } from '../../ui/primitives';
import type { DayProps } from './TodayView';

async function editTarget(kind: TargetKind, label: string, unit: string, current: number, min: number, max: number) {
  const v = await promptDialog({ title: `${label} goal`, label: `Daily goal (${unit})`, initial: String(current), inputType: 'number', confirmLabel: 'Save', message: 'Applies from today. Earlier days keep the goal they had.' });
  if (v === null) return;
  const n = parseFloat(v);
  if (!Number.isFinite(n) || n < min || n > max) return void toastError(`Enter a number between ${min} and ${max}.`);
  setTarget(kind, n, true);
}

// ───────────── Water ─────────────

function Glass({ fill, onClick, label }: { fill: number; onClick: () => void; label: string }) {
  const id = useId().replace(/:/g, '');
  const f = Math.max(0, Math.min(1, fill));
  // glass interior spans y 6 → 94 (88 units); the liquid rect slides down as it empties
  return (
    <button type="button" className="glass" onClick={onClick} aria-label={label} data-testid="water-glass">
      <svg viewBox="0 0 80 100" width="100%" height="100%" aria-hidden="true">
        <defs>
          <clipPath id={`g${id}`}><path d="M8 5 h64 l-6.5 85 a6 6 0 0 1 -6 5.5 h-39 a6 6 0 0 1 -6 -5.5 z" /></clipPath>
          <linearGradient id={`l${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--chart)" stopOpacity=".78" />
            <stop offset="1" stopColor="var(--chart)" />
          </linearGradient>
        </defs>
        <path d="M8 5 h64 l-6.5 85 a6 6 0 0 1 -6 5.5 h-39 a6 6 0 0 1 -6 -5.5 z" fill="rgb(var(--text-rgb) / .05)" />
        <g clipPath={`url(#g${id})`}>
          <g className="liquid" style={{ transform: `translateY(${(1 - f) * 90}px)` }}>
            <rect x="0" y="5" width="80" height="96" fill={`url(#l${id})`} />
            <rect x="0" y="5" width="80" height="3.2" fill="rgb(255 255 255 / .28)" />
          </g>
          <rect x="17" y="12" width="3.4" height="76" rx="1.7" fill="rgb(255 255 255 / .2)" />
        </g>
        <path className="glass-outline" d="M8 5 h64 l-6.5 85 a6 6 0 0 1 -6 5.5 h-39 a6 6 0 0 1 -6 -5.5 z" fill="none" strokeWidth="2" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function Drop({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 12 14" className={on ? 'on' : undefined} aria-hidden="true">
      <path d="M6 .8C4 3.6 1.6 6.2 1.6 8.9a4.4 4.4 0 0 0 8.8 0C10.4 6.2 8 3.6 6 .8z" fill="currentColor" />
    </svg>
  );
}

export function WaterCard({ date }: DayProps) {
  const db = useDb();
  const count = waterOn(db, date);
  const target = targetFor(db, 'water', date);
  return (
    <Card className="c-water" index={4} icon={<Droplet />} title="Water">
      <div className="water">
        <Glass fill={count / target.value} onClick={() => addWater(date, 1)} label={`Water glass, ${count} of ${target.value}. Tap to add one`} />
        <div className="water-side">
          <div className="figure" aria-label={`${count} of ${target.value} glasses`}>
            <span data-testid="water-count">{count}</span>
            <button type="button" className="unit target-btn" data-testid="water-target" data-tip="Change goal" onClick={() => editTarget('water', 'Water', 'glasses', target.value, 1, 40)}>/{target.value}</button>
          </div>
          <div className="drops" aria-hidden="true">
            {Array.from({ length: Math.max(target.value, Math.min(count, 24)) }, (_, i) => <Drop key={i} on={i < count} />)}
          </div>
          <div className="pm">
            <IconButton label="Remove one glass" data-testid="water-minus" disabled={count === 0} onClick={() => addWater(date, -1)}><Minus /></IconButton>
            <IconButton label="Add one glass" accent data-testid="water-plus" onClick={() => addWater(date, 1)}><Plus /></IconButton>
          </div>
        </div>
      </div>
    </Card>
  );
}

// ───────────── Sleep ─────────────

/** "7.5", "7:45", "7h 45m" → hours */
export function readHours(text: string): number | null {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  let m = /^(\d{1,2})\s*[:h]\s*(\d{1,2})\s*m?$/.exec(s);
  if (m && +m[2] < 60) return +m[1] + +m[2] / 60;
  m = /^(\d{1,2})\s*h$/.exec(s);
  if (m) return +m[1];
  if (/^\d{1,2}(\.\d+)?$/.test(s)) return parseFloat(s);
  return null;
}

export function SleepCard({ date, isToday }: DayProps) {
  const db = useDb();
  const hours = sleepOn(db, date);
  const target = targetFor(db, 'sleep', date);
  const week = useMemo(() => sleepWeek(db, date), [db, date]);
  const mean = sleepMean(week);
  const scale = Math.max(10, target.value + 1, ...week.map((d) => d.hours ?? 0));

  const step = (delta: number) => {
    const base = hours ?? target.value - delta; // first tap lands on the goal
    setSleep(date, Math.max(0, Math.min(24, Math.round((base + delta) * 4) / 4)));
  };
  const exact = async () => {
    const v = await promptDialog({
      title: isToday ? 'Sleep last night' : `Sleep · ${fmtDayShort(date)}`,
      label: 'Hours slept (7.5, 7:45 or 7h 45m)',
      initial: hours === null ? '' : String(hours),
      placeholder: 'Leave empty for “not logged”',
      confirmLabel: 'Save',
    });
    if (v === null) return;
    if (!v.trim()) return setSleep(date, null);
    const h = readHours(v);
    if (h === null || h > 24) return void toastError('That doesn’t look like a number of hours.');
    setSleep(date, h);
  };

  return (
    <Card
      className="c-sleep"
      index={5}
      icon={<Moon />}
      title="Sleep"
      meta={<button type="button" className="target-btn" data-tip={`Goal ${target.value}h · change`} data-testid="sleep-avg" onClick={() => editTarget('sleep', 'Sleep', 'hours', target.value, 1, 16)}>7 night avg {mean === null ? '–' : `${mean.toFixed(1)}h`}</button>}
    >
      <div className="sleep-top">
        <button type="button" className="figure figure-btn" data-testid="sleep-hours" aria-label={hours === null ? 'Sleep not logged. Enter exact time' : `${hours} hours slept. Enter exact time`} onClick={exact}>
          {hours === null ? '–' : String(Math.round(hours * 100) / 100)}
          <small>h</small>
        </button>
        <div className="pm">
          <IconButton label="15 minutes less sleep" data-testid="sleep-minus" onClick={() => step(-0.25)}><Minus /></IconButton>
          <IconButton label="15 minutes more sleep" accent data-testid="sleep-plus" onClick={() => step(0.25)}><Plus /></IconButton>
        </div>
      </div>
      <div className="sleep-bars" role="img" aria-label={`Last seven nights: ${week.map((d) => `${d.label} ${d.hours === null ? 'not logged' : `${d.hours} hours`}`).join(', ')}`}>
        <i className="sleep-goal" style={{ bottom: `calc(1.25rem + (100% - 1.25rem) * ${target.value / scale})` }} />
        {week.map((d) => (
          <button type="button" key={d.date} className={cx('sleep-col', d.date === date && 'today', d.hours === null && 'missing')} data-testid="sleep-bar" data-date={d.date} data-hours={d.hours ?? ''} data-tip={`${fmtDayShort(d.date)} · ${d.hours === null ? 'not logged' : `${d.hours}h`}`} onClick={() => openDay(d.date)} tabIndex={-1} aria-hidden="true">
            <i className="b" style={{ height: `calc((100% - 1.25rem) * ${(d.hours ?? 0) / scale})` }} />
            <span>{d.label}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}

// ───────────── Move ─────────────

export function MoveCard({ date }: DayProps) {
  const db = useDb();
  const total = moveOn(db, date);
  const entries = moveEntriesOn(db, date);
  const target = targetFor(db, 'move', date);
  const custom = async () => {
    const v = await promptDialog({ title: 'Add movement', label: 'Minutes', inputType: 'number', placeholder: '25', confirmLabel: 'Add' });
    if (v === null || !v.trim()) return;
    const n = Math.round(parseFloat(v));
    if (!Number.isFinite(n) || n < 1 || n > 1440) return void toastError('Enter minutes between 1 and 1440.');
    addMove(date, n);
  };
  return (
    <Card className="c-move" index={6} icon={<Footprints />} title="Move" meta={<button type="button" className="target-btn" data-testid="move-target" data-tip="Change goal" onClick={() => editTarget('move', 'Move', 'minutes', target.value, 5, 600)}>goal {target.value} min</button>}>
      <div className="move">
        <Ring value={total / target.value} size="7.3rem" stroke={9} startAngle={0} label={`${total} of ${target.value} minutes moved`}>
          <span className="ring-num" data-testid="move-total">{total}</span>
          <span className="ring-cap">min</span>
        </Ring>
        <div className="move-btns">
          <Button variant="primary" data-testid="move-10" onClick={() => addMove(date, 10)} aria-label="Add 10 minutes"><Plus />10</Button>
          <Button data-testid="move-5" onClick={() => addMove(date, 5)} aria-label="Add 5 minutes"><Plus />5</Button>
          <div className="sub">
            <button type="button" className="linkish" data-testid="move-custom" onClick={custom}>Custom</button>
            <button type="button" className="linkish" data-testid="move-undo" disabled={!entries.length} style={{ opacity: entries.length ? 1 : 0.4 }} onClick={() => undoMove(date)} aria-label={entries.length ? `Undo last addition of ${entries[entries.length - 1].minutes} minutes` : 'Nothing to undo'}>Undo</button>
          </div>
        </div>
      </div>
    </Card>
  );
}

// ───────────── Reading ─────────────

export function ReadingCard({ date }: DayProps) {
  const db = useDb();
  const [title, setTitle] = useState('');
  const bookId = db.settings.main?.currentBookId ?? null;
  const book = bookId ? db.books[bookId] : undefined;
  const pages = pagesOn(db, date);
  const target = targetFor(db, 'read', date);
  const books = Object.values(db.books).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  const newBook = async () => {
    const v = await promptDialog({ title: 'New book', label: 'Title', placeholder: 'What are you reading?', confirmLabel: 'Start reading' });
    if (v && v.trim()) addBook(v);
  };
  const exact = async () => {
    if (!book) return;
    const cur = db.reading[`${book.id}@${date}`]?.pages ?? 0;
    const v = await promptDialog({ title: `Pages of “${book.title}”`, label: `Pages read on ${fmtDayShort(date)}`, initial: String(cur), inputType: 'number', confirmLabel: 'Save' });
    if (v === null) return;
    const n = Math.round(parseFloat(v || '0'));
    if (!Number.isFinite(n) || n < 0 || n > 10000) return void toastError('Enter a page count between 0 and 10000.');
    setPages(date, n, book.id);
  };
  const menu = (): MenuItem[] => [
    ...(book
      ? [
          { label: 'Rename book', icon: <Pencil />, onSelect: async () => { const v = await promptDialog({ title: 'Rename book', label: 'Title', initial: book.title, confirmLabel: 'Save' }); if (v && v.trim()) updateBook(book.id, { title: v.trim() }); } },
          { label: `Finish book (${bookPages(db, book.id)} pages logged)`, icon: <CheckIcon />, onSelect: () => finishBook(book.id) },
          { sep: true as const },
        ]
      : []),
    ...(books.filter((b) => b.id !== bookId).length ? [{ heading: 'Switch to' }] : []),
    ...books.filter((b) => b.id !== bookId).slice(0, 8).map((b) => ({ label: `${b.title}${b.finishedOn ? ' · finished' : ''}`, icon: <Repeat2 />, onSelect: () => setCurrentBook(b.id) })),
    { label: 'New book…', icon: <BookPlus />, onSelect: () => void newBook() },
  ];

  return (
    <Card className="c-reading" index={8} icon={<BookOpen />} title="Reading" meta={<button type="button" className="target-btn" data-testid="read-target" data-tip="Change goal" onClick={() => editTarget('read', 'Reading', 'pages', target.value, 1, 1000)}>goal {target.value}</button>}>
      {!book && pages === 0 ? (
        <Empty
          icon={<BookOpen />}
          title="What are you reading?"
          action={
            <form style={{ display: 'flex', gap: '.5rem', width: '100%', maxWidth: '19rem' }} onSubmit={(e) => { e.preventDefault(); if (title.trim()) { addBook(title); setTitle(''); toast('Book added'); } }}>
              <input className="input sm pill" data-testid="book-input" aria-label="Book title" placeholder="Book title" value={title} onChange={(e) => setTitle(e.target.value)} />
              <Button sm variant="primary" type="submit">Start</Button>
            </form>
          }
          hint={books.length > 0 ? <button type="button" className="linkish" onClick={(e) => openMenu(e, menu())}>or pick an earlier book</button> : undefined}
        />
      ) : (
        <>
          <button type="button" className="book-title" data-testid="book-title" aria-haspopup="menu" aria-label={`Book: ${book?.title ?? 'none'}. Switch or finish`} onClick={(e) => openMenu(e, menu())}>{book?.title ?? 'No current book'}</button>
          <div className="figure reading-fig" aria-label={`${pages} of ${target.value} pages`}>
            <button type="button" className="figure-btn" data-testid="pages-today" onClick={exact} aria-label={`${pages} pages. Enter exact number`}>{pages}</button>
            <span className="unit">/{target.value} pages</span>
          </div>
          <Bar value={pages / target.value} label={`Reading ${pages} of ${target.value} pages`} />
          <div className="reading-foot">
            <IconButton label="One page less" data-testid="pages-minus" disabled={pages === 0} onClick={() => addPages(date, -1)}><Minus /></IconButton>
            <IconButton label="One page more" accent data-testid="pages-plus" onClick={() => addPages(date, 1)}><Plus /></IconButton>
            <button type="button" className="chip" data-testid="pages-plus5" onClick={() => addPages(date, 5)}>+5 pages</button>
          </div>
        </>
      )}
    </Card>
  );
}
