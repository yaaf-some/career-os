// WaterLine town boats (S2-07): a rowing skiff, a harbour ferry and a moored sailing dory. The game
// places the skiff and ferry at the docks and the dory in a small moored fleet (copies, different yaw).
//
// Axes and units: +X bow, +Z up, waterline at z = 0, each piece centred on its own origin.
// Sizes: skiff about 0.9 long, dory about 1.3, ferry about 2.4 (the trawler is about 2).

import { PAL, Piece } from '../../studio/kit.mjs';

const hx = (s) => Number.parseInt(s, 16);
const C = {
  skiff: hx('b9824a'),
  skiff_lo: hx('7e5a38'),
  dory: hx('3f6f7a'),
  dory_lo: hx('2c4d56'),
  ferry: hx('9a3b2a'),
  ferry_lo: hx('5e2a22'),
  cream: hx('d9c9a0'),
  seat: hx('94704a'),
  oar: hx('c9a56b'),
  sail: hx('d8c9a4'),
  roof: hx('3e7a72'),
};

/** A U-shaped open hull section, counter-clockwise in (y, z): top edge, down the left, up the right. */
const section = (w, depth, free) => [
  [w, free],
  [-w, free],
  [-w * 0.96, 0],
  [-w * 0.78, -depth * 0.7],
  [-w * 0.42, -depth],
  [w * 0.42, -depth],
  [w * 0.78, -depth * 0.7],
  [w * 0.96, 0],
];

/** Hull stations from stern (x0) to bow (x1): half-beam follows `beam(t)`, the bow lifts and pinches. */
function hullStations(x0, x1, w, depth, free, n = 7) {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const beam = Math.sin(Math.min(1, 0.3 + t * 1.2) * Math.PI * 0.5) * (t > 0.82 ? 1 - (t - 0.82) * 3.6 : 1);
    const lift = t > 0.7 ? (t - 0.7) * free * 1.4 : 0;
    const poly = section(Math.max(0.05, w * beam), depth * (1 - t * 0.25), free + lift);
    return { x: x0 + (x1 - x0) * t, poly };
  });
}

function skiff() {
  const p = new Piece('skiff', 21);
  p.loftX(C.skiff, hullStations(-0.45, 0.45, 0.2, 0.1, 0.09), { jit: 0.025 });
  // a darker keel strip and a light gunwale line read as two tones of paint
  p.box(C.skiff_lo, [0, 0, -0.1], [0.8, 0.06, 0.03], { jit: 0.02 });
  for (const x of [-0.18, 0.12]) p.box(C.seat, [x, 0, 0.1], [0.07, 0.34, 0.025], { jit: 0.02 });
  // two oars, shipped across the thwarts
  for (const side of [-1, 1]) {
    p.cyl(C.oar, [-0.03, side * 0.27, 0.1], 0.012, 0.012, 0.62, {
      seg: 5,
      rot: [Math.PI / 2, 0, 0.35 * side],
      jit: 0.01,
    });
    p.box(C.oar, [-0.03, side * 0.52, 0.1], [0.12, 0.05, 0.012], { jit: 0.01 });
  }
  return p;
}

function dory() {
  const p = new Piece('dory', 22);
  p.loftX(C.dory, hullStations(-0.65, 0.65, 0.27, 0.13, 0.11), { jit: 0.025 });
  p.box(C.dory_lo, [0, 0, -0.13], [1.2, 0.08, 0.035], { jit: 0.02 });
  p.box(C.cream, [0, 0, 0.115], [1.1, 0.5, 0.012], { jit: 0.01 });
  // mast with a furled sail along the boom, and a stern thwart
  p.cyl(PAL.timber, [0.1, 0, 0.55], 0.018, 0.014, 0.9, { seg: 6, jit: 0.015 });
  p.cyl(C.sail, [-0.12, 0, 0.35], 0.04, 0.04, 0.5, { seg: 6, rot: [0, Math.PI / 2, 0], jit: 0.02 });
  p.box(C.seat, [-0.35, 0, 0.12], [0.09, 0.4, 0.025], { jit: 0.02 });
  // a coil of rope forward
  p.cyl(PAL.rope, [0.42, 0, 0.13], 0.06, 0.06, 0.04, { seg: 8, jit: 0.02 });
  return p;
}

function ferry() {
  const p = new Piece('ferry', 23);
  p.loftX(C.ferry, hullStations(-1.2, 1.2, 0.42, 0.18, 0.17), { jit: 0.03 });
  p.box(C.ferry_lo, [0, 0, -0.17], [2.2, 0.16, 0.05], { jit: 0.02 });
  p.box(C.seat, [-0.05, 0, 0.17], [2.0, 0.7, 0.02], { jit: 0.015 }); // deck
  // cabin amidships with a pitched roof and lit windows
  p.box(C.cream, [-0.1, 0, 0.42], [0.8, 0.5, 0.45], { jit: 0.03 });
  p.prism(C.roof, [-0.1, 0, 0.7], 0.95, 0.12, 0.62, { jit: 0.03 });
  for (const side of [-1, 1]) {
    for (const x of [-0.32, -0.1, 0.12]) p.window(x, side * 0.256, 0.46, 0.14, 0.16, side > 0 ? 0 : Math.PI);
  }
  // funnel and a bench each side of the cabin
  p.cyl(PAL.rust, [-0.5, 0, 0.78], 0.07, 0.06, 0.4, { seg: 8, jit: 0.02 });
  for (const side of [-1, 1]) p.box(C.seat, [0.62, side * 0.22, 0.24], [0.5, 0.06, 0.12], { jit: 0.02 });
  // bollards and a bow lamp post
  for (const x of [-1.05, 1.0]) p.cyl(PAL.iron, [x, 0, 0.23], 0.04, 0.05, 0.1, { seg: 6, jit: 0.015 });
  p.lamppost(1.05, 0, 0.18, 0.4);
  return p;
}

/** The game rebuilds flat normals on load, so none are stored. */
export const finishOptions = { normals: false, levels: 24 };

export default function make() {
  return [skiff(), dory(), ferry()];
}
