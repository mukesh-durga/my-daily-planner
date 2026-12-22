// Storage status, backup / restore / snapshots and the guarded reset.
import { AlertTriangle, Camera, Database, Download, HardDriveDownload, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getStore } from '../../data/actions';
import { useDb, useSettings, useStoreState } from '../../data/hooks';
import type { SnapshotInfo, StorageInfo } from '../../data/repository';
import { toast, toastError } from '../../data/toast';
import type { RecordsByCollection } from '../../domain/backup';
import { COLLECTIONS } from '../../domain/types';
import { Modal } from '../../ui/overlays';
import { Button, Card } from '../../ui/primitives';
import { downloadBackup, saveTextFile } from './backupIO';
import { errorText, fmtBytes, fmtInstant } from './format';
import { RestoreError, RestoreFileButton, useRestoreFlow } from './restore';

const WEEK_MS = 7 * 86_400_000;

const REASONS: Record<string, string> = {
  manual: 'Manual snapshot',
  restore: 'Before a restore',
  reset: 'Before a reset',
  // the local server labels its safety snapshots "before <reason>"
  'before restore': 'Before a restore',
  'before reset': 'Before a reset',
  daily: 'Daily automatic',
  auto: 'Automatic',
  startup: 'On launch',
};

function useStorageInfo(): StorageInfo | null {
  const { lastSavedAt } = useStoreState();
  const [info, setInfo] = useState<StorageInfo | null>(null);
  useEffect(() => {
    let live = true;
    getStore().repo.info().then((i) => live && setInfo(i)).catch(() => {});
    return () => {
      live = false;
    };
  }, [lastSavedAt]);
  return info;
}

export function StorageCard({ index }: { index: number }) {
  const state = useStoreState();
  const db = useDb();
  const settings = useSettings();
  const info = useStorageInfo();
  const [persistAsked, setPersistAsked] = useState<boolean | null>(null);
  const records = COLLECTIONS.reduce((n, c) => n + Object.keys(db[c]).length, 0);
  const persisted = persistAsked ?? info?.persisted ?? null;

  const askPersist = async () => {
    try {
      const ok = await navigator.storage.persist();
      setPersistAsked(ok);
      if (ok) toast('The browser will keep this data', { tone: 'success' });
      else toastError('The browser declined. Keep regular backups.');
    } catch (e) {
      toastError(errorText(e));
    }
  };

  return (
    <Card icon={<Database />} title="Storage" index={index} className="me-storage" meta={info ? (info.mode === 'server' ? 'sqlite' : info.mode === 'browser' ? 'indexeddb' : info.mode) : undefined}>
      <div className="me-mode">
        <span className="me-mode-label" data-testid="me-storage-mode">{info ? info.label : 'Checking storage…'}</span>
        <span className={`me-save ${state.save === 'error' ? 'error' : state.save === 'saving' ? 'saving' : ''}`} role="status" data-testid="me-save-state">
          <i aria-hidden="true" />
          {state.save === 'error' ? 'Not saved' : state.save === 'saving' ? 'Saving…' : 'Saved'}
        </span>
      </div>

      {state.save === 'error' && (
        <div className="me-error" role="alert">
          <span><b>NOT SAVED.</b> {state.pending} change{state.pending === 1 ? '' : 's'} exist only in this window. {state.saveError}</span>
          <Button sm onClick={() => void getStore().retry()}><RefreshCw />Retry</Button>
        </div>
      )}

      <dl className="me-facts">
        <div><dt>Last successful save</dt><dd data-testid="me-last-saved">{state.lastSavedAt ? fmtInstant(state.lastSavedAt, settings) : 'Nothing saved yet'}</dd></div>
        {info && <div><dt>Location</dt><dd className="me-path">{info.location}</dd></div>}
        {info?.backupsLocation && <div><dt>Backups</dt><dd className="me-path">{info.backupsLocation}</dd></div>}
        {info && info.bytes !== null && <div><dt>Size</dt><dd>{fmtBytes(info.bytes)}</dd></div>}
        <div><dt>Records</dt><dd>{records.toLocaleString('en-US')}</dd></div>
        {info && <div><dt>Schema</dt><dd>Version {info.schemaVersion}</dd></div>}
        {persisted !== null && (
          <div>
            <dt>Kept by browser</dt>
            <dd>
              {persisted ? 'Yes, protected from automatic cleanup' : 'Not guaranteed'}
              {!persisted && typeof navigator !== 'undefined' && !!navigator.storage?.persist && (
                <> · <button type="button" className="me-link" onClick={() => void askPersist()}>Ask the browser to keep it</button></>
              )}
            </dd>
          </div>
        )}
      </dl>

      {info && <p className="hint">{info.detail}</p>}
      <p className="hint">
        The portable file and the local server are two separate stores; data saved in one does not appear in the other.
        To move data between them, use Download backup in one and Restore from file in the other.
      </p>
      {info?.mode === 'browser' && (
        <p className="hint">
          In file mode the data lives inside this browser profile. Moving or renaming Planner.html, switching browser or profile, clearing site data or using a private window can make it unreachable, so keep a recent backup.
        </p>
      )}
    </Card>
  );
}

export function BackupCard({ index }: { index: number }) {
  const settings = useSettings();
  const { lastSavedAt } = useStoreState();
  const flow = useRestoreFlow();
  const [snaps, setSnaps] = useState<SnapshotInfo[] | null>(null);
  const [snapError, setSnapError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const store = getStore();
  const mode = store.repo.mode;

  const loadSnaps = useCallback(() => {
    getStore().repo.listSnapshots()
      .then((list) => {
        setSnaps([...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
        setSnapError(null);
      })
      .catch((e) => setSnapError(errorText(e)));
  }, []);
  useEffect(loadSnaps, [loadSnaps, lastSavedAt]);

  const last = settings.lastBackupAt;
  const stale = !last || store.now().getTime() - Date.parse(last) > WEEK_MS;

  const download = () => {
    try {
      const name = downloadBackup();
      toast(`Backup downloaded: ${name}`, { tone: 'success' });
    } catch (e) {
      toastError(`Backup failed: ${errorText(e)}`);
    }
  };

  const snapshotNow = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await getStore().flush();
      await getStore().repo.createSnapshot('manual');
      toast('Snapshot saved', { tone: 'success' });
      loadSnaps();
    } catch (e) {
      toastError(`Snapshot failed: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const withSnapshot = async (s: SnapshotInfo, handle: (text: string) => void) => {
    try {
      handle(await getStore().repo.readSnapshot(s.id));
    } catch (e) {
      toastError(`Snapshot could not be read: ${errorText(e)}`);
    }
  };

  const snapLabel = (s: SnapshotInfo) => `Snapshot ${fmtInstant(s.createdAt, settings)}`;

  return (
    <Card icon={<HardDriveDownload />} title="Backup & restore" index={index} className="me-backup" meta={last ? `last ${fmtInstant(last, settings)}` : 'no backup yet'}>
      {mode === 'browser' && stale && (
        <div className="banner warn me-inline-banner" role="status" data-testid="backup-reminder">
          <AlertTriangle />
          <span>{last ? 'Your last backup is more than a week old.' : 'You have never downloaded a backup.'} This browser is the only place your planner lives, so download one now.</span>
        </div>
      )}

      <div className="me-actions">
        <Button variant="primary" onClick={download} data-testid="backup-download"><Download />Download backup</Button>
        <RestoreFileButton flow={flow} />
      </div>
      <p className="hint" data-testid="backup-last">Last backup: {last ? fmtInstant(last, settings) : 'never'}</p>
      <RestoreError flow={flow} />
      <p className="hint">
        A backup is one dated, versioned JSON file with everything: settings, theme, tasks, repeats and their exceptions, history, notes and goals.
        The format is the same in file mode and server mode, so a backup from either restores into the other.
      </p>

      <div className="me-sub">
        <h3 className="field-label">Snapshots</h3>
        <Button sm disabled={busy} onClick={() => void snapshotNow()}><Camera />Snapshot now</Button>
      </div>
      {snapError && <p className="error-text">Snapshots are unavailable: {snapError}</p>}
      {snaps && snaps.length === 0 && !snapError && <p className="hint">No snapshots yet. One is taken automatically before every restore and reset.</p>}
      {snaps && snaps.length > 0 && (
        <ul className="me-list me-snaps scroll-y" aria-label="Snapshots">
          {snaps.map((s) => (
            <li key={s.id} className="me-item" data-testid="snapshot-row">
              <div className="me-item-main">
                <span className="me-item-title">{fmtInstant(s.createdAt, settings)}</span>
                <span className="meta">{REASONS[s.reason] ?? s.reason} · {fmtBytes(s.bytes)}</span>
              </div>
              <Button sm variant="ghost" aria-label={`Download ${snapLabel(s)}`} onClick={() => void withSnapshot(s, (text) => saveTextFile(`planner-snapshot-${s.createdAt.slice(0, 19).replace(/[:T]/g, '-')}.json`, text))}>Download</Button>
              <Button sm aria-label={`Restore ${snapLabel(s)}`} onClick={() => void withSnapshot(s, (text) => flow.checkText(text, snapLabel(s)))}>Restore…</Button>
            </li>
          ))}
        </ul>
      )}
      {flow.modal}
    </Card>
  );
}

function emptyRecords(): RecordsByCollection {
  const out = {} as RecordsByCollection;
  for (const c of COLLECTIONS) out[c] = [];
  return out;
}

export function DangerCard({ index }: { index: number }) {
  const [open, setOpen] = useState(false);
  return (
    <Card icon={<ShieldAlert />} title="Danger zone" index={index} className="me-danger">
      <div className="me-danger-row">
        <p className="hint">
          Erase every task, habit, log, note, goal and setting and start again from first-run setup. A safety snapshot is taken first, and nothing happens until you type RESET.
        </p>
        <Button variant="danger" onClick={() => setOpen(true)} data-testid="reset-app"><Trash2 />Reset planner</Button>
      </div>
      {open && <ResetModal onClose={() => setOpen(false)} />}
    </Card>
  );
}

function ResetModal({ onClose }: { onClose: () => void }) {
  const db = useDb();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const ready = text.trim() === 'RESET';
  const records = COLLECTIONS.reduce((n, c) => n + (c === 'settings' ? 0 : Object.keys(db[c]).length), 0);

  const reset = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await getStore().replaceAll(emptyRecords(), 'reset');
      toast('Planner reset', { tone: 'success' });
      onClose();
    } catch (e) {
      setFailure(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Reset the planner?"
      onClose={onClose}
      onSubmit={() => void reset()}
      footer={
        <>
          <Button variant="ghost" onClick={() => downloadBackup()} data-testid="reset-backup"><Download />Download backup first</Button>
          <span className="spacer" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={!ready || busy} onClick={() => void reset()} data-testid="reset-confirm">{busy ? 'Erasing…' : 'Erase everything'}</Button>
        </>
      }
    >
      <p>
        This erases <b>{records.toLocaleString('en-US')} record{records === 1 ? '' : 's'}</b> and your settings: tasks and repeats, priorities, habits and their history, water, sleep, movement, mood and reading logs, books, streak counters, journal lines, notes, year plans, ratings, goals, your name, targets and theme.
      </p>
      <p className="hint">
        A safety snapshot of the current data is stored first (Me → Backup &amp; restore → Snapshots), but a downloaded backup file is the surest way back. Afterwards the planner opens first-run setup again, empty.
      </p>
      <label className="field">
        <span>Type RESET to confirm</span>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="RESET" data-autofocus="" data-testid="reset-confirm-input" />
      </label>
      {failure && (
        <div className="me-error" role="alert">
          <b>Reset failed. Nothing was erased.</b> {failure}
        </div>
      )}
    </Modal>
  );
}
