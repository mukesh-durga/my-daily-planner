// Me: profile, daily targets, habits, books, streaks, appearance, storage, backup and reset.
// Every control writes straight to the store (autosave).
import { BookOpen, Droplet, Footprints, Moon, Palette, SlidersHorizontal, User } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import * as actions from '../../data/actions';
import { setView, useDb, useNow, useSettings } from '../../data/hooks';
import { DAYS_LONG, deviceTimeZone } from '../../domain/dates';
import { suggestedPlanningYear, targetFor } from '../../domain/stats';
import { PRESETS, presetById } from '../../domain/themes';
import type { Settings, TargetKind } from '../../domain/types';
import { Stepper } from '../../ui/fields';
import { Button, Card, Seg, Switch, cx } from '../../ui/primitives';
import { safe, timeZoneList } from './format';
import { BooksCard, CountersCard, HabitsCard } from './ListCards';
import { BackupCard, DangerCard, StorageCard } from './StorageCards';

export interface TargetSpec {
  kind: TargetKind;
  label: string;
  unit: string;
  step: number;
  min: number;
  max: number;
  icon: ReactNode;
}

export const TARGET_SPECS: TargetSpec[] = [
  { kind: 'water', label: 'Water', unit: 'glasses', step: 1, min: 1, max: 40, icon: <Droplet /> },
  { kind: 'sleep', label: 'Sleep', unit: 'hours', step: 0.25, min: 0.25, max: 24, icon: <Moon /> },
  { kind: 'move', label: 'Move', unit: 'minutes', step: 5, min: 5, max: 1440, icon: <Footprints /> },
  { kind: 'read', label: 'Reading', unit: 'pages', step: 5, min: 5, max: 2000, icon: <BookOpen /> },
];

function Line({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="me-line">
      <span className="field-label">{label}</span>
      <div className="me-line-control">{children}</div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

function ProfileCard({ index }: { index: number }) {
  const s = useSettings();
  const now = useNow();
  const device = deviceTimeZone();
  const zones = useMemo(() => timeZoneList(s.timeZone, device), [s.timeZone, device]);
  const suggested = suggestedPlanningYear(now.date);

  const [name, setName] = useState(s.name);
  useEffect(() => setName(s.name), [s.name]);
  const commitName = () => {
    const v = name.trim().slice(0, 60);
    if (v !== s.name && !safe(() => actions.updateSettings({ name: v }))) setName(s.name);
    else setName(v);
  };

  const [year, setYear] = useState(String(s.planningYear ?? suggested));
  useEffect(() => setYear(String(s.planningYear ?? suggested)), [s.planningYear, suggested]);
  const commitYear = () => {
    const n = Number(year);
    if (!Number.isInteger(n) || n < 1900 || n > 2200) {
      setYear(String(s.planningYear ?? suggested));
      return;
    }
    if (n !== (s.planningYear ?? suggested)) safe(() => actions.updateSettings({ planningYear: n }));
  };

  const patch = (p: Partial<Settings>) => safe(() => actions.updateSettings(p));
  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
  };

  return (
    <Card icon={<User />} title="Profile" index={index} className="me-profile">
      <Line label="Name">
        <input className="input sm" aria-label="Display name" placeholder="What should the planner call you?" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onBlur={commitName} onKeyDown={blurOnEnter} autoComplete="off" spellCheck={false} data-testid="me-name" />
      </Line>
      <Line label="Time zone" hint={s.timeZone === device ? 'Matches this device.' : `Dates and times follow ${s.timeZone.replace(/_/g, ' ')}, not this device.`}>
        <select className="select me-select" aria-label="Time zone" value={s.timeZone} onChange={(e) => patch({ timeZone: e.target.value })} data-testid="me-timezone">
          {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
        </select>
        <Button sm disabled={s.timeZone === device} onClick={() => patch({ timeZone: device })} data-testid="me-tz-device">Use this device’s zone ({device.replace(/_/g, ' ')})</Button>
      </Line>
      <Line label="Date format">
        <Seg label="Date format" value={s.dateFormat} onChange={(v) => patch({ dateFormat: v })} options={[{ value: 'mdy', label: 'Dec 15, 2026' }, { value: 'dmy', label: '15 Dec 2026' }, { value: 'ymd', label: '2026-12-15' }]} />
      </Line>
      <Line label="Time format">
        <Seg label="Time format" value={s.hour12 ? '12' : '24'} onChange={(v) => patch({ hour12: v === '12' })} options={[{ value: '12', label: '12-hour' }, { value: '24', label: '24-hour' }]} />
      </Line>
      <Line label="Week starts on">
        <select className="select me-select" aria-label="First day of the week" value={s.weekStart} onChange={(e) => patch({ weekStart: Number(e.target.value) })} data-testid="me-weekstart">
          {DAYS_LONG.map((d, i) => <option key={d} value={i}>{d}</option>)}
        </select>
      </Line>
      <Line label="Planning year" hint={s.planningYear === null ? `Automatic: ${suggested} right now (next year during December, otherwise this year).` : `Fixed to ${s.planningYear}. Automatic would be ${suggested}.`}>
        <div className="me-inline">
          <input className="input sm me-year" type="number" min={1900} max={2200} step={1} aria-label="Default planning year" value={year} onChange={(e) => setYear(e.target.value)} onBlur={commitYear} onKeyDown={blurOnEnter} data-testid="me-year" />
          <Button sm aria-pressed={s.planningYear === null} className={cx(s.planningYear === null && 'me-on')} onClick={() => patch({ planningYear: null })} data-testid="me-year-auto">Automatic</Button>
        </div>
      </Line>
    </Card>
  );
}

function TargetsCard({ index }: { index: number }) {
  const db = useDb();
  const now = useNow();
  return (
    <Card icon={<SlidersHorizontal />} title="Daily targets" index={index} className="me-targets">
      <div className="me-target-list">
        {TARGET_SPECS.map((spec) => {
          const t = targetFor(db, spec.kind, now.date);
          return (
            <div key={spec.kind} className={cx('me-target', !t.enabled && 'off')} data-testid={`target-${spec.kind}`}>
              <span className="me-target-icon" aria-hidden="true">{spec.icon}</span>
              <span className="me-target-name">
                <b>{spec.label}</b>
                <span className="meta">{t.enabled ? `${spec.unit} a day` : 'not scored'}</span>
              </span>
              <Stepper value={t.value} min={spec.min} max={spec.max} step={spec.step} label={`${spec.label} target in ${spec.unit}`} onChange={(v) => v !== t.value && safe(() => actions.setTarget(spec.kind, v, t.enabled))} />
              <Switch checked={t.enabled} label={`Count ${spec.label.toLowerCase()} toward the daily score`} onChange={(v) => safe(() => actions.setTarget(spec.kind, t.value, v))} />
            </div>
          );
        })}
      </div>
      <p className="hint">Changes apply from today. Earlier days keep the targets they had.</p>
      <p className="hint">A switched-off target is left out of the daily score; you can still log it.</p>
    </Card>
  );
}

function AppearanceCard({ index }: { index: number }) {
  const s = useSettings();
  const preset = presetById(s.themePreset);
  const customized = Object.keys(s.themeOverrides ?? {}).length > 0;
  return (
    <Card icon={<Palette />} title="Appearance" index={index} className="me-appearance" meta={customized ? 'customized' : undefined}>
      <div className="me-theme-name" data-testid="me-theme-name">{preset.name}</div>
      <div className="me-swatches" role="group" aria-label="Theme presets">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="me-swatch"
            aria-label={`Use the ${p.name} theme`}
            aria-pressed={p.id === preset.id}
            title={p.name}
            data-testid={`me-preset-${p.id}`}
            style={{ background: `linear-gradient(135deg, ${p.tokens.accent} 0 50%, ${p.tokens.card} 50% 100%)` }}
            onClick={() => safe(() => actions.updateSettings({ themePreset: p.id, themeOverrides: {} }))}
          />
        ))}
      </div>
      <div className="me-actions">
        <Button sm onClick={() => setView({ themeOpen: true })} data-testid="me-customize"><Palette />Customize…</Button>
      </div>
      <Line label="Motion" hint="System follows the macOS “Reduce motion” setting.">
        <Seg label="Motion" value={s.motion} onChange={(v) => safe(() => actions.updateSettings({ motion: v }))} options={[{ value: 'system', label: 'System' }, { value: 'reduced', label: 'Reduced' }, { value: 'full', label: 'Full' }]} />
      </Line>
    </Card>
  );
}

export function MeView() {
  return (
    <div className="me-grid" data-testid="me-view">
      <ProfileCard index={0} />
      <TargetsCard index={1} />
      <AppearanceCard index={2} />
      <HabitsCard index={3} />
      <BooksCard index={4} />
      <StorageCard index={5} />
      <BackupCard index={6} />
      <CountersCard index={7} />
      <DangerCard index={8} />
    </div>
  );
}
