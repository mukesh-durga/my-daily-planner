import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { bindStore } from './data/actions';
import { HttpRepository } from './data/httpRepository';
import { IdbRepository } from './data/idbRepository';
import type { Repository } from './data/repository';
import { PlannerStore } from './data/store';
import './styles/app.css';
import './styles/today.css';
import './styles/week.css';
import './styles/year.css';
import './styles/notes.css';
import './styles/me.css';

// Storage mode is decided by how the app was opened — never by a silent fallback:
//   file://…/Planner.html      → this browser (IndexedDB)
//   http://127.0.0.1:4178       → local server (SQLite)
//   any http origin + ?store=browser → IndexedDB (development / tests)
function chooseRepository(): Repository {
  const forceBrowser = new URLSearchParams(location.search).get('store') === 'browser';
  if (location.protocol === 'file:' || forceBrowser) return new IdbRepository();
  return new HttpRepository();
}

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('not-another-planner-sync') : null;
const store = new PlannerStore(chooseRepository(), { channel });
bindStore(store);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
void store.init();
