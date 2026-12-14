import { hexToRgb, mixRgb, type Rgb } from './colour';
import type { Time } from './scene';

/**
 * The world's light. It follows the sun: where the sun stands over the owner's coarse location
 * decides how far each colour is from its day value to its night value, so the sky is dark at 18:13
 * in a December evening in Tel Aviv instead of waiting for a clock hour. Without a location it
 * falls back to a sun that rises at 06:00 and sets at 18:00. A chosen light (day, dawn, dusk, night)
 * is its palette exactly.
 *
 * The palettes are the world's tokens (`--w-*` in world.css). They are set inline on the world, and
 * the registered `@property` colours ease between them over a couple of seconds.
 */

export interface Place {
  lat: number;
  lon: number;
}

/** How high the sun stands, in degrees above the horizon (negative: below it), and whether it is climbing. */
export interface Sun {
  alt: number;
  rising: boolean;
}

const RAD = Math.PI / 180;

/** The sun over `place` at `at`, by the NOAA low-precision formulas (good to a degree, plenty for a sky). */
export function sunAt(at: Date, place: Place): Sun {
  const start = Date.UTC(at.getUTCFullYear(), 0, 0);
  const n = Math.floor((at.getTime() - start) / 86_400_000);
  const decl = 23.44 * RAD * Math.sin((2 * Math.PI * (284 + n)) / 365);
  const b = (2 * Math.PI * (n - 81)) / 364;
  const equation = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const utc = at.getUTCHours() + at.getUTCMinutes() / 60 + at.getUTCSeconds() / 3600;
  const solar = (((utc + place.lon / 15 + equation / 60) % 24) + 24) % 24;
  const hourAngle = 15 * (solar - 12) * RAD;
  const lat = place.lat * RAD;
  const alt = Math.asin(
    Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle),
  );
  return { alt: alt / RAD, rising: solar < 12 };
}

/** With no location: a sun that rises at 06:00, peaks at noon and sets at 18:00 on the owner's own clock. */
export function sunFromClock(at: Date): Sun {
  const h = at.getHours() + at.getMinutes() / 60;
  return { alt: 50 * Math.sin((Math.PI * (h - 6)) / 12), rising: h < 12 };
}

/** The four named lights are the coarse reading of the sun, for the things that only need to know day from night. */
export function timeOf(sun: Sun): Time {
  if (sun.alt > 8) return 'day';
  if (sun.alt > -5) return sun.rising ? 'dawn' : 'dusk';
  return 'night';
}

type Tokens = {
  sky: string;
  skylow: string;
  far: string;
  sea: string;
  deep: string;
  ink: string;
  lamp: string;
  paper: string;
  text: string;
  textsoft: string;
  hud: string;
  hudsoft: string;
  line: string;
  fog: string;
  tower: string;
  abyss: string;
  sand: string;
  sanddark: string;
  kelp: string;
  floor: string;
  board: string;
  glass: string;
  ice: string;
  wood: string;
  woodlit: string;
  chalk: string;
};
type Palette = Tokens & { glow: number; snow: number };

const DAY: Palette = {
  sky: '#cfe0db',
  skylow: '#eef2ea',
  far: '#a7c3bd',
  sea: '#4c8a88',
  deep: '#123c44',
  ink: '#1b3236',
  lamp: '#f0ad55',
  paper: '#f3e9d2',
  text: '#1f2a22',
  textsoft: '#5c5a48',
  hud: '#0b2a31',
  hudsoft: '#46666b',
  line: '#eaf2ec',
  fog: '#f4f6ef',
  tower: '#f4eee0',
  abyss: '#06232b',
  sand: '#eadcb9',
  sanddark: '#cdb991',
  kelp: '#2f5f4a',
  floor: '#34463f',
  board: '#efe2c8',
  glass: '#a7c8b9',
  ice: '#e6f4f2',
  wood: '#4a3626',
  woodlit: '#7a5a3e',
  chalk: '#f0e8d2',
  glow: 0.22,
  snow: 0.4,
};
const DAWN: Palette = {
  ...DAY,
  sky: '#d3cedb',
  skylow: '#f3d9c6',
  far: '#a8afbd',
  sea: '#52818a',
  deep: '#143a46',
  ink: '#222f3a',
  paper: '#f2e8d6',
  text: '#202631',
  textsoft: '#5b5866',
  hud: '#1b2836',
  hudsoft: '#53627a',
  line: '#f1ecef',
  fog: '#f2eaea',
  tower: '#f1e9e2',
  abyss: '#06212b',
  sand: '#e4d4bf',
  sanddark: '#c6b098',
  kelp: '#2e5a4c',
  floor: '#32433f',
  glow: 0.4,
};
const DUSK: Palette = {
  ...DAY,
  sky: '#b9b3a5',
  skylow: '#ecc9a0',
  far: '#8a9b96',
  sea: '#3b6e70',
  deep: '#0e3037',
  ink: '#16272a',
  lamp: '#f3a73c',
  paper: '#efe1c4',
  text: '#221b10',
  textsoft: '#5e5340',
  hud: '#14262a',
  hudsoft: '#3f5357',
  line: '#e9e1cf',
  fog: '#e7d9c3',
  tower: '#e9dfcb',
  abyss: '#051d23',
  sand: '#dcc49c',
  sanddark: '#b89d74',
  kelp: '#294f3f',
  floor: '#2c3c36',
  wood: '#3a2b1e',
  woodlit: '#9a6b3c',
  chalk: '#f0e4c8',
  glow: 0.6,
};
const NIGHT: Palette = {
  ...DAY,
  sky: '#0b2026',
  skylow: '#17353b',
  far: '#1d3a40',
  sea: '#0e3840',
  deep: '#03131a',
  ink: '#041216',
  lamp: '#f3a73c',
  paper: '#d8c8a2',
  text: '#1f180b',
  textsoft: '#5a4d33',
  hud: '#dff1ec',
  hudsoft: '#9cc4bf',
  line: '#9cc4bf',
  fog: '#2a4a50',
  tower: '#2b464b',
  abyss: '#020b0e',
  sand: '#34483f',
  sanddark: '#243630',
  kelp: '#163a2f',
  floor: '#1d2b27',
  board: '#d6c49b',
  glass: '#4f7b78',
  ice: '#b9d9dc',
  wood: '#20180f',
  woodlit: '#b07a3c',
  chalk: '#d4c9ac',
  glow: 1,
  snow: 0.55,
};

const NAMED: Record<Time, Palette> = { day: DAY, dawn: DAWN, dusk: DUSK, night: NIGHT };

/** The sun's height at which the sky is fully its twilight colours, full night below `NIGHT_ALT`, full day above `DAY_ALT`. */
const NIGHT_ALT = -9;
const TWILIGHT_ALT = 1;
const DAY_ALT = 14;

const mix = (a: string, b: string, t: number): string =>
  a === b || t <= 0 ? a : t >= 1 ? b : `color-mix(in oklab, ${b} ${Math.round(t * 100)}%, ${a})`;
const lerp = (a: number, b: number, t: number): number =>
  t <= 0 ? a : t >= 1 ? b : Math.round((a + (b - a) * t) * 1000) / 1000;

/**
 * The ink drawn straight onto the sky is light at night and dark by day. Blended like the rest it
 * would pass through a grey the sky matches, so it flips over a short stretch of the twilight
 * instead, where the sky is mid-tone and either ink reads about the same.
 */
const INK = new Set<keyof Palette>(['hud', 'hudsoft', 'line']);
const FLIP_FROM = 0.52;
const FLIP_TO = 0.58;
const flip = (t: number): number => Math.min(1, Math.max(0, (t - FLIP_FROM) / (FLIP_TO - FLIP_FROM)));

function blend(a: Palette, b: Palette, t: number): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const k of Object.keys(a) as (keyof Palette)[]) {
    const x = a[k];
    const y = b[k];
    const at = INK.has(k) && a === NIGHT ? flip(t) : t;
    out[`--w-${k}`] =
      typeof x === 'number' && typeof y === 'number' ? lerp(x, y, at) : mix(String(x), String(y), at);
  }
  return out;
}

/** The two palettes this sun lies between, and how far along from the first to the second: night, then the twilight of the side the sun is on, then day. */
function band(sun: Sun): [Palette, Palette, number] {
  const twilight = sun.rising ? DAWN : DUSK;
  if (sun.alt >= TWILIGHT_ALT) return [twilight, DAY, (sun.alt - TWILIGHT_ALT) / (DAY_ALT - TWILIGHT_ALT)];
  return [NIGHT, twilight, (sun.alt - NIGHT_ALT) / (TWILIGHT_ALT - NIGHT_ALT)];
}

/** The world's colours for this sun. */
export function paletteAt(sun: Sun): Record<string, string | number> {
  return blend(...band(sun));
}

/** A chosen light is its palette exactly. */
export function paletteOf(time: Time): Record<string, string | number> {
  return blend(NAMED[time], NAMED[time], 0);
}

/** The two colours the canvas sky is drawn with, as RGB: the top, and the haze at the waterline. */
export interface SkyColours {
  sky: Rgb;
  skylow: Rgb;
}

const skyOfPalette = (a: Palette, b: Palette, t: number): SkyColours => {
  const u = Math.min(1, Math.max(0, t));
  return {
    sky: mixRgb(hexToRgb(a.sky), hexToRgb(b.sky), u),
    skylow: mixRgb(hexToRgb(a.skylow), hexToRgb(b.skylow), u),
  };
};

/** The sky's colours for this sun: the same bands and palettes as `paletteAt`, so the canvas and the tokens agree. */
export function skyAt(sun: Sun): SkyColours {
  return skyOfPalette(...band(sun));
}

/** And for a chosen light. */
export function skyOf(time: Time): SkyColours {
  return skyOfPalette(NAMED[time], NAMED[time], 0);
}

/** The colours the canvas water is drawn with, as RGB: the surface, the depth it fades to, and the pale of its glints. */
export interface WaterColours {
  sea: Rgb;
  deep: Rgb;
  glint: Rgb;
}

const waterOfPalette = (a: Palette, b: Palette, t: number): WaterColours => {
  const u = Math.min(1, Math.max(0, t));
  return {
    sea: mixRgb(hexToRgb(a.sea), hexToRgb(b.sea), u),
    deep: mixRgb(hexToRgb(a.deep), hexToRgb(b.deep), u),
    glint: mixRgb(hexToRgb(a.skylow), hexToRgb(b.skylow), u),
  };
};

/** The water's colours for this sun: the same bands and palettes as `paletteAt` (`--w-sea`, `--w-deep`, and the sky's haze for its glints). */
export function waterAt(sun: Sun): WaterColours {
  return waterOfPalette(...band(sun));
}

/** And for a chosen light. */
export function waterOf(time: Time): WaterColours {
  return waterOfPalette(NAMED[time], NAMED[time], 0);
}
