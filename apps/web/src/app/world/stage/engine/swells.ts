import { coveShelter } from './sdf';

/**
 * Shared 5-wave directional Gerstner spectrum (`ADR-050`), modulated by analytical 2D Island SDF
 * cove sheltering so sheltered waters near towns & cliffs stay calm while outer water swells.
 *
 * Pure TypeScript — zero `three` imports.
 */

export type GerstnerWave = {
  readonly kx: number;
  readonly kz: number;
  readonly amp: number;
  readonly speed: number;
  readonly steepness: number;
};

export const WAVE_COMPONENTS: readonly GerstnerWave[] = [
  { kx: 0.48, kz: 0.21, amp: 0.088, speed: 1.06, steepness: 0.42 },
  { kx: -0.22, kz: 0.58, amp: 0.062, speed: 0.84, steepness: 0.36 },
  { kx: 0.42, kz: -0.52, amp: 0.036, speed: 1.42, steepness: 0.32 },
  { kx: -0.66, kz: -0.28, amp: 0.022, speed: 1.76, steepness: 0.28 },
  { kx: 0.84, kz: 0.44, amp: 0.014, speed: 2.18, steepness: 0.24 },
];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export const NIGHT_WAVE_BOOST = 1.55;
export function dayWaveBoost(day: number): number {
  return NIGHT_WAVE_BOOST + (1 - NIGHT_WAVE_BOOST) * clamp01(day);
}

function gerstnerDisplacement(px: number, pz: number, t: number, scale: number) {
  let dx = 0;
  let dz = 0;
  for (const w of WAVE_COMPONENTS) {
    const k = Math.hypot(w.kx, w.kz);
    const amp = w.amp * scale;
    const phase = px * w.kx + pz * w.kz + t * w.speed;
    const horiz = amp * w.steepness * Math.cos(phase);
    dx -= horiz * (w.kx / k);
    dz -= horiz * (w.kz / k);
  }
  return { dx, dz };
}

/** 2-step fixed-point inversion of Gerstner horizontal crest pinching so CPU buoyancy matches GPU ocean vertices. */
function invertGerstnerXZ(x: number, z: number, t: number, scale: number) {
  let px = x;
  let pz = z;
  for (let i = 0; i < 2; i++) {
    const { dx, dz } = gerstnerDisplacement(px, pz, t, scale);
    px = x - dx;
    pz = z - dz;
  }
  return { px, pz };
}

/** Wave elevation (world units) at `(x, z)` at time `t` (seconds) and weather `swell` (0..1). */
export function waveHeight(x: number, z: number, t: number, swell: number, amplitude = 1): number {
  const scale = (1 + clamp01(swell) * 1.45) * coveShelter(x, z) * amplitude;
  const { px, pz } = invertGerstnerXZ(x, z, t, scale);
  let y = 0;
  for (const w of WAVE_COMPONENTS) {
    y += Math.sin(px * w.kx + pz * w.kz + t * w.speed) * w.amp;
  }
  return y * scale;
}

/** Wave partial derivatives `(dhdx, dhdz)` at `(x, z)` for analytical hull tilt and shading. */
export function waveSlope(
  x: number,
  z: number,
  t: number,
  swell: number,
  amplitude = 1,
): { dx: number; dz: number } {
  const scale = (1 + clamp01(swell) * 1.45) * coveShelter(x, z) * amplitude;
  const { px, pz } = invertGerstnerXZ(x, z, t, scale);
  let dx = 0;
  let dz = 0;
  let nyDrop = 0;
  for (const w of WAVE_COMPONENTS) {
    const k = Math.hypot(w.kx, w.kz);
    const amp = w.amp * scale;
    const phase = px * w.kx + pz * w.kz + t * w.speed;
    const c = Math.cos(phase) * amp;
    dx += c * w.kx;
    dz += c * w.kz;
    nyDrop += amp * w.steepness * k * Math.sin(phase);
  }
  const ny = Math.max(0.28, 1 - nyDrop);
  return { dx: dx / ny, dz: dz / ny };
}
