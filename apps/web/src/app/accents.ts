/**
 * The four warm lamp colours the owner can pick from, amber by default (#448).
 * Token values live in app.css (`--c-<id>*`); `glow` drives the Boat's lantern in three.js.
 */
export const ACCENTS = [
  { id: 'amber', label: 'Amber', lamp: '#f3a73c', glow: [1, 0.62, 0.24] as const },
  { id: 'tallow', label: 'Tallow', lamp: '#e6b85c', glow: [1, 0.78, 0.36] as const },
  { id: 'hearth', label: 'Hearth', lamp: '#d95d39', glow: [1, 0.44, 0.22] as const },
  { id: 'copper', label: 'Copper', lamp: '#b8683c', glow: [0.94, 0.54, 0.28] as const },
] as const;

export type AccentId = (typeof ACCENTS)[number]['id'];

export const DEFAULT_ACCENT: AccentId = 'amber';

/** Own key: the live app's accent presets use `career-os-accent`. */
export const ACCENT_KEY = 'career-os-app-accent';

const isAccent = (value: unknown): value is AccentId => ACCENTS.some((a) => a.id === value);

/** The saved lamp colour, or amber when nothing valid is saved or storage is unavailable. */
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

export function lampOf(id: AccentId) {
  return ACCENTS.find((a) => a.id === id) ?? ACCENTS[0];
}
