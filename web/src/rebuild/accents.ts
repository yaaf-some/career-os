/** The twelve accents the owner can pick from. Colours live in rebuild.css (`--c-<id>*`). */
export const ACCENTS = [
  { id: 'cobalt', label: 'Cobalt' },
  { id: 'violet', label: 'Ultraviolet' },
  { id: 'emerald', label: 'Emerald' },
  { id: 'tangerine', label: 'Tangerine' },
  { id: 'chartreuse', label: 'Chartreuse' },
  { id: 'sky', label: 'Sky' },
  { id: 'red', label: 'Red' },
  { id: 'rose', label: 'Rose' },
  { id: 'teal', label: 'Teal' },
  { id: 'gold', label: 'Gold' },
  { id: 'plum', label: 'Plum' },
  { id: 'graphite', label: 'Graphite' },
] as const;

export type AccentId = (typeof ACCENTS)[number]['id'];

export const DEFAULT_ACCENT: AccentId = 'cobalt';

/** Own key: the live app's accent presets use `career-os-accent`. */
export const ACCENT_KEY = 'career-os-rb-accent';

const isAccent = (value: unknown): value is AccentId => ACCENTS.some((a) => a.id === value);

/** The saved accent, or the default when nothing valid is saved or storage is unavailable. */
export function readAccent(): AccentId {
  try {
    const saved = localStorage.getItem(ACCENT_KEY);
    return isAccent(saved) ? saved : DEFAULT_ACCENT;
  } catch {
    return DEFAULT_ACCENT;
  }
}

export function saveAccent(id: AccentId): void {
  try {
    localStorage.setItem(ACCENT_KEY, id);
  } catch {
    // Private mode: the choice lasts for this visit only.
  }
}
