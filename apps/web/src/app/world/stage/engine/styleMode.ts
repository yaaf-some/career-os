/**
 * Style switch parsed from `?style=current` (old look).
 * Default `'cozy'` enables the Dredge-inspired stylized look across the bay.
 * Pure TypeScript — zero `three` imports.
 */
export type StyleMode = 'current' | 'cozy';

export function resolveStyleMode(search?: string): StyleMode {
  const qs = search ?? globalThis.location?.search ?? '';
  if (!qs) return 'cozy';
  return new URLSearchParams(qs).get('style')?.trim().toLowerCase() === 'current'
    ? 'current'
    : 'cozy';
}

export const isCozyStyle = (): boolean => resolveStyleMode() === 'cozy';
