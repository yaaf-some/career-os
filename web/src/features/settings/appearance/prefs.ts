/**
 * Accent color and density, stored per device. `index.html` applies both before
 * first paint, so its keys must match these.
 */
export const ACCENTS = [
  { value: 'terracotta', label: 'Terracotta' },
  { value: 'ocean', label: 'Ocean' },
  { value: 'forest', label: 'Forest' },
  { value: 'plum', label: 'Plum' },
  { value: 'berry', label: 'Berry' },
] as const;

export const DENSITIES = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
] as const;

export type Accent = (typeof ACCENTS)[number]['value'];
export type Density = (typeof DENSITIES)[number]['value'];

export const ACCENT_KEY = 'career-os-accent';
export const DENSITY_KEY = 'career-os-density';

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

export const readAccent = (): Accent => read<Accent>(ACCENT_KEY, ACCENTS);
export const readDensity = (): Density => read<Density>(DENSITY_KEY, DENSITIES);

export function saveAccent(accent: Accent): void {
  document.documentElement.dataset.accent = accent;
  write(ACCENT_KEY, accent);
}

export function saveDensity(density: Density): void {
  document.documentElement.dataset.density = density;
  write(DENSITY_KEY, density);
}
