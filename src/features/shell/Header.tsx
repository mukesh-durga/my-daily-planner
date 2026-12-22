// Slim one-row header: brand, segmented navigation with a sliding white pill, live clock, palette.
import { CalendarDays, FileText, Palette, Sun, Target, User } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { setView, useNow, useSettings, useStoreState, useView, type Tab } from '../../data/hooks';
import { fmtClock, fmtDayShort } from '../../domain/dates';
import { suggestedPlanningYear } from '../../domain/stats';
import { IconButton } from '../../ui/primitives';

export function Sparkle() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.5c.8 5.3 3.4 8 8.7 8.7v1.6c-5.3.8-8 3.4-8.7 8.7-.8-5.3-3.4-8-8.7-8.7v-1.6c5.3-.8 8-3.4 8.7-8.7z" />
    </svg>
  );
}

export function Header() {
  const view = useView();
  const now = useNow();
  const settings = useSettings();
  const { save, saveError } = useStoreState();
  const year = settings.planningYear ?? suggestedPlanningYear(now.date);
  const tabs: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'today', label: 'Today', icon: <Sun /> },
    { id: 'week', label: 'Week', icon: <CalendarDays /> },
    { id: 'year', label: String(year), icon: <Target /> },
    { id: 'notes', label: 'Notes', icon: <FileText /> },
    { id: 'me', label: 'Me', icon: <User /> },
  ];
  const navRef = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const el = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (el) setPill({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    nav.querySelectorAll('button').forEach((b) => ro.observe(b));
    document.fonts?.ready.then(measure).catch(() => {});
    return () => ro.disconnect();
  }, [view.tab, year]);

  return (
    <header className="header">
      <div className="brand">
        <span className="brand-mark"><Sparkle /></span>
        <span className="brand-name">MY DAILY PLANNER</span>
      </div>
      <nav className="nav" ref={navRef} aria-label="Sections">
        {pill && <span className="nav-pill" style={{ width: pill.w, transform: `translateX(${pill.x}px)` }} aria-hidden="true" />}
        {tabs.map((t) => (
          <button key={t.id} type="button" data-tab={t.id} aria-current={view.tab === t.id ? 'page' : undefined} onClick={() => setView({ tab: t.id })}>
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <div className="header-right">
        <span className={`save-dot ${save === 'error' ? 'error' : save === 'saving' ? 'saving' : ''}`} role="status" aria-label={save === 'error' ? `Not saved: ${saveError}` : save === 'saving' ? 'Saving' : 'All changes saved'} data-tip={save === 'error' ? 'Not saved' : save === 'saving' ? 'Saving…' : 'Saved'} data-tip-pos="below" />
        <div className="clock" aria-label={`${fmtClock(now.time, settings.hour12)}, ${fmtDayShort(now.date)}`}>
          <b>{fmtClock(now.time, settings.hour12)}</b>
          <span>{fmtDayShort(now.date)}</span>
        </div>
        <IconButton label="Colors and theme" tip="below" onClick={() => setView({ themeOpen: true })}><Palette /></IconButton>
      </div>
    </header>
  );
}
