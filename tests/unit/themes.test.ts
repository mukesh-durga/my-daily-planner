import { describe, expect, it } from 'vitest';
import {
  contrast, contrastWarnings, DEFAULT_PRESET, hexToRgb, isHex, luminance, onAccent, presetById, PRESETS, resolveTheme, themeVars,
} from '../../src/domain/themes';
import { validateRecord } from '../../src/domain/validate';
import { defaultSettings } from '../../src/data/store';

const NOW = new Date('2026-12-15T18:27:00Z');

describe('theme presets', () => {
  it('has exactly eight presets with the expected ids, ember first', () => {
    expect(PRESETS.map((p) => p.id)).toEqual(['ember', 'amber', 'emerald', 'arctic', 'violet', 'rose', 'teal', 'mono']);
    expect(DEFAULT_PRESET).toBe('ember');
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(8);
  });
  it('ember uses the reference colours', () => {
    expect(presetById('ember').tokens).toMatchObject({
      bg: '#090807', card: '#151412', raised: '#211F1D', border: '#34302C', text: '#F8F5F1', muted: '#A39C94', accent: '#FF560D',
    });
  });
  it('every preset defines every token with a valid value', () => {
    for (const p of PRESETS) {
      for (const key of ['bg', 'card', 'raised', 'border', 'text', 'muted', 'accent', 'chart', 'chartMuted'] as const) {
        expect(isHex(p.tokens[key]), `${p.id}.${key}`).toBe(true);
      }
      expect(p.tokens.glass).toBeGreaterThan(0);
      expect(p.tokens.glass).toBeLessThanOrEqual(1);
      expect(p.tokens.blur).toBeGreaterThanOrEqual(0);
      expect(p.tokens.radius).toBeGreaterThanOrEqual(0);
      expect(typeof p.tokens.texture).toBe('boolean');
      // a whole preset is a valid set of overrides, so "customise from preset" can be saved
      expect(validateRecord('settings', { ...defaultSettings(NOW, 'UTC'), themePreset: p.id, themeOverrides: p.tokens }), p.id).toBeNull();
    }
  });
  it('every preset has no contrast warnings', () => {
    for (const p of PRESETS) expect(contrastWarnings(p.tokens), p.id).toEqual([]);
  });
  it('presets are visually distinct (different accents) and all dark', () => {
    expect(new Set(PRESETS.map((p) => p.tokens.accent)).size).toBe(8);
    for (const p of PRESETS) expect(luminance(p.tokens.bg), p.id).toBeLessThan(0.02);
  });
  it('presetById falls back to the default for an unknown id', () => {
    expect(presetById('teal').id).toBe('teal');
    expect(presetById('does-not-exist').id).toBe('ember');
    expect(presetById('').id).toBe('ember');
  });
});

describe('contrast maths', () => {
  it('black on white is 21:1 and the ratio is symmetric', () => {
    expect(contrast('#000', '#fff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#777', '#777')).toBeCloseTo(1, 10);
  });
  it('luminance of the extremes', () => {
    expect(luminance('#000000')).toBe(0);
    expect(luminance('#FFFFFF')).toBeCloseTo(1, 10);
    expect(luminance('#FF0000')).toBeCloseTo(0.2126, 4);
    expect(luminance('#00FF00')).toBeCloseTo(0.7152, 4);
    expect(luminance('#0000FF')).toBeCloseTo(0.0722, 4);
  });
  it('hexToRgb handles 3 and 6 digit forms, any case, and garbage', () => {
    expect(hexToRgb('#FF560D')).toEqual([255, 86, 13]);
    expect(hexToRgb('#ff560d')).toEqual([255, 86, 13]);
    expect(hexToRgb('#abc')).toEqual([170, 187, 204]);
    expect(hexToRgb('zzz')).toEqual([0, 0, 0]);
  });
  it('isHex', () => {
    for (const ok of ['#000', '#FFF', '#ff560d', '#FF560D']) expect(isHex(ok), ok).toBe(true);
    for (const bad of ['FF560D', '#FF560', '#GGGGGG', '#FF560D80', 'red', 'rgb(0,0,0)', '', null, 0xff560d, 'javascript:alert(1)', '#fff;background:url(x)']) {
      expect(isHex(bad), String(bad)).toBe(false);
    }
  });
  it('contrastWarnings names the failing pair with its ratio and requirement', () => {
    const t = resolveTheme('ember', { text: '#2A2826', accent: '#1A1816' });
    const warnings = contrastWarnings(t);
    expect(warnings.map((w) => w.pair)).toEqual(['Main text on card', 'Main text on background', 'Accent on card']);
    for (const w of warnings) expect(w.ratio).toBeLessThan(w.need);
    expect(warnings[0].need).toBe(4.5);
    expect(warnings[2].need).toBe(3);
    // fixing the colours clears them
    expect(contrastWarnings(resolveTheme('ember', { text: '#F8F5F1', accent: '#FF560D' }))).toEqual([]);
  });
  it('warns about a low-contrast secondary text or chart colour', () => {
    expect(contrastWarnings(resolveTheme('ember', { muted: '#2A2826' })).map((w) => w.pair)).toEqual(['Secondary text on card']);
    expect(contrastWarnings(resolveTheme('ember', { chart: '#201E1C' })).map((w) => w.pair)).toEqual(['Chart on card']);
  });
});

describe('resolveTheme and themeVars', () => {
  it('resolveTheme without overrides is the preset', () => {
    expect(resolveTheme('violet')).toEqual(presetById('violet').tokens);
    expect(resolveTheme('violet', {})).toEqual(presetById('violet').tokens);
  });
  it('resolveTheme merges overrides over the preset without mutating it', () => {
    const before = structuredClone(presetById('ember').tokens);
    const t = resolveTheme('ember', { accent: '#12AB56', radius: 8, texture: false, glass: 0.4 });
    expect(t).toMatchObject({ accent: '#12AB56', radius: 8, texture: false, glass: 0.4, bg: '#090807', chart: '#FF560D', blur: before.blur });
    expect(presetById('ember').tokens).toEqual(before);
  });
  it('resolveTheme with an unknown preset still returns a complete theme', () => {
    expect(resolveTheme('gone', { accent: '#123456' })).toEqual({ ...presetById('ember').tokens, accent: '#123456' });
  });
  it('themeVars exposes --accent and --accent-rgb plus every shared token', () => {
    const vars = themeVars(resolveTheme('ember'));
    expect(vars['--accent']).toBe('#FF560D');
    expect(vars['--accent-rgb']).toBe('255 86 13');
    expect(vars).toMatchObject({
      '--bg': '#090807', '--bg-rgb': '9 8 7', '--card': '#151412', '--raised': '#211F1D', '--border': '#34302C', '--text': '#F8F5F1',
      '--muted': '#A39C94', '--chart': '#FF560D', '--chart-rgb': '255 86 13', '--chart-muted': '#4A4541', '--glass': '0.72',
      '--blur': '14px', '--glow': '1', '--radius': '18px', '--texture': '1', '--on-accent': '#FFFFFF',
    });
    for (const [k, v] of Object.entries(vars)) {
      expect(k.startsWith('--'), k).toBe(true);
      expect(v, k).toMatch(/\S/);
    }
  });
  it('themeVars follows overrides (graphs, focus rings and overlays read the same variables)', () => {
    const vars = themeVars(resolveTheme('ember', { accent: '#3B9DFF', chart: '#14C8C0', radius: 6, blur: 0, texture: false }));
    expect(vars).toMatchObject({ '--accent': '#3B9DFF', '--accent-rgb': '59 157 255', '--chart': '#14C8C0', '--chart-rgb': '20 200 192', '--radius': '6px', '--blur': '0px', '--texture': '0' });
  });
  it('every preset produces the same set of variables', () => {
    const keys = Object.keys(themeVars(resolveTheme('ember'))).sort();
    for (const p of PRESETS) expect(Object.keys(themeVars(p.tokens)).sort(), p.id).toEqual(keys);
  });
});

describe('onAccent', () => {
  it('picks dark text for light accents (mono) and white for the default orange', () => {
    expect(onAccent(presetById('mono').tokens.accent)).toBe('#141210');
    expect(onAccent('#FFFFFF')).toBe('#141210');
    expect(onAccent(presetById('ember').tokens.accent)).toBe('#FFFFFF');
    expect(onAccent('#000000')).toBe('#FFFFFF');
    expect(themeVars(presetById('mono').tokens)['--on-accent']).toBe('#141210');
  });
  it('text on the accent keeps at least 3:1 in every preset', () => {
    for (const p of PRESETS) expect(contrast(onAccent(p.tokens.accent), p.tokens.accent), p.id).toBeGreaterThanOrEqual(3);
  });
  it('the mono check mark is readable on its light accent', () => {
    const accent = presetById('mono').tokens.accent;
    expect(contrast(onAccent(accent), accent)).toBeGreaterThan(7);
  });
});
