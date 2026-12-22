// Theme presets and the token → CSS variable mapping. Every component reads
// colours from these variables, so charts, focus rings and overlays follow the theme.
import type { ThemeTokens } from './types';

export interface ThemePreset {
  id: string;
  name: string;
  tokens: ThemeTokens;
}

const base = { glass: 0.72, blur: 14, glow: 1, radius: 18, texture: true };

export const PRESETS: ThemePreset[] = [
  { id: 'ember', name: 'Ember Orange', tokens: { ...base, bg: '#090807', card: '#151412', raised: '#211F1D', border: '#34302C', text: '#F8F5F1', muted: '#A39C94', accent: '#FF560D', chart: '#FF560D', chartMuted: '#4A4541' } },
  { id: 'amber', name: 'Amber Gold', tokens: { ...base, bg: '#0A0906', card: '#161410', raised: '#22201A', border: '#383225', text: '#FAF6EC', muted: '#A69F8E', accent: '#F5A300', chart: '#F5A300', chartMuted: '#4B463B' } },
  { id: 'emerald', name: 'Emerald Green', tokens: { ...base, bg: '#060A08', card: '#101613', raised: '#1A221E', border: '#27352E', text: '#F0F7F3', muted: '#93A39A', accent: '#1FCF7C', chart: '#1FCF7C', chartMuted: '#3A4841' } },
  { id: 'arctic', name: 'Arctic Blue', tokens: { ...base, bg: '#06080B', card: '#101419', raised: '#1A1F27', border: '#29313D', text: '#F1F5FA', muted: '#939DAA', accent: '#3B9DFF', chart: '#3B9DFF', chartMuted: '#3B434F' } },
  { id: 'violet', name: 'Royal Violet', tokens: { ...base, bg: '#08070C', card: '#14121A', raised: '#1F1C28', border: '#322D40', text: '#F5F2FA', muted: '#9E97AD', accent: '#8B5CFF', chart: '#8B5CFF', chartMuted: '#433D52' } },
  { id: 'rose', name: 'Rose Pink', tokens: { ...base, bg: '#0B0708', card: '#181113', raised: '#241A1D', border: '#3B2A2F', text: '#FAF1F3', muted: '#AB969B', accent: '#FF4D7E', chart: '#FF4D7E', chartMuted: '#4F3D42' } },
  { id: 'teal', name: 'Ocean Teal', tokens: { ...base, bg: '#060A0A', card: '#0F1616', raised: '#192222', border: '#263636', text: '#EFF7F7', muted: '#92A4A4', accent: '#14C8C0', chart: '#14C8C0', chartMuted: '#394949' } },
  { id: 'mono', name: 'Monochrome', tokens: { ...base, glow: 0.45, bg: '#080808', card: '#141414', raised: '#202020', border: '#333333', text: '#F5F5F5', muted: '#9E9E9E', accent: '#EDEDED', chart: '#EDEDED', chartMuted: '#454545' } },
];

export const DEFAULT_PRESET = 'ember';

export function presetById(id: string): ThemePreset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

export function resolveTheme(presetId: string, overrides: Partial<ThemeTokens> = {}): ThemeTokens {
  return { ...presetById(presetId).tokens, ...overrides };
}

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function isHex(s: unknown): s is string {
  return typeof s === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s);
}

function lin(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio 1..21 */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export interface ContrastWarning {
  pair: string;
  ratio: number;
  need: number;
}

export function contrastWarnings(t: ThemeTokens): ContrastWarning[] {
  const checks: Array<[string, string, string, number]> = [
    ['Main text on card', t.text, t.card, 4.5],
    ['Main text on background', t.text, t.bg, 4.5],
    ['Secondary text on card', t.muted, t.card, 3],
    ['Accent on card', t.accent, t.card, 3],
    ['Chart on card', t.chart, t.card, 3],
  ];
  return checks
    .map(([pair, fg, bg, need]) => ({ pair, ratio: contrast(fg, bg), need }))
    .filter((c) => c.ratio < c.need);
}

/** Text colour to put on top of the accent (button labels, check marks). */
export function onAccent(accent: string): string {
  // White while it keeps at least 3:1 on the accent (the reference look); dark text otherwise.
  return contrast('#FFFFFF', accent) >= 3 ? '#FFFFFF' : '#141210';
}

export function themeVars(t: ThemeTokens): Record<string, string> {
  const rgb = (h: string) => hexToRgb(h).join(' ');
  return {
    '--bg': t.bg,
    '--bg-rgb': rgb(t.bg),
    '--card': t.card,
    '--card-rgb': rgb(t.card),
    '--raised': t.raised,
    '--raised-rgb': rgb(t.raised),
    '--border': t.border,
    '--border-rgb': rgb(t.border),
    '--text': t.text,
    '--text-rgb': rgb(t.text),
    '--muted': t.muted,
    '--muted-rgb': rgb(t.muted),
    '--accent': t.accent,
    '--accent-rgb': rgb(t.accent),
    '--on-accent': onAccent(t.accent),
    '--chart': t.chart,
    '--chart-rgb': rgb(t.chart),
    '--chart-muted': t.chartMuted,
    '--glass': String(t.glass),
    '--blur': `${t.blur}px`,
    '--glow': String(t.glow),
    '--radius': `${t.radius}px`,
    '--texture': t.texture ? '1' : '0',
  };
}

export function applyTheme(t: ThemeTokens, el: HTMLElement = document.documentElement): void {
  const vars = themeVars(t);
  for (const k of Object.keys(vars)) el.style.setProperty(k, vars[k]);
}
