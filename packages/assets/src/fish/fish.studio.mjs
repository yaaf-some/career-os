// WaterLine fish: one small fish with a tapered body, forked tail, dorsal and two pectoral fins, for
// the schools, the gilded fish and the buoy shoals (the game tints it per use). It replaces the
// stretched octahedron.
//
// Axes and units are the game's: +X nose, +Z up, 0.30 long, centred on the origin so the body crosses
// the water line. The game's tail wiggle moves vertices with x < 0, so the tail fin sits at the back.

import { Piece } from '../../studio/kit.mjs';

const SKIN = 0xa0f6e2;
const FIN = 0x6bc7b8;

/** Elliptical ring of `n` points, half-width w (y) and half-height h (z), counter-clockwise from +X. */
const ring = (w, h, n = 6) =>
  Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return [w * Math.cos(a), h * Math.sin(a)];
  });

function fish() {
  const p = new Piece('fish', 7);
  // body: nose, shoulder, belly, then a narrow peduncle for the tail
  p.loftX(
    SKIN,
    [
      { x: 0.15, poly: ring(0.004, 0.006) },
      { x: 0.11, poly: ring(0.022, 0.034) },
      { x: 0.04, poly: ring(0.03, 0.045) },
      { x: -0.05, poly: ring(0.022, 0.034) },
      { x: -0.12, poly: ring(0.008, 0.014) },
    ],
    { jit: 0.04 },
  );
  // tail: a forked fin standing in the x-z plane, rooted inside the peduncle
  p.extrude(
    FIN,
    [
      [-0.1, 0],
      [-0.17, 0.065],
      [-0.145, 0],
      [-0.17, -0.065],
    ],
    -0.004,
    0.004,
    { rot: [Math.PI / 2, 0, 0], jit: 0.04 },
  );
  // dorsal fin, rooted in the back
  p.extrude(
    FIN,
    [
      [0.06, 0.035],
      [-0.03, 0.035],
      [-0.01, 0.085],
    ],
    -0.004,
    0.004,
    { rot: [Math.PI / 2, 0, 0], jit: 0.04 },
  );
  // pectoral fins: small flat blades low on each flank
  for (const side of [-1, 1]) {
    p.extrude(
      FIN,
      [
        [0.07, 0],
        [0.02, 0],
        [0.0, side * 0.045],
      ],
      -0.003,
      0.003,
      { center: [0, side * 0.012, -0.015], jit: 0.04 },
    );
  }
  return p;
}

/** The game rebuilds flat normals on load, so none are stored. */
export const finishOptions = { normals: false, levels: 24 };

export default function make() {
  return [fish()];
}
