/**
 * Density, stored per device. `index.html` applies it before first paint, so
 * its key must match. (EVO-12 removed the accent picker; an old
 * `career-os-accent` value in storage is ignored.)
 */
export const DENSITIES = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
] as const;

export type Density = (typeof DENSITIES)[number]['value'];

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

export const readDensity = (): Density => read<Density>(DENSITY_KEY, DENSITIES);

export function saveDensity(density: Density): void {
  document.documentElement.dataset.density = density;
  write(DENSITY_KEY, density);
}
