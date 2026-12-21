// WaterLine deep leviathan, in three pieces the game strings into its 10 segments: `head` (first),
// `body` (eight times, with a dorsal ridge) and `tail` (last, with a fluke). Each fits the unit box
// (x, y, z within about 1) of the octahedron it replaces, because the game scales every segment by
// (3.25 r, 1.2 r, 1.55 r) as before. The game tints it flat and lets the sonar glow through, so only
// the shape matters here.
//
// Axes and units: +X forward, +Z up, each piece centred on its own origin, crossing the water line.

import { Piece } from '../../studio/kit.mjs';

const HIDE = 0x072129;
const RIDGE = 0x0b3a44;

/** Elliptical ring of `n` points: half-width w (y), half-height h (z), counter-clockwise from +X. */
const ring = (w, h, n = 8) =>
  Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return [w * Math.cos(a), h * Math.sin(a)];
  });

function head() {
  const p = new Piece('head', 11);
  p.loftX(
    HIDE,
    [
      { x: 1, poly: ring(0.42, 0.34) },
      { x: 0.4, poly: ring(0.88, 0.74) },
      { x: -0.25, poly: ring(1.0, 0.9) },
      { x: -1, poly: ring(0.62, 0.56) },
    ],
    { jit: 0.03 },
  );
  // lower jaw: a wedge under the snout, rooted in the head
  p.box(HIDE, [0.5, 0, -0.5], [1.0, 0.7, 0.3], { jit: 0.03 });
  // two swept-back horns on the brow
  for (const side of [-1, 1]) {
    p.cyl(RIDGE, [-0.15, side * 0.42, 0.98], 0.16, 0.02, 0.8, { seg: 5, rot: [0, -0.8, 0], jit: 0.03 });
  }
  return p;
}

function body() {
  const p = new Piece('body', 12);
  p.loftX(
    HIDE,
    [
      { x: 1, poly: ring(0.6, 0.5) },
      { x: 0.5, poly: ring(0.92, 0.82) },
      { x: 0, poly: ring(1.0, 0.9) },
      { x: -0.5, poly: ring(0.92, 0.82) },
      { x: -1, poly: ring(0.6, 0.5) },
    ],
    { jit: 0.03 },
  );
  // dorsal crest: a low rounded swell with the same height at both ends, so ten segments read as one
  // continuous spine rather than a row of saw teeth
  const crest = [];
  for (let i = 0; i <= 8; i++) {
    const x = -1 + i / 4;
    crest.push([x, 0.72 + 0.34 * Math.cos((x * Math.PI) / 2) ** 2]);
  }
  crest.unshift([-1, 0.5]);
  crest.push([1, 0.5]);
  p.extrude(RIDGE, crest, -0.14, 0.14, { rot: [Math.PI / 2, 0, 0], jit: 0.02 });
  return p;
}

function tail() {
  const p = new Piece('tail', 13);
  p.loftX(
    HIDE,
    [
      { x: 1, poly: ring(0.6, 0.5) },
      { x: 0.2, poly: ring(0.5, 0.42) },
      { x: -0.5, poly: ring(0.2, 0.18) },
    ],
    { jit: 0.03 },
  );
  // fluke: a forked blade lying across the lateral axis, rooted in the stub
  p.extrude(
    RIDGE,
    [
      [-0.2, 0.2],
      [-0.55, 0.9],
      [-1, 1],
      [-0.78, 0],
      [-1, -1],
      [-0.55, -0.9],
      [-0.2, -0.2],
    ],
    -0.06,
    0.06,
    { jit: 0.03 },
  );
  return p;
}

/** The game rebuilds flat normals on load, so none are stored. */
export const finishOptions = { normals: false, levels: 24 };

export default function make() {
  return [head(), body(), tail()];
}
