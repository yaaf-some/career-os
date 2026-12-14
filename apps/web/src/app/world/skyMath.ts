import { clamp } from './camera';
import { mixRgb, type Rgb } from './colour';
import type { Sun } from './light';
import { H, STOPS, type Time, WATER } from './scene';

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
/**
 * How far behind the camera the far layers look, in seconds. They are placed by a lagged camera (a
 * one-pole filter of the real one), so they trail with the same parallax as everything else, never
 * run against it (a filtered monotone path is monotone), and land exactly where a still camera puts them.
 */
export const TAU = 0.12;

/** The row's far end, where the far layers rest at their base place. */
const FAR_END = STOPS.horizon.x;

export const MOON = { baseX: 215, worldY: 170, r: 40 };

/** How far the whole far sheet is shifted across for a camera at `camX`: one transform moves moon, sun and stars. */
export function farDx(camX: number): number {
  return FAR_X * (FAR_END - camX);
}

/** And up or down, for a camera `camArtY` art units down. */
export function farDy(camArtY: number): number {
  return -FAR_Y * camArtY;
}

/** Where a far body hangs on screen, in art units from the world's left, for a (lagged) camera at `camX`. */
export function farX(baseX: number, camX: number): number {
  return baseX + farDx(camX);
}

/** And down from the Surface's top, for a (lagged) camera `camArtY` art units down. */
export function farY(worldY: number, camArtY: number): number {
  return worldY + farDy(camArtY);
}

/** Where the lagged camera is: `x` along the row, `y` in art units down. */
export interface Lag {
  x: number;
  y: number;
}

/** One step of a one-pole filter: `lag` closes on `target` as if it were `tau` seconds behind. */
export function lagStep(lag: number, target: number, dt: number, tau = TAU): number {
  return lag + (target - lag) * (1 - Math.exp(-Math.max(0, dt) / tau));
}

/** The lagged camera after a frame `dt` seconds long: it follows a moving camera and sits exactly on a still one. */
export function lagFrame(lag: Lag | null, x: number, y: number, still: boolean, dt: number): Lag {
  if (!lag || still) return { x, y };
  return { x: lagStep(lag.x, x, dt), y: lagStep(lag.y, y, dt) };
}

/** The sheet the far canvas paints, in far-space art units (before the shift above). */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Past what a lag or a rubber band could ever reach, so the sheet's edge is never on screen. */
const FAR_MARGIN = 60;
/** How far above the Surface the camera goes (the Sky place, plus the rubber band) in screens. */
const UP_SCREENS = 1.3;

/** The sheet the far canvas must cover for a stage `viewW` by `viewH` art units: every far-space point a screen can show. */
export function farField(viewW: number, viewH: number, bleedX: number, bleedY: number): Rect {
  return {
    x0: -bleedX - FAR_X * FAR_END - FAR_MARGIN,
    y0: -bleedY - FAR_Y * UP_SCREENS * viewH - FAR_MARGIN,
    x1: viewW - bleedX + FAR_MARGIN,
    y1: WATER + FAR_MARGIN,
  };
}

/** The sheet the sky gradient lives on: art y of its top and bottom, so it covers the screen from the Sky place to `SKY_END`. */
export function gradientSpan(viewH: number, bleedY: number): { top: number; bottom: number } {
  return { top: -(UP_SCREENS * viewH + bleedY), bottom: SKY_END };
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

export const MOON_COLOUR: Rgb = [236, 227, 199];
export const SUN_COLOUR: Rgb = [251, 244, 225];
export const WARM_COLOUR: Rgb = [240, 173, 85];

/** The colour of the sun's glow: white at noon, amber as it sinks. */
export function sunTint(sun: Sun): Rgb {
  return mixRgb(SUN_COLOUR, WARM_COLOUR, 0.55 * sunWarmth(sun));
}

/**
 * The light's path on the water at the row's far end (the Horizon, where the far bodies rest at
 * their base place): `x` in art units from the place's left, how `strength` shows (0 to 1) and
 * its colour. One body at a time: the sun's by day, the moon's by night, fainter when the sun is high.
 */
export function lightPath(sun: Sun): { x: number; strength: number; colour: Rgb } {
  const b = bodies(sun);
  if (b.sun >= b.moon) {
    // Strongest with a low sun, which throws the longest path; it is there once the sun is up.
    return {
      x: sunSpot(sun).x,
      strength: smooth((sun.alt + 2) / 6) * (1 - 0.6 * clamp(sun.alt / 50, 0, 1)),
      colour: sunTint(sun),
    };
  }
  return { x: MOON.baseX, strength: b.moon, colour: MOON_COLOUR };
}

/* ---- Stars ---------------------------------------------------------------------------------- */

export interface Star {
  /** Far-space art units: across from the world's left, down from the Surface's top. */
  x: number;
  y: number;
  r: number;
  a: number;
}

/** One star for this many square art units of sheet. */
export const STAR_AREA = 5500;
/** The lowest a star hangs: just above the waterline. */
export const STAR_BOTTOM = WATER - 40;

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

/** The same stars every visit for the same sheet: seeded, spread evenly over it, one per `STAR_AREA`, none below the waterline. */
export function makeStars(field: Rect, seed = 7): Star[] {
  const rnd = mulberry32(seed);
  const bottom = Math.min(field.y1, STAR_BOTTOM);
  const count = Math.round(((field.x1 - field.x0) * (bottom - field.y0)) / STAR_AREA);
  return Array.from({ length: Math.max(0, count) }, (_, i) => ({
    x: lerp(field.x0, field.x1, rnd()),
    y: lerp(field.y0, bottom, rnd()),
    r: i % 5 === 0 ? 1.4 : 0.9,
    a: 0.35 + 0.5 * rnd(),
  }));
}

/** The screen's art height of the world, for tests and the painter alike: `H` of camera is one screen of `viewH`. */
export const camArtY = (camY: number, viewH: number): number => camY * (viewH / H);
