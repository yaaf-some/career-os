import { coveShelter } from './sdf';

/**
 * Shared 4-wave coastal directional spectrum (`ADR-049`), modulated by analytical 2D Island SDF
 * cove sheltering so sheltered waters near Harbour & sea stacks stay calm while open water swells.
 *
 * Pure TypeScript — zero `three` imports.
 */

export const WAVE_COMPONENTS = [
  { kx: 0.52, kz: 0.22, amp: 0.064, speed: 1.12 },
  { kx: -0.24, kz: 0.64, amp: 0.046, speed: 0.86 },
  { kx: 0.44, kz: -0.58, amp: 0.028, speed: 1.48 },
  { kx: -0.68, kz: -0.31, amp: 0.018, speed: 1.82 },
] as const;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Wave elevation (world units) at `(x, z)` at time `t` (seconds) and weather `swell` (0..1). */
export function waveHeight(x: number, z: number, t: number, swell: number): number {
  const scale = (1 + clamp01(swell) * 1.45) * coveShelter(x, z);
  let y = 0;
  for (const w of WAVE_COMPONENTS) {
    y += Math.sin(x * w.kx + z * w.kz + t * w.speed) * w.amp;
  }
  return y * scale;
}

/** Wave partial derivatives `(dhdx, dhdz)` at `(x, z)` for analytical hull tilt and shading. */
export function waveSlope(x: number, z: number, t: number, swell: number): { dx: number; dz: number } {
  const scale = (1 + clamp01(swell) * 1.45) * coveShelter(x, z);
  let dx = 0;
  let dz = 0;
  for (const w of WAVE_COMPONENTS) {
    const c = Math.cos(x * w.kx + z * w.kz + t * w.speed) * w.amp;
    dx += c * w.kx;
    dz += c * w.kz;
  }
  return { dx: dx * scale, dz: dz * scale };
}
