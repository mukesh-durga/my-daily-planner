// Theme editor: a side sheet with a live preview of the whole app behind it.
// Nothing is saved until Apply; every other way out restores the saved theme.
import { AlertTriangle, Check, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getStore, updateSettings } from '../../data/actions';
import { setView, useSettings } from '../../data/hooks';
import { toastError } from '../../data/toast';
import { applyTheme, contrastWarnings, DEFAULT_PRESET, isHex, presetById, PRESETS, resolveTheme } from '../../domain/themes';
import type { Settings, ThemeTokens } from '../../domain/types';
import { Button, IconButton, Seg, Switch, cx } from '../../ui/primitives';
import { errorText } from '../me/format';

type ColorKey = 'accent' | 'bg' | 'card' | 'raised' | 'border' | 'text' | 'muted' | 'chart' | 'chartMuted';
type NumberKey = 'glass' | 'blur' | 'glow' | 'radius';

const COLORS: Array<{ key: ColorKey; label: string; testId: string }> = [
  { key: 'accent', label: 'Accent', testId: 'theme-accent' },
  { key: 'bg', label: 'Background', testId: 'theme-bg' },
  { key: 'card', label: 'Card', testId: 'theme-card' },
  { key: 'raised', label: 'Raised field', testId: 'theme-raised' },
  { key: 'border', label: 'Border', testId: 'theme-border' },
  { key: 'text', label: 'Main text', testId: 'theme-text' },
  { key: 'muted', label: 'Secondary text', testId: 'theme-muted' },
  { key: 'chart', label: 'Chart', testId: 'theme-chart' },
  { key: 'chartMuted', label: 'Chart muted', testId: 'theme-chart-muted' },
];

const SLIDERS: Array<{ key: NumberKey; label: string; min: number; max: number; step: number; show: (v: number) => string }> = [
  { key: 'glass', label: 'Glass opacity', min: 0.3, max: 1, step: 0.01, show: (v) => `${Math.round(v * 100)}%` },
  { key: 'blur', label: 'Background blur', min: 0, max: 30, step: 1, show: (v) => `${Math.round(v)}px` },
  { key: 'glow', label: 'Glow strength', min: 0, max: 1.5, step: 0.05, show: (v) => `${Math.round(v * 100)}%` },
  { key: 'radius', label: 'Corner radius', min: 6, max: 28, step: 1, show: (v) => `${Math.round(v)}px` },
];

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** #abc → #AABBCC, #aabbcc → #AABBCC (native colour inputs need six digits). */
function fullHex(hex: string): string {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return `#${h.toUpperCase()}`;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (typeof a === 'string' && typeof b === 'string' && isHex(a) && isHex(b)) return fullHex(a) === fullHex(b);
  return a === b;
}

/** Keep only values that differ from the preset's own tokens. */
function pruneOverrides(presetId: string, overrides: Partial<ThemeTokens>): Partial<ThemeTokens> {
  const base = presetById(presetId).tokens as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined && k in base && !sameValue(v, base[k])) out[k] = v;
  }
  return out as Partial<ThemeTokens>;
}

function applyMotion(motion: Settings['motion']) {
  const root = document.documentElement;
  root.classList.toggle('reduce-motion', motion === 'reduced');
  root.classList.toggle('full-motion', motion === 'full');
}

function restoreSaved() {
  const s = getStore().db.settings.main;
  if (!s) return;
  applyTheme(resolveTheme(s.themePreset, s.themeOverrides));
  applyMotion(s.motion);
}

function ColorRow({ label, value, testId, onChange }: { label: string; value: string; testId: string; onChange: (hex: string) => void }) {
  const [text, setText] = useState(fullHex(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(fullHex(value));
  }, [value, focused]);
  const candidate = text.trim().startsWith('#') ? text.trim() : `#${text.trim()}`;
  const bad = !isHex(candidate);
  return (
    <div className="theme-color">
      <input type="color" aria-label={`${label} colour picker`} value={fullHex(value).toLowerCase()} onChange={(e) => onChange(fullHex(e.target.value))} />
      <span className="theme-color-label">{label}</span>
      <input
        className={cx('input sm theme-hex', bad && 'bad')}
        aria-label={`${label} hex colour`}
        aria-invalid={bad}
        value={text}
        maxLength={7}
        spellCheck={false}
        autoComplete="off"
        data-testid={testId}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); setText(fullHex(value)); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          const c = raw.trim().startsWith('#') ? raw.trim() : `#${raw.trim()}`;
          if (isHex(c)) onChange(fullHex(c));
        }}
      />
    </div>
  );
}

export function ThemeEditor() {
  const saved = useSettings();
  const [presetId, setPresetId] = useState(() => presetById(saved.themePreset).id);
  const [overrides, setOverrides] = useState<Partial<ThemeTokens>>(() => pruneOverrides(presetById(saved.themePreset).id, saved.themeOverrides ?? {}));
  const [motion, setMotion] = useState<Settings['motion']>(saved.motion);
  const [closing, setClosing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const tokens = useMemo(() => resolveTheme(presetId, overrides), [presetId, overrides]);
  const warnings = useMemo(() => contrastWarnings(tokens), [tokens]);
  const customized = Object.keys(overrides).length > 0;

  // live preview
  useEffect(() => {
    applyTheme(tokens);
  }, [tokens]);
  useEffect(() => {
    applyMotion(motion);
  }, [motion]);
  // Any way out (Cancel, Escape, scrim, unmount) puts back whatever is saved; after Apply that is the new theme.
  useEffect(() => restoreSaved, []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    (panel.current?.querySelector<HTMLElement>('[data-preset][aria-pressed="true"]') ?? panel.current)?.focus();
    return () => prev?.focus?.();
  }, []);

  const close = () => {
    if (closing) return;
    setClosing(true);
    const reduced = document.documentElement.classList.contains('reduce-motion');
    setTimeout(() => setView({ themeOpen: false }), reduced ? 0 : 160);
  };

  const cancel = () => {
    restoreSaved();
    close();
  };
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        cancelRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const apply = () => {
    try {
      updateSettings({ themePreset: presetId, themeOverrides: pruneOverrides(presetId, overrides), motion });
    } catch (e) {
      toastError(`Theme not saved: ${errorText(e)}`);
      return;
    }
    close();
  };

  const set = <K extends keyof ThemeTokens>(key: K, value: ThemeTokens[K]) => setOverrides((o) => pruneOverrides(presetId, { ...o, [key]: value }));

  const pickPreset = (id: string) => {
    setPresetId(id);
    setOverrides({});
  };

  const reset = () => {
    setPresetId(DEFAULT_PRESET);
    setOverrides({});
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className={cx('theme-layer', closing && 'closing')}>
      <div className="theme-scrim" onMouseDown={cancel} aria-hidden="true" />
      <div ref={panel} className="theme-panel" role="dialog" aria-modal="true" aria-label="Colors and theme" tabIndex={-1} onKeyDown={onKeyDown} data-testid="theme-editor">
        <header className="theme-head">
          <div>
            <h2 className="display">Colors &amp; theme</h2>
            <p className="meta">{presetById(presetId).name}{customized ? ' · customized' : ''} · live preview</p>
          </div>
          <IconButton label="Close without saving" plain tip={false} onClick={cancel}><X /></IconButton>
        </header>

        <div className="theme-body scroll-y">
          <section className="theme-section" aria-label="Presets">
            <h3 className="field-label">Presets</h3>
            <div className="theme-presets">
              {PRESETS.map((p) => (
                <button key={p.id} type="button" className="theme-preset" data-preset={p.id} aria-pressed={p.id === presetId} onClick={() => pickPreset(p.id)} data-testid={`theme-preset-${p.id}`}>
                  <span className="theme-chips" aria-hidden="true">
                    <i style={{ background: p.tokens.bg }} />
                    <i style={{ background: p.tokens.card }} />
                    <i style={{ background: p.tokens.accent }} />
                  </span>
                  <span className="theme-preset-name">{p.name}</span>
                  {p.id === presetId && <Check aria-hidden="true" />}
                </button>
              ))}
            </div>
          </section>

          <section className="theme-section" aria-label="Colours">
            <h3 className="field-label">Colours</h3>
            <div className="theme-colors">
              {COLORS.map((c) => (
                <ColorRow key={c.key} label={c.label} testId={c.testId} value={tokens[c.key]} onChange={(hex) => set(c.key, hex)} />
              ))}
            </div>
          </section>

          <section className="theme-section" aria-label="Surface">
            <h3 className="field-label">Surface</h3>
            {SLIDERS.map((s) => (
              <label key={s.key} className="theme-slider">
                <span>{s.label}</span>
                <output>{s.show(tokens[s.key])}</output>
                <input type="range" min={s.min} max={s.max} step={s.step} value={Math.min(s.max, Math.max(s.min, tokens[s.key]))} onChange={(e) => set(s.key, Math.round(Number(e.target.value) * 100) / 100)} data-testid={`theme-${s.key}`} />
              </label>
            ))}
            <div className="theme-toggle">
              <span>Dot texture</span>
              <Switch checked={tokens.texture} onChange={(v) => set('texture', v)} label="Dot texture" />
            </div>
          </section>

          <section className="theme-section" aria-label="Motion">
            <h3 className="field-label">Motion</h3>
            <Seg label="Motion" value={motion} onChange={setMotion} options={[{ value: 'system', label: 'System' }, { value: 'reduced', label: 'Reduced' }, { value: 'full', label: 'Full' }]} />
          </section>

        </div>

          <section className="theme-contrast" aria-label="Contrast" aria-live="polite">
            {warnings.length === 0 ? (
              <p className="theme-ok" data-testid="theme-contrast-ok"><Check aria-hidden="true" />Contrast looks good</p>
            ) : (
              <ul className="theme-warnings" data-testid="theme-contrast-warnings">
                {warnings.map((w) => (
                  <li key={w.pair}><AlertTriangle aria-hidden="true" /><span>{w.pair}: {w.ratio.toFixed(1)}:1, needs {w.need}:1</span></li>
                ))}
              </ul>
            )}
        </section>

        <footer className="theme-foot">
          <Button sm variant="ghost" onClick={reset} data-testid="theme-reset"><RotateCcw />Reset to default</Button>
          <span className="spacer" />
          <Button sm onClick={cancel} data-testid="theme-cancel">Cancel</Button>
          <Button sm variant="primary" onClick={apply} data-testid="theme-apply">Apply</Button>
        </footer>
      </div>
    </div>
  );
}
