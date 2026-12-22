// Browser-side backup file helpers shared by Me, the save-error banner and Setup.
import { getStore, updateSettings } from '../../data/actions';
import { backupFilename, makeBackup } from '../../domain/backup';
import { zoned } from '../../domain/dates';

export function backupText(): string {
  const store = getStore();
  return JSON.stringify(makeBackup(store.db, store.repo.mode, store.now()), null, 1);
}

export function saveTextFile(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Download a complete, dated backup. Returns the filename. */
export function downloadBackup(markDone = true): string {
  const store = getStore();
  const today = zoned(store.now(), store.db.settings.main?.timeZone ?? 'UTC').date;
  const name = backupFilename(today, store.repo.mode);
  saveTextFile(name, backupText());
  if (markDone && store.getState().status === 'ready') {
    try {
      updateSettings({ lastBackupAt: store.now().toISOString() });
    } catch {
      /* a failing store must not block the download */
    }
  }
  return name;
}
