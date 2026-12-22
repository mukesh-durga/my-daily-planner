// Preview + copy of the planning prompt. Nothing leaves the device unless the user pastes it somewhere.
import { Check as CheckIcon, Copy } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import * as actions from '../../data/actions';
import { useDb, useSettings } from '../../data/hooks';
import { Modal } from '../../ui/overlays';
import { Button } from '../../ui/primitives';
import { buildPlanningPrompt } from './prompt';

type CopyState = 'idle' | 'copied' | 'manual';

export function PlanModal({ year, onClose }: { year: number; onClose: () => void }) {
  const db = useDb();
  const settings = useSettings();
  const saved = db.yearPlans[String(year)]?.reflection ?? '';
  const [reflection, setReflection] = useState(saved);
  const [state, setState] = useState<CopyState>('idle');
  const preview = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // the preview follows the reflection while it is being typed
  const text = useMemo(() => {
    const cur = db.yearPlans[String(year)] ?? { id: String(year), year, word: '', line: '', reflection: '', updatedAt: '' };
    const draftDb = { ...db, yearPlans: { ...db.yearPlans, [String(year)]: { ...cur, reflection } } };
    return buildPlanningPrompt(draftDb, year, settings.name);
  }, [db, year, reflection, settings.name]);

  const saveReflection = () => {
    const v = reflection.trim();
    if (v !== saved.trim()) actions.setYearPlan(year, { reflection: v });
  };

  const close = () => {
    saveReflection();
    if (timer.current) clearTimeout(timer.current);
    onClose();
  };

  const selectAll = () => {
    const el = preview.current;
    if (!el) return;
    el.focus();
    el.select();
    el.setSelectionRange(0, el.value.length);
  };

  const copy = async () => {
    saveReflection();
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      selectAll();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
    }
    if (timer.current) clearTimeout(timer.current);
    if (ok) {
      setState('copied');
      timer.current = setTimeout(() => setState('idle'), 2600);
    } else {
      selectAll();
      setState('manual');
    }
  };

  return (
    <Modal
      title={`Plan ${year} with Claude`}
      size="wide"
      onClose={close}
      footer={
        <>
          <span className="plan-status" role="status" aria-live="polite" data-testid="prompt-status">
            {state === 'copied' && 'Copied. Paste it into a new Claude chat.'}
            {state === 'manual' && 'Could not copy automatically. The text is selected: press ⌘C.'}
          </span>
          <Button variant="ghost" onClick={close}>Close</Button>
          <Button variant="primary" onClick={copy} data-testid="prompt-copy">
            {state === 'copied' ? <CheckIcon aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {state === 'copied' ? 'Copied' : 'Copy to clipboard'}
          </Button>
        </>
      }
    >
      <p className="hint">
        This builds a plain-text prompt from your word, wheel and goals for {year}. Nothing is sent anywhere: no account, no key, no network. Copy it and paste it into Claude yourself, or just use it as a worksheet.
      </p>
      <label className="field">
        <span>Reflection (optional)</span>
        <textarea
          className="textarea"
          rows={3}
          maxLength={5000}
          value={reflection}
          placeholder="What worked this year, what didn't, what you want more or less of."
          onChange={(e) => setReflection(e.target.value)}
          onBlur={saveReflection}
          data-testid="prompt-reflection"
        />
      </label>
      <label className="field">
        <span>What will be copied</span>
        <textarea ref={preview} className="textarea plan-preview scroll-y" rows={14} readOnly value={text} data-testid="prompt-text" spellCheck={false} onFocus={(e) => state === 'manual' && e.currentTarget.select()} />
      </label>
    </Modal>
  );
}
