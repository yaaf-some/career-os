import { clamp } from './camera';
import type { Sun } from './light';
import { H, STOPS, type Time, W, WATER } from './scene';

/**
 * The far sky: pure maths for the one canvas behind the places (gradient, stars, one big faded moon
 * with tonight's real phase, a soft sun glow by day). `skyPaint.ts` draws it; nothing here touches
 * the DOM. Lengths are the world's art units (a place is `W` by `H`).
 */

/** Where the sky gradient is already nearly full sky (above the Surface), and where it stops mattering. */
export const SKY_TOP = -200;
/** Past the Port's waterline (`PORT_WATER`, 712) the canvas stops painting, so the places below keep their own water. */
export const SKY_END = WATER + 370;

const smooth = (u: number): number => {
  const t = clamp(u, 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/* ---- The moon's real phase ------------------------------------------------------------------ */

const SYNODIC_DAYS = 29.530588853;
/** A new moon: 2000-01-06 18:14 UTC. The mean cycle drifts by up to about 14 hours from the real one, plenty for a faded sky. */
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);

/** Where the moon is in its cycle: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
export function moonPhase(at: Date): number {
  const p = ((at.getTime() - NEW_MOON) / 86_400_000 / SYNODIC_DAYS) % 1;
  return p < 0 ? p + 1 : p;
}

/** How much of the disc is lit, 0 to 1. */
export function illumination(phase: number): number {
  return (1 - Math.cos(2 * Math.PI * phase)) / 2;
}

/**
 * The lit shape: a limb on one side (right while waxing, as seen from the northern hemisphere) and
 * a terminator, a half ellipse whose width is `k` of the radius. `k` is 1 at new (the terminator
 * hugs the lit limb), 0 at a quarter (a straight line) and -1 at full (it hugs the far limb).
 */
export function litShape(phase: number): { litRight: boolean; k: number } {
  return { litRight: phase < 0.5, k: Math.cos(2 * Math.PI * phase) };
}

/* ---- Which body, how bright ----------------------------------------------------------------- */

/** The sun for a chosen light, which carries no real sun with it. */
export const SUN_FOR: Record<Time, Sun> = {
  day: { alt: 40, rising: true },
  dawn: { alt: 4, rising: true },
  dusk: { alt: 4, rising: false },
  night: { alt: -30, rising: false },
};

export interface Bodies {
  /** The sun glow's strength, 0 to 1. */
  sun: number;
  /** The moon's, 0 to 1. The two never add up to more than 1: one body at a time. */
  moon: number;
  stars: number;
}

/** The moon fades in as the sun sets, the stars a little later; by day there is only the sun. */
export function bodies(sun: Sun): Bodies {
  return {
    sun: smooth((sun.alt + 2) / 12),
    moon: 1 - smooth((sun.alt + 10) / 12),
    stars: smooth((-sun.alt - 1) / 11),
  };
}

/* ---- Where they hang ------------------------------------------------------------------------ */

/** How far a far layer slides for each art unit the camera sails along the row (the foreground slides one for one). */
export const FAR_X = 0.08;
/** How far it rises for each art unit the camera dives. A quarter, so up in the Sky place the moon hangs in the open sky between the card and the mist. */
export const FAR_Y = 0.25;
export const STAR_Y = 0.6;
/** The extra trail behind the camera's speed, in seconds: far layers lag the foreground a touch, and settle with it. */
export const TRAIL = 0.05;

/** The row's far end, where the moon's and the sun's drift settles to its base place. */
const FAR_END = STOPS.horizon.x;

export const MOON = { baseX: 215, worldY: 170, r: 40 };

/** Where a far body hangs on screen, in art units from the world's left, for a camera at `camX`, going `vx`. */
export function farX(baseX: number, camX: number, vx = 0): number {
  return baseX + FAR_X * (FAR_END - camX) + TRAIL * vx;
}

/** And down from the Surface's top, for a camera `camArtY` art units down and going `vy` that fast. */
export function farY(worldY: number, camArtY: number, vy = 0, rate = FAR_Y): number {
  return worldY - rate * camArtY + TRAIL * vy;
}

/** The sun: low and to the east at dawn, high and central at noon, low in the west at dusk. */
export function sunSpot(sun: Sun): { x: number; worldY: number } {
  const high = clamp(sun.alt / 50, 0, 1);
  return {
    x: 195 + (sun.rising ? -1 : 1) * 90 * (1 - high),
    worldY: lerp(WATER - 34, 120, clamp(sun.alt / 55, 0, 1)),
  };
}

/** How warm the sun's light is, 0 white to 1 amber: it reddens as it sinks. */
export function sunWarmth(sun: Sun): number {
  return clamp(1 - sun.alt / 18, 0, 1);
}

/* ---- Stars ---------------------------------------------------------------------------------- */

export interface Star {
  /** Across one tile of the field, 0 to 1; the field wraps. */
  u: number;
  /** Down the world, art units from the Surface's top. */
  y: number;
  r: number;
  a: number;
}

/** The field spans from the Sky place's top down to just above the waterline. */
export const STAR_TOP = -800;
export const STAR_BOTTOM = WATER - 40;
/** Art units one tile of the field is wide. */
export const STAR_TILE = 480;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same stars every visit: seeded, so the sky is a place you know. */
export function makeStars(count = 90, seed = 7): Star[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: count }, (_, i) => ({
    u: rnd(),
    y: lerp(STAR_TOP, STAR_BOTTOM, rnd()),
    r: i % 5 === 0 ? 1.4 : 0.9,
    a: 0.35 + 0.5 * rnd(),
  }));
}

/** A star's screen x, wrapped into `[0, span)`: the field slides at `FAR_X` as the camera sails. */
export function starX(u: number, camX: number, span: number, vx = 0): number {
  const x = u * span - FAR_X * 1.5 * camX + TRAIL * vx;
  return ((x % span) + span) % span;
}

/** The screen's art height of the world, for tests and the painter alike: `H` of camera is one screen of `viewH`. */
export const camArtY = (camY: number, viewH: number): number => camY * (viewH / H);

/** The size of one tile of the field for a screen this wide. */
export const starSpan = (viewW: number): number => Math.max(STAR_TILE, viewW + W * 0.2);
