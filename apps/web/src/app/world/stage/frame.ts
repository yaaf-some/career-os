/**
 * The Boat's painted frame and what of it the screen shows (W2). Pure maths, no three.js, so the
 * poster and the live scene crop the frame the same way and a test can hold them to it.
 *
 * The frame is study 2's night scene (`docs/design/art-style.md`): 1920 by 1440 (4:3), painted with
 * quiet extra width at the sides and the story in the central third. A phone shows the centre of
 * the width at full height; a wide screen shows the full width and loses a little sky and deep.
 * Coordinates are frame pixels, origin top left, y down.
 */

export const FRAME = { w: 1920, h: 1440 } as const;

export type Rect = { x: number; y: number; w: number; h: number };

/** Where the story sits: between the boat and the lighthouse, a little under the horizon. */
export const FOCUS = { x: 960, y: 860 } as const;

/** How far the view is pulled in, so the slow sway never shows past the art's edge. */
export const ZOOM = 1.04;

/** The furthest the nearest layer sways from rest, in frame pixels (`SWAY` in `motion`). */
export const SWAY = { x: 9, y: 3 } as const;

/**
 * The night layers, cropped to what each holds (alpha above 4 of 255, plus a few pixels). Drawn in
 * this order: the sea goes under the far layer, so the rocks and the headland's foot stand in the
 * water as in the frame (stacked the other way they drown under the sea's opaque surface).
 * `depth` is how much of the sway each takes: the sky none, the boat all of it.
 */
export const LAYERS = [
  { name: 'sky', rect: { x: 0, y: 0, w: 1920, h: 1440 }, depth: 0 },
  { name: 'sea', rect: { x: 0, y: 664, w: 1920, h: 406 }, depth: 0.45 },
  { name: 'far', rect: { x: 0, y: 529, w: 1920, h: 407 }, depth: 0.2 },
  { name: 'below', rect: { x: 0, y: 1045, w: 1920, h: 395 }, depth: 0.8 },
  { name: 'boat', rect: { x: 659, y: 894, w: 413, h: 435 }, depth: 1 },
] as const;

export type LayerName = (typeof LAYERS)[number]['name'];

/** Points the live light and boat interactions hang on, in frame pixels. */
export const SPOTS = {
  /** The boat rocks about where its keel meets the water. */
  pivot: { x: 790, y: 1050 },
  lantern: { x: 778, y: 958 },
  /** The boat's cabin/stern where the logbook lives. */
  cabin: { x: 760, y: 1018 },
  /** The tip of the fishing rod over the bow, where a cast sets off from. */
  rodTip: { x: 945, y: 952 },
  /** The lantern's reflection, lost when the frame was split into layers, is drawn live here. */
  reflection: { x: 778, y: 1112 },
  lighthouse: { x: 1129, y: 656 },
  /** The drifting mist band sits on the horizon. */
  horizon: 815,
  /** The top of the water seen from below, where the surface rolls. */
  waterline: 1056,
} as const;

/**
 * The part of the frame the screen shows, for a screen `width` by `height` (any unit, only the
 * ratio counts): as tall as the frame on a phone, as wide as it on a wide screen, pulled in by
 * `ZOOM`, centred on `FOCUS` and kept a sway's width inside the frame.
 */
export function view(width: number, height: number): Rect {
  const aspect = width > 0 && height > 0 ? width / height : FRAME.w / FRAME.h;
  let w: number;
  let h: number;
  if (aspect < FRAME.w / FRAME.h) {
    h = FRAME.h / ZOOM;
    w = h * aspect;
  } else {
    w = FRAME.w / ZOOM;
    h = w / aspect;
  }
  // Keep a sway's width of art past every edge, so a layer never slides in from nothing.
  const mx = SWAY.x + 1;
  const my = SWAY.y + 1;
  const x = Math.min(Math.max(FOCUS.x - w / 2, mx), FRAME.w - w - mx);
  const y = Math.min(Math.max(FOCUS.y - h / 2, my), FRAME.h - h - my);
  return { x, y, w, h };
}

/** Maps a point in frame pixels onto CSS pixels inside a `width` by `height` stage. */
export function frameToScreen(fx: number, fy: number, width: number, height: number) {
  const v = view(width, height);
  const scale = width > 0 ? width / v.w : 1;
  return { x: (fx - v.x) * scale, y: (fy - v.y) * scale, scale };
}

/**
 * Where to put the whole frame (as an image) on a screen `width` by `height` in CSS pixels so the
 * part `view` picks fills it: the poster uses this, so it lines up with the first live frame.
 */
export function posterBox(width: number, height: number): Rect {
  const v = view(width, height);
  const scale = width / v.w;
  return { x: -v.x * scale, y: -v.y * scale, w: FRAME.w * scale, h: FRAME.h * scale };
}

/**
 * The slow sway at `t` seconds, in frame pixels for a layer of depth 1: two slow sines, so it
 * never quite repeats and never jerks.
 */
export function sway(t: number): { x: number; y: number } {
  return {
    x: SWAY.x * Math.sin((t * 2 * Math.PI) / 41),
    y: SWAY.y * Math.sin((t * 2 * Math.PI) / 53 + 1.3),
  };
}

/** The boat's bob (frame pixels, up is negative) and roll (radians) at `t` seconds. */
export function bob(t: number): { y: number; roll: number } {
  return {
    y: 3.2 * Math.sin(t * 1.05) + 1.1 * Math.sin(t * 2.3 + 0.7),
    roll: 0.018 * Math.sin(t * 0.85 + 0.4) + 0.006 * Math.sin(t * 1.9),
  };
}
