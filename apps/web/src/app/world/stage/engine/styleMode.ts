/**
 * Look-test style switch parsed from `?style=cozy`.
 * Default `'current'` leaves origin/main rendering completely untouched for side-by-side comparison.
 * Pure TypeScript — zero `three` imports.
 */
export type StyleMode = 'current' | 'cozy';

export function resolveStyleMode(search?: string): StyleMode {
  const qs = search ?? globalThis.location?.search ?? '';
  if (!qs) return 'current';
  return new URLSearchParams(qs).get('style')?.trim().toLowerCase() === 'cozy' ? 'cozy' : 'current';
}

export const isCozyStyle = (): boolean => resolveStyleMode() === 'cozy';
