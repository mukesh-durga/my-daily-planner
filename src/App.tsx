import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { useEffect } from 'react';
import { getStore } from './data/actions';
import { useSettings, useStoreState, useView } from './data/hooks';
import { resolveTheme, applyTheme } from './domain/themes';
import { Header } from './features/shell/Header';
import { downloadBackup } from './features/me/backupIO';
import { MeView } from './features/me/MeView';
import { NotesView } from './features/notes/NotesView';
import { Setup } from './features/setup/Setup';
import { TaskEditor } from './features/tasks/TaskEditor';
import { ThemeEditor } from './features/theme/ThemeEditor';
import { TodayView } from './features/today/TodayView';
import { WeekView } from './features/week/WeekView';
import { YearView } from './features/year/YearView';
import { DialogHost, MenuHost, Toasts } from './ui/overlays';
import { Button } from './ui/primitives';

function useThemeAndMotion() {
  const s = useSettings();
  useEffect(() => {
    applyTheme(resolveTheme(s.themePreset, s.themeOverrides));
  }, [s.themePreset, s.themeOverrides]);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('reduce-motion', s.motion === 'reduced');
    root.classList.toggle('full-motion', s.motion === 'full');
  }, [s.motion]);
}

function Fatal({ message }: { message: string }) {
  return (
    <div className="fatal">
      <div className="card warm" role="alert">
        <div className="card-head"><span className="tile"><AlertTriangle /></span><h2 className="label">Storage unavailable</h2></div>
        <p style={{ fontSize: '1.1rem', fontWeight: 600 }}>The planner can’t save right now, so it has not opened.</p>
        <p className="hint">{message}</p>
        <p className="hint">
          Nothing was changed or deleted. If you are using the portable file, check that this is a normal (not private) Chrome window and that site data is allowed for files.
          If you are using the local server, start it again with “Start Planner.command”.
        </p>
        <div style={{ display: 'flex', gap: '.6rem' }}>
          <Button variant="primary" onClick={() => location.reload()}><RefreshCw />Try again</Button>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const state = useStoreState();
  const view = useView();
  const settings = useSettings();
  useThemeAndMotion();

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const store = getStore();
      if (store.hasPending()) {
        void store.flush();
        e.preventDefault();
      }
    };
    const onHide = () => void getStore().flush();
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onHide);
    };
  }, []);

  if (state.status === 'loading') return <div className="backdrop" />;
  if (state.status === 'fatal') return (<><div className="backdrop" /><Fatal message={state.fatal ?? 'Unknown error'} /></>);

  return (
    <>
      <div className="backdrop" />
      <div className="dots" />
      <div className="app" data-tab={view.tab}>
        <Header />
        {state.save === 'error' && (
          <div className="banner error" role="alert">
            <AlertTriangle />
            <span>
              <b>Not saved.</b> Your latest changes are only in this window ({state.pending} pending). {state.saveError} Keep this tab open, retry, or download a backup now.
            </span>
            <Button sm onClick={() => void getStore().retry()}><RefreshCw />Retry</Button>
            <Button sm onClick={() => downloadBackup()}><Download />Download backup</Button>
          </div>
        )}
        <main key={view.tab} className="view">
          {view.tab === 'today' && <TodayView />}
          {view.tab === 'week' && <WeekView />}
          {view.tab === 'year' && <YearView />}
          {view.tab === 'notes' && <NotesView />}
          {view.tab === 'me' && <MeView />}
        </main>
      </div>
      {view.editor && <TaskEditor key={JSON.stringify(view.editor)} target={view.editor} />}
      {view.themeOpen && <ThemeEditor />}
      {!settings.onboardingDone && <Setup />}
      <DialogHost />
      <MenuHost />
      <Toasts />
    </>
  );
}
