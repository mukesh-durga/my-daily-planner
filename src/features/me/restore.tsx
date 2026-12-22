// The one restore flow (file → validate → preview → confirm → atomic replace),
// shared by Me, stored snapshots and first-run Setup.
import { AlertTriangle, Download, Upload } from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { getStore } from '../../data/actions';
import { useDb, useSettings } from '../../data/hooks';
import { toast } from '../../data/toast';
import { checkBackupText, COLLECTION_LABELS, MAX_BACKUP_BYTES, type BackupFile, type BackupSummary } from '../../domain/backup';
import { COLLECTIONS } from '../../domain/types';
import { Modal } from '../../ui/overlays';
import { Button } from '../../ui/primitives';
import { downloadBackup } from './backupIO';
import { errorText, fmtInstant } from './format';

const MODE_LABELS: Record<string, string> = {
  browser: 'Portable file (this browser)',
  server: 'Local database (SQLite)',
  memory: 'Temporary memory',
};

interface Pending {
  backup: BackupFile;
  summary: BackupSummary;
  source: string;
}

export interface RestoreFlow {
  /** exact reason the last file was rejected; nothing was changed */
  error: string | null;
  clearError: () => void;
  checkFile: (file: File) => Promise<void>;
  checkText: (text: string, source: string) => void;
  /** render this somewhere in the component using the flow */
  modal: ReactNode;
}

export function useRestoreFlow(): RestoreFlow {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const checkText = useCallback((text: string, source: string) => {
    const check = checkBackupText(text);
    if (!check.ok) {
      setPending(null);
      setError(`“${source}” can’t be restored: ${check.error}`);
      return;
    }
    setError(null);
    setPending({ backup: check.backup, summary: check.summary, source });
  }, []);

  const checkFile = useCallback(async (file: File) => {
    if (file.size > MAX_BACKUP_BYTES) {
      setPending(null);
      setError(`“${file.name}” can’t be restored: the file is larger than 50 MB, which is too large to be a planner backup.`);
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch (e) {
      setPending(null);
      setError(`“${file.name}” could not be read: ${errorText(e)}`);
      return;
    }
    checkText(text, file.name);
  }, [checkText]);

  const clearError = useCallback(() => setError(null), []);

  return {
    error,
    clearError,
    checkFile,
    checkText,
    modal: pending ? <RestorePreview key={pending.summary.exportedAt + pending.source} pending={pending} onClose={() => setPending(null)} /> : null,
  };
}

function RestorePreview({ pending, onClose }: { pending: Pending; onClose: () => void }) {
  const db = useDb();
  const settings = useSettings();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { summary, backup, source } = pending;

  const rows = COLLECTIONS.map((c) => ({ c, incoming: summary.counts[c] ?? 0, current: Object.keys(db[c]).length })).filter((r) => r.incoming > 0 || r.current > 0);
  const currentTotal = COLLECTIONS.reduce((n, c) => n + Object.keys(db[c]).length, 0);
  const exported = Date.parse(summary.exportedAt) > 0 ? fmtInstant(summary.exportedAt, settings) : 'Unknown date';

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await getStore().replaceAll(backup.data, 'restore');
      toast('Restored', { tone: 'success' });
      onClose();
    } catch (e) {
      setFailure(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Restore this backup?"
      size="wide"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={() => downloadBackup()}><Download />Download current data first</Button>
          <span className="spacer" />
          <Button onClick={onClose} data-autofocus="">Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => void confirm()} data-testid="restore-confirm">{busy ? 'Replacing…' : 'Replace my data'}</Button>
        </>
      }
    >
      <div className="me-restore" data-testid="restore-preview">
        <dl className="me-facts">
          <div><dt>File</dt><dd>{source}</dd></div>
          <div><dt>Exported</dt><dd>{exported}</dd></div>
          <div><dt>From</dt><dd>{MODE_LABELS[summary.mode] ?? summary.mode}</dd></div>
          <div><dt>Format</dt><dd>Schema version {summary.schemaVersion}</dd></div>
          <div><dt>Planner name</dt><dd>{summary.name || 'No name set'}</dd></div>
        </dl>

        <table className="me-table">
          <thead>
            <tr><th scope="col">Records</th><th scope="col">In this backup</th><th scope="col">In the planner now</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.c} data-collection={r.c}>
                <th scope="row">{COLLECTION_LABELS[r.c]}</th>
                <td>{r.incoming}</td>
                <td className="muted">{r.current}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={3} className="muted">Both the backup and the planner are empty.</td></tr>}
          </tbody>
          <tfoot>
            <tr><th scope="row">Total</th><td>{summary.total}</td><td className="muted">{currentTotal}</td></tr>
          </tfoot>
        </table>

        <div className="banner warn me-inline-banner">
          <AlertTriangle />
          <span>
            <b>This replaces everything currently in the planner</b> with the contents of this backup. It does not merge.
          </span>
        </div>
        <p className="hint">
          A safety snapshot of your current data is taken first, so you can go back from Me → Backup &amp; restore → Snapshots. The replacement is all-or-nothing.
        </p>
        {failure && (
          <div className="me-error" role="alert">
            <b>Restore failed. Nothing was replaced.</b> {failure}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Styled button in front of a real, programmatically usable file input. */
export function RestoreFileButton({ flow, testId = 'restore-input', children, variant = 'default', className }: { flow: RestoreFlow; testId?: string; children?: ReactNode; variant?: 'default' | 'ghost' | 'link'; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const pick = () => input.current?.click();
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        tabIndex={-1}
        aria-label="Backup file to restore"
        data-testid={testId}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void flow.checkFile(file);
        }}
      />
      {variant === 'link' ? (
        <button type="button" className={className ?? 'me-link'} onClick={pick}>{children ?? 'Restore from a backup instead'}</button>
      ) : (
        <Button variant={variant} className={className} onClick={pick}>{children ?? (<><Upload />Restore from file…</>)}</Button>
      )}
    </>
  );
}

export function RestoreError({ flow }: { flow: RestoreFlow }) {
  if (!flow.error) return null;
  return (
    <div className="me-error" role="alert" data-testid="restore-error">
      <span><b>Nothing was changed.</b> {flow.error}</span>
      <button type="button" className="me-link" onClick={flow.clearError}>Dismiss</button>
    </div>
  );
}
