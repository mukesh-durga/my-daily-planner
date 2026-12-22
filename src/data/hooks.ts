// React bindings: store state, the ticking clock and navigation/view state.
import { useMemo, useSyncExternalStore } from 'react';
import { zoned, type ZonedNow } from '../domain/dates';
import type { Occurrence } from '../domain/recurrence';
import type { CivilDate, Db, Settings, WallTime } from '../domain/types';
import { getStore } from './actions';
import { defaultSettings, type StoreState } from './store';
import { toastStore, type Toast } from './toast';

export function useStoreState(): StoreState {
  const s = getStore();
  return useSyncExternalStore(s.subscribe, s.getState, s.getState);
}

export function useDb(): Db {
  return useStoreState().db;
}

const fallbackSettings = defaultSettings(new Date(0), 'UTC');

export function useSettings(): Settings {
  return useDb().settings.main ?? fallbackSettings;
}

// ───────────── clock ─────────────
// Emits once a minute, and immediately when the tab wakes (sleep, midnight, focus).

const tickListeners = new Set<() => void>();
let tickTimer: ReturnType<typeof setTimeout> | null = null;
let tickValue = Math.floor(Date.now() / 60000);

function emitTick() {
  const v = Math.floor(Date.now() / 60000);
  if (v !== tickValue) {
    tickValue = v;
    for (const l of tickListeners) l();
  }
}

function armTick() {
  if (tickTimer) clearTimeout(tickTimer);
  const ms = 60000 - (Date.now() % 60000) + 30;
  tickTimer = setTimeout(() => {
    emitTick();
    armTick();
  }, Math.min(ms, 60030));
}

function subscribeTick(fn: () => void) {
  tickListeners.add(fn);
  if (tickListeners.size === 1) {
    armTick();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onWake);
      window.addEventListener('focus', onWake);
    }
  }
  return () => {
    tickListeners.delete(fn);
    if (!tickListeners.size) {
      if (tickTimer) clearTimeout(tickTimer);
      tickTimer = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onWake);
        window.removeEventListener('focus', onWake);
      }
    }
  };
}

function onWake() {
  emitTick();
  armTick();
  void getStore().syncExternal();
}

/** Current wall-clock moment in the user's time zone, refreshed every minute. */
export function useNow(): ZonedNow {
  const tick = useSyncExternalStore(subscribeTick, () => tickValue, () => tickValue);
  const tz = useSettings().timeZone;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => zoned(getStore().now(), tz), [tick, tz]);
}

// ───────────── view state ─────────────

export type Tab = 'today' | 'week' | 'year' | 'notes' | 'me';
export const TABS: Tab[] = ['today', 'week', 'year', 'notes', 'me'];

export type EditorTarget =
  | { kind: 'occurrence'; occ: Pick<Occurrence, 'taskId' | 'occ'> }
  | { kind: 'new'; date: CivilDate | null; time: WallTime | null; durationMin?: number | null; title?: string };

export interface ViewState {
  tab: Tab;
  /** date shown on Today; null = follow the real today */
  day: CivilDate | null;
  /** any date inside the week shown on Week; null = current week */
  week: CivilDate | null;
  noteId: string | null;
  themeOpen: boolean;
  editor: EditorTarget | null;
}

function tabFromHash(): Tab {
  if (typeof location === 'undefined') return 'today';
  const h = location.hash.replace(/^#\/?/, '').split('?')[0] as Tab;
  return TABS.includes(h) ? h : 'today';
}

let view: ViewState = { tab: tabFromHash(), day: null, week: null, noteId: null, themeOpen: false, editor: null };
const viewListeners = new Set<() => void>();

export function setView(patch: Partial<ViewState>) {
  view = { ...view, ...patch };
  if (patch.tab && typeof history !== 'undefined' && tabFromHash() !== patch.tab) {
    try {
      history.replaceState(null, '', `#${patch.tab}`);
    } catch {
      location.hash = patch.tab;
    }
  }
  for (const l of viewListeners) l();
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    const tab = tabFromHash();
    if (tab !== view.tab) setView({ tab });
  });
}

export function useView(): ViewState {
  return useSyncExternalStore(
    (fn) => {
      viewListeners.add(fn);
      return () => viewListeners.delete(fn);
    },
    () => view,
    () => view,
  );
}

export function openEditor(target: EditorTarget) {
  setView({ editor: target });
}

/** Jump to a date on the Today dashboard. */
export function openDay(date: CivilDate | null) {
  setView({ tab: 'today', day: date });
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(toastStore.subscribe, toastStore.get, toastStore.get);
}
