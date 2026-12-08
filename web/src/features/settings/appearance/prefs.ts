/**
 * Density and accent, stored per device. `public/boot.js` applies both before
 * first paint, so the keys and preset names must match.
 */
export const DENSITIES = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
] as const;

export type Density = (typeof DENSITIES)[number]['value'];

export const DENSITY_KEY = 'career-os-density';

/** Accent presets (UI redesign). Each has a `:root[data-accent]` block in index.css;
 * Cobalt is the default and needs none. */
export const ACCENTS = [
  { value: 'cobalt', label: 'Cobalt' },
  { value: 'terracotta', label: 'Terracotta' },
  { value: 'sage', label: 'Sage' },
  { value: 'plum', label: 'Plum' },
  { value: 'graphite', label: 'Graphite' },
] as const;

export type Accent = (typeof ACCENTS)[number]['value'];

export const ACCENT_KEY = 'career-os-accent';

function read<T extends string>(key: string, options: readonly { value: T }[]): T {
  try {
    const raw = window.localStorage.getItem(key);
    const match = options.find((o) => o.value === raw);
    if (match) return match.value;
  } catch {
    // Storage can be blocked; the default still works.
  }
  return options[0].value;
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The choice then lasts until the page is reloaded.
  }
}

export const readDensity = (): Density => read<Density>(DENSITY_KEY, DENSITIES);

export function saveDensity(density: Density): void {
  document.documentElement.dataset.density = density;
  write(DENSITY_KEY, density);
}

export const readAccent = (): Accent => read<Accent>(ACCENT_KEY, ACCENTS);

export function saveAccent(accent: Accent): void {
  if (!ACCENTS.some((a) => a.value === accent)) return;
  if (accent === 'cobalt') delete document.documentElement.dataset.accent;
  else document.documentElement.dataset.accent = accent;
  write(ACCENT_KEY, accent);
}
