/**
 * Colour theme: Midnight Aurora (the original dark look), Arctic, Graphite, Daylight (the light look)
 * or Follow system. The choice is a per-browser preference (localStorage), applied on <html> as
 * `data-theme` (dark | light, which the light CSS rules key on) and `data-palette` (the theme id, which
 * the Arctic/Graphite CSS blocks key on). Every colour comes from the CSS tokens in index.css.
 * index.html applies the stored choice before the first paint (no flash) with the same rules, and
 * "system" follows the OS setting live. Older stored values (dark / light) map to Midnight / Daylight.
 */
export type ThemeChoice = 'midnight' | 'arctic' | 'graphite' | 'daylight' | 'system';
type Mode = 'dark' | 'light';
type ThemeId = Exclude<ThemeChoice, 'system'>;

/** Menu order. `swatches` = background, accent, second accent (shown as three small dots). */
export const THEMES: { id: ThemeChoice; name: string; swatches: [string, string, string] }[] = [
  { id: 'midnight', name: 'Midnight Aurora', swatches: ['#0b1020', '#6d5cff', '#00d4ff'] },
  { id: 'arctic', name: 'Arctic', swatches: ['#061416', '#06b6d4', '#2dd4bf'] },
  { id: 'graphite', name: 'Graphite', swatches: ['#0e0f11', '#52525b', '#e4e4e7'] },
  { id: 'daylight', name: 'Daylight', swatches: ['#f4f6fb', '#5b4be0', '#0b7591'] },
  { id: 'system', name: 'Follow system', swatches: ['#0b1020', '#f4f6fb', '#6d5cff'] },
];
const MODE: Record<ThemeId, Mode> = { midnight: 'dark', arctic: 'dark', graphite: 'dark', daylight: 'light' };
const KEY = 'imx-theme';
const LEGACY: Record<string, ThemeChoice> = { dark: 'midnight', light: 'daylight' };

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY) ?? '';
    if (THEMES.some((t) => t.id === v)) return v as ThemeChoice;
    return LEGACY[v] ?? 'midnight';
  } catch {
    return 'midnight';
  }
}

const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

function resolve(c: ThemeChoice): ThemeId {
  if (c === 'system') return media?.matches ? 'daylight' : 'midnight';
  return c;
}

let fadeTimer: ReturnType<typeof setTimeout> | undefined;

function apply(c: ThemeChoice, fade = false) {
  const id = resolve(c);
  const root = document.documentElement;
  if (fade) {
    root.classList.add('theme-fade');
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => root.classList.remove('theme-fade'), 250);
  }
  root.dataset.theme = MODE[id];
  root.dataset.palette = id;
  root.style.colorScheme = MODE[id];
}

let current: ThemeChoice = read();
const listeners = new Set<(c: ThemeChoice) => void>();
media?.addEventListener?.('change', () => { if (current === 'system') apply(current, true); });

export function getTheme(): ThemeChoice {
  return current;
}

export function setTheme(c: ThemeChoice) {
  current = c;
  try { localStorage.setItem(KEY, c); } catch { /* private mode: still applies for this visit */ }
  apply(c, true);
  listeners.forEach((fn) => fn(c));
}

export function onThemeChange(fn: (c: ThemeChoice) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

apply(current);
