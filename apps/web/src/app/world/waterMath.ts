import { clamp } from './camera';
import { H, ROW_END, STOPS, type ViewportFit, W, WATER } from './scene';

/**
 * The sea: pure maths for the canvas water behind the places in the row (the Shore, the Surface,
 * Out at sea and the Horizon). `waterPaint.ts` draws it; nothing here touches the DOM.
 *
 * One clipping box (`sheet`) lies in the world's own layer, so it rides the camera one for one for
 * free: it spans the row from the Shore's left edge to the Horizon's overhang, and from the
 * waterline down to the bottom of the screen of the places, where the Shallows' own water takes over.
 * Inside it, one screen-wide window (`windowX`) is kept on the screen, and holds two bands of swell
 * lines. The bands are drawn once as a repeating tile; every camera frame only slides them by a
 * transform, each at its own rate, and a slow CSS drift moves them at rest.
 *
 * Lengths are art units (a place is `W` by `H`) unless a name says `px`.
 */

/** How far past the Horizon's panel the sea runs: the panel's own overhang for a pull past the end (`clip-path` in world.css). */
export const WATER_OVERHANG = 160;

/** The clipping box, in the world layer's pixels. */
export interface Sheet {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the sea lies: from the Shore's left edge to the Horizon's overhang, from the waterline to the foot of the places' screen. */
export function waterSheet(fit: ViewportFit): Sheet {
  const top = (WATER + fit.bleedY) * fit.artScale;
  return {
    left: (STOPS.shore.x / W) * fit.stageW,
    top,
    width: (ROW_END / W) * fit.stageW + WATER_OVERHANG,
    height: Math.max(1, fit.stageH - top),
  };
}

/** One band of swell lines. */
export interface Band {
  key: 'far' | 'near';
  /** Art y of its top, and how far down it runs (the near band runs to the foot of the sheet). */
  top: number;
  span: number;
  /** One repeat of its pattern, in art units. */
  tile: number;
  /** How far it slides for each pixel the camera sails: 1 moves with the world, less trails it, as a farther thing does. */
  parallax: number;
  /** Seconds the slow drift takes to carry it one tile. */
  drift: number;
  /** Strokes: line width, length at the top and at the foot of the band, strongest and weakest alpha, one stroke per this many square art units. */
  line: number;
  wTop: number;
  wFoot: number;
  aTop: number;
  aFoot: number;
  area: number;
  seed: number;
}

/** The two bands for this stage: thin short lines hugging the horizon, and longer ones nearer the boat. */
export function waterBands(fit: ViewportFit): Band[] {
  const foot = H + fit.bleedY;
  return [
    {
      key: 'far',
      top: WATER + 4,
      span: 92,
      tile: 190,
      parallax: 0.6,
      drift: 80,
      line: 1,
      wTop: 8,
      wFoot: 22,
      aTop: 0.2,
      aFoot: 0.1,
      area: 2000,
      seed: 11,
    },
    {
      key: 'near',
      top: WATER + 84,
      span: Math.max(40, foot - (WATER + 84)),
      tile: 280,
      parallax: 1,
      drift: 52,
      line: 1.5,
      wTop: 18,
      wFoot: 64,
      aTop: 0.32,
      aFoot: 0.06,
      area: 9000,
      seed: 29,
    },
  ];
}

/** One swell line, in art units inside its band: `x` across one tile, `y` down from the band's top. */
export interface Stroke {
  x: number;
  y: number;
  w: number;
  a: number;
}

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

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * The same lines every visit for the same band: spread evenly across the tile, thick near the
 * horizon and thinning out with depth, where the light has less left to show. A line that runs past
 * the tile's edge is drawn again one tile on, so the pattern joins.
 */
export function makeStrokes(band: Band): Stroke[] {
  const rnd = mulberry32(band.seed);
  const count = Math.max(1, Math.round((band.tile * band.span) / band.area));
  return Array.from({ length: count }, (_, i) => {
    const t = rnd() ** 1.7;
    return {
      x: ((i + rnd()) / count) * band.tile,
      y: t * band.span,
      w: lerp(band.wTop, band.wFoot, t) * (0.7 + 0.6 * rnd()),
      a: lerp(band.aTop, band.aFoot, t) * (0.6 + 0.4 * rnd()),
    };
  });
}

/** `v` wrapped into `[0, m)`, also for a negative `v`. */
export const wrap = (v: number, m: number): number => ((v % m) + m) % m;

/** Where everything stands for one camera: all in CSS pixels. */
export interface WaterFrame {
  /** The window's left edge inside the sheet: it follows the camera along the sheet, and stays on the screen. */
  windowX: number;
  /** Where each band's left edge sits in the window (zero or less, down to one tile left: the CSS drift takes up to one more, so the canvas is two tiles wider than the screen). */
  bands: number[];
  /** The sheet is wholly off the screen (the camera has dived below it or climbed away). */
  hidden: boolean;
}

/** Where the window and the bands are for a camera `camX` along the row (the world's art units) and `camY` down. */
export function waterFrame(fit: ViewportFit, camX: number, camY: number): WaterFrame {
  const sheet = waterSheet(fit);
  const camPx = (camX / W) * fit.stageW;
  const camPy = (camY / H) * fit.stageH;
  const windowX = clamp(camPx - sheet.left, 0, sheet.width - fit.stageW);
  // Where the window's left edge falls on the screen: zero once the camera is past the sheet's start.
  const onScreen = sheet.left + windowX - camPx;
  const bands = waterBands(fit).map((b) => {
    const tilePx = b.tile * fit.artScale;
    return -wrap(camPx * b.parallax + onScreen, tilePx);
  });
  return {
    windowX,
    bands,
    hidden: sheet.top + sheet.height - camPy <= 0 || sheet.top - camPy >= fit.stageH,
  };
}

/** The gradient's far end, in px down the sheet: the sea is its surface colour at the waterline and its depth colour here (the Shallows' water begins there). */
export function depthPx(fit: ViewportFit): number {
  return (H - WATER) * fit.artScale;
}
