// First-run setup: one compact, skippable screen. Never creates sample data.
import { ArrowRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as actions from '../../data/actions';
import { useNow, useSettings } from '../../data/hooks';
import { toastError } from '../../data/toast';
import { DAYS_LONG, deviceTimeZone, isValidTimeZone } from '../../domain/dates';
import { suggestedPlanningYear } from '../../domain/stats';
import { DEFAULT_TARGETS, type TargetKind } from '../../domain/types';
import { Stepper } from '../../ui/fields';
import { Button, Seg } from '../../ui/primitives';
import { errorText, timeZoneList } from '../me/format';
import { TARGET_SPECS } from '../me/MeView';
import { RestoreError, RestoreFileButton, useRestoreFlow } from '../me/restore';
import { Sparkle } from '../shell/Header';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const MAX_HABITS = 20;

export function Setup() {
  const settings = useSettings();
  const now = useNow();
  const device = deviceTimeZone();
  const suggested = suggestedPlanningYear(now.date);
  const flow = useRestoreFlow();
  const ref = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  const [name, setName] = useState(settings.name || 'Mukesh');
  const [weekStart, setWeekStart] = useState(settings.weekStart);
  const [timeZone, setTimeZone] = useState(isValidTimeZone(device) ? device : settings.timeZone);
  const [targets, setTargets] = useState<Record<TargetKind, number>>({ ...DEFAULT_TARGETS });
  const [habits, setHabits] = useState('');
  const [year, setYear] = useState(String(suggested));
  const zones = useMemo(() => timeZoneList(timeZone, device, settings.timeZone), [timeZone, device, settings.timeZone]);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const input = ref.current?.querySelector<HTMLInputElement>('[data-testid="setup-name"]');
    input?.focus();
    input?.select();
    return () => prev?.focus?.();
  }, []);

  // Keep keyboard focus inside the dialog. Escape deliberately does nothing: the user chooses Start or Skip.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const start = () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const n = Number(year);
      const chosen = Number.isInteger(n) && n >= 1900 && n <= 2200 ? n : suggested;
      for (const spec of TARGET_SPECS) actions.setTarget(spec.kind, targets[spec.kind], true, '1970-01-01');
      const seen = new Set<string>();
      for (const line of habits.split('\n')) {
        const title = line.trim().slice(0, 200);
        const key = title.toLowerCase();
        if (!title || seen.has(key) || seen.size >= MAX_HABITS) continue;
        seen.add(key);
        actions.addHabit(title);
      }
      actions.updateSettings({ name: name.trim().slice(0, 60), weekStart, timeZone, planningYear: chosen === suggested ? null : chosen, onboardingDone: true });
    } catch (e) {
      busy.current = false;
      toastError(`Setup could not be saved: ${errorText(e)}`);
    }
  };

  const skip = () => {
    if (busy.current) return;
    try {
      actions.updateSettings({ onboardingDone: true });
    } catch (e) {
      toastError(`Could not continue: ${errorText(e)}`);
    }
  };

  return (
    <div className="overlay setup-overlay" onKeyDown={onKeyDown}>
      <div ref={ref} className="modal wide setup" role="dialog" aria-modal="true" aria-labelledby="setup-title" data-testid="setup">
        <div className="setup-form">
          <div className="setup-head">
            <span className="brand-mark" aria-hidden="true"><Sparkle /></span>
            <div>
              <h2 id="setup-title" className="display">Make it yours</h2>
              <p className="hint">A few basics so Today is right from the first minute. Everything here can be changed later in Me, and the planner starts empty.</p>
            </div>
          </div>

          <div className="setup-body scroll-y">
            <div className="setup-row">
              <label className="field setup-grow">
                <span>Your name</span>
                <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) start(); }} autoComplete="off" spellCheck={false} data-testid="setup-name" />
              </label>
              <label className="field setup-year">
                <span>Planning year</span>
                <input className="input" type="number" min={1900} max={2200} step={1} value={year} onChange={(e) => setYear(e.target.value)} data-testid="setup-year" />
              </label>
            </div>

            <div className="setup-row">
              <div className="field">
                <span className="field-label" id="setup-week-label">Week starts on</span>
                <div className="setup-week">
                  <Seg label="Week starts on" value={weekStart === 0 ? 0 : weekStart === 1 ? 1 : -1} onChange={(v) => v >= 0 && setWeekStart(v)} options={[{ value: 1, label: 'Monday' }, { value: 0, label: 'Sunday' }]} />
                  <select className="select setup-select" aria-label="Week starts on another day" value={weekStart} onChange={(e) => setWeekStart(Number(e.target.value))} data-testid="setup-weekstart">
                    {DAYS_LONG.map((d, i) => <option key={d} value={i}>{d}</option>)}
                  </select>
                </div>
              </div>
              <label className="field setup-grow">
                <span>Time zone</span>
                <select className="select" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} data-testid="setup-timezone">
                  {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}{z === device ? ' (this device)' : ''}</option>)}
                </select>
              </label>
            </div>

            <div className="field">
              <span className="field-label">Daily targets</span>
              <div className="setup-targets">
                {TARGET_SPECS.map((spec) => (
                  <div key={spec.kind} className="setup-target" data-testid={`setup-target-${spec.kind}`}>
                    <span className="tile" aria-hidden="true">{spec.icon}</span>
                    <span className="setup-target-name"><b>{spec.label}</b><span className="meta">{spec.unit}</span></span>
                    <Stepper value={targets[spec.kind]} min={spec.min} max={spec.max} step={spec.step} label={`${spec.label} target in ${spec.unit}`} onChange={(v) => setTargets((t) => ({ ...t, [spec.kind]: v }))} />
                  </div>
                ))}
              </div>
            </div>

            <label className="field">
              <span>Starter habits · optional, one per line</span>
              <textarea className="textarea" rows={3} value={habits} onChange={(e) => setHabits(e.target.value)} placeholder={'Move for 30 minutes\nRead before bed\nPlan tomorrow'} data-testid="setup-habits" />
            </label>

            <RestoreError flow={flow} />
          </div>

          <div className="modal-foot setup-foot">
            <RestoreFileButton flow={flow} variant="link" testId="setup-restore-input">Restore from a backup instead</RestoreFileButton>
            <span className="spacer" />
            <Button variant="ghost" onClick={skip} data-testid="setup-skip">Skip for now</Button>
            <Button variant="primary" onClick={start} data-testid="setup-start">Start planning<ArrowRight /></Button>
          </div>
        </div>
      </div>
      {flow.modal}
    </div>
  );
}
