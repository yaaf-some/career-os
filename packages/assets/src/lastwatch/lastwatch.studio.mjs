// Last Watch: the lighthouse above Bellwatch and the hamlet stepping up the rock below it, with the
// cut stone stair down to two sheds on a short wharf (approved Field Notes board "Last Watch").
// Origin = the top of the rise (game height 3.2), -Y faces the bay, +X is the right from the bay.
// 1 unit is about 3.5 m. Weathered on purpose: chalk paint gone grey, black slate and tarred boards, green copper.
//
// Build: bash scripts/assets/build.sh lastwatch

import { PAL, Piece } from '../../studio/kit.mjs';

const CHALK = 0xb9b4a4;
const SLATE = 'stone';
const FRONT = Math.PI;

export default function build() {
  let lw = new Piece('footing', 23);
  const pieces = [lw];

  // --- A stone footing that ties tower, cottage and stair into one seated mass ---------------
  lw.box(PAL.stone_dark, [-0.3, 0.2, -0.7], [4.4, 2.8, 1.4], { jit: 0.08, taper: 0.94 });
  lw.box(PAL.stone, [-0.9, 0.9, -0.2], [2.6, 1.6, 0.5], { jit: 0.1 });
  lw.box(PAL.moss, [-1.6, 1.3, -0.02], [1.4, 0.8, 0.08], { jit: 0.1 });

  // --- The tower ----------------------------------------------------------------------------
  lw = new Piece('lighthouse', 23);
  pieces.push(lw);
  const [TX, TY] = [0, 0];
  lw.cyl(CHALK, [TX, TY, 0.45], 0.5, 0.44, 0.9, { seg: 8, jit: 0.03 });
  lw.cyl(CHALK, [TX, TY, 1.2], 0.44, 0.4, 0.62, { seg: 8, jit: 0.03 });
  lw.cyl(CHALK, [TX, TY, 2.05], 0.4, 0.32, 1.1, { seg: 8, jit: 0.03 });
  // gallery, rail and the lantern room
  lw.cyl(PAL.iron, [TX, TY, 2.64], 0.5, 0.5, 0.07, { seg: 8 });
  lw.ring(PAL.iron, [TX, TY, 2.86], 0.46, 0.02, { seg: 8, tseg: 3 });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    lw.box(PAL.iron, [TX + Math.cos(a) * 0.46, TY + Math.sin(a) * 0.46, 2.75], [0.03, 0.03, 0.22], {
      jit: 0.02,
    });
  }
  lw.cyl(PAL.glow, [TX, TY, 2.85], 0.24, 0.24, 0.34, { seg: 8, mat: 'glow', jit: 0 });
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    lw.box(PAL.iron, [TX + Math.cos(a) * 0.245, TY + Math.sin(a) * 0.245, 2.85], [0.03, 0.03, 0.36], {
      jit: 0.01,
    });
  }
  lw.cyl(PAL.copper_dark, [TX, TY, 3.17], 0.3, 0.04, 0.36, { seg: 8, jit: 0.02 });
  lw.box(PAL.iron, [TX, TY, 3.4], [0.03, 0.03, 0.2], { jit: 0.01 });
  lw.anchor('beacon', [TX, TY, 2.85]);
  // door facing the bay, two slit windows up the shaft
  lw.box(PAL.timber_dark, [TX, TY - 0.49, 0.3], [0.2, 0.06, 0.4], { jit: 0.03 });
  lw.window(TX, TY - 0.405, 1.25, 0.09, 0.18, FRONT);
  lw.window(TX, TY - 0.33, 1.95, 0.09, 0.18, FRONT);

  // --- The keeper's cottage -----------------------------------------------------------------
  lw = new Piece('keeper', 24);
  pieces.push(lw);
  lw.house(0, 0, 0, 1.3, 1.0, 0.95, {
    wall: 'timber',
    roof: 'copper',
    facing: FRONT,
    floors: 1,
    windows: 2,
  });
  // A paved lamp stand; the Galewatch wreck uses it.
  lw = new Piece('path', 25);
  pieces.push(lw);
  lw.box(PAL.stone, [0, 0, -0.19], [0.88, 1.1, 0.4], { jit: 0.03 });
  lw.lamppost(-0.32, -0.25, 0, 0.75);

  // A slab ramp down a shoulder of rock; the Galewatch wreck uses it.
  const offsets = [
    0, 0.14, 0.31, 0.45, 0.58, 0.74, 0.95, 1.13, 1.24, 1.29, 1.32, 1.36, 1.44, 1.52, 1.55, 1.51,
  ];
  const run = 0.217;
  const fall = 2.6 / 16;
  lw = new Piece('ramp', 27);
  pieces.push(lw);
  for (let i = 0; i < 16; i += 2) {
    lw.box(
      PAL.stone,
      [run * (i + 0.5), 0.12 - offsets[i + 1], -(i + 1.5) * fall - 0.17],
      [run * 2 - 0.003, 1.03, 0.36],
    );
  }
  lw = new Piece('landing', 28);
  pieces.push(lw);
  lw.box(PAL.timber, [0, 0, -0.07], [0.94, 1.12, 0.16]);
  for (const x of [-0.36, 0.36]) lw.box(PAL.timber_dark, [x, -0.44, -0.76], [0.12, 0.12, 1.42]);
  lw = pieces[0];
  // --- Rocks at the foot of the cliff, and moss where the spray reaches --------------------
  [
    [-2.2, -0.9, -0.5],
    [-1.4, -1.35, -0.75],
    [1.9, 1.2, -0.45],
  ].forEach(([x, y, z], k) => {
    lw.box(k % 2 ? PAL.stone : PAL.stone_dark, [x, y, z], [0.9, 0.7, 0.8], {
      rot: [0.1 * k, 0.15, 0.4 * k],
      jit: 0.12,
    });
  });
  // Distant silhouettes retain the beacon and band without small rails or window frames.
  lw = new Piece('distant_tower', 29);
  pieces.push(lw);
  lw.cyl(CHALK, [0, 0, 0.45], 0.5, 0.44, 0.9, { seg: 6 });
  lw.cyl(CHALK, [0, 0, 1.2], 0.44, 0.4, 0.62, { seg: 6 });
  lw.cyl(CHALK, [0, 0, 2.05], 0.4, 0.32, 1.1, { seg: 6 });
  lw.cyl(PAL.iron, [0, 0, 2.64], 0.5, 0.5, 0.09, { seg: 6 });
  lw.cyl(PAL.glow, [0, 0, 2.85], 0.24, 0.24, 0.36, { seg: 6, mat: 'glow' });
  lw.cyl(PAL.copper_dark, [0, 0, 3.17], 0.3, 0.04, 0.36, { seg: 6 });
  lw.anchor('beacon', [0, 0, 2.85]);
  hamlet(pieces);
  return pieces;
}

// --- The hamlet, the wharf and their distant silhouettes ---------------------------------------
// The `terraces`, `climb` and `rack` pieces are placed at the rise's origin, so their coordinates
// are the layout's own: x right from the bay, y = minus the layout's z, z up.
function hamlet(pieces) {
  const add = (name, seed) => {
    const p = new Piece(name, seed);
    pieces.push(p);
    return p;
  };

  // Basalt ledges with grass on top, so the houses climb the rock a few at a time. Columns are
  // [x, back, top, radius]; each runs down into the rise or the sea.
  let p = add('terraces', 31);
  const column = (x, back, top, r, foot, i) => {
    p.cyl(i % 3 === 1 ? PAL.stone : PAL.stone_dark, [x, back, (top + foot) / 2], r * 1.12, r, top - foot, {
      seg: 5,
      jit: 0.05,
      rot: [0, 0, i * 1.3],
    });
    p.cyl(i % 2 ? PAL.moss : PAL.moss_light, [x, back, top - 0.02], r * 1.34, r * 0.9, 0.18, {
      seg: 5,
      jit: 0.08,
      rot: [0, 0, i * 1.3],
    });
  };
  [
    // the low ledge over the wharf, and the broken rock stepping down beside it
    [-2.0, -3.45, -1.08, 0.62, -3.6],
    [-2.65, -3.2, -0.75, 0.4, -3.6],
    [-1.4, -3.7, -1.75, 0.34, -3.6],
    [-3.15, -3.6, -2.0, 0.42, -3.6],
    // shoulders either side of the stair
    [-3.0, -2.05, 0.42, 0.5, -3.6],
    [-3.45, -1.0, 0.95, 0.42, -3.6],
    [-0.75, -3.05, -0.72, 0.34, -3.6],
    [0.95, -3.25, -0.95, 0.38, -3.6],
    [1.45, -2.75, -0.25, 0.32, -3.6],
    [2.45, -2.05, 0.18, 0.4, -3.6],
    // the middle shelf, the upper shelf and the tower's crag
    [-0.85, -0.45, 1.25, 0.66, 0],
    [-0.2, -0.05, 0.95, 0.4, 0],
    [0.3, 1.25, 1.95, 0.72, 0],
    [1.0, 1.55, 1.7, 0.46, 0],
    [1.9, 1.35, 2.68, 0.72, 0],
    [2.45, 0.8, 2.05, 0.4, 0],
    [1.35, 1.9, 2.25, 0.4, 0],
  ].forEach(([x, back, top, r, foot], i) => {
    column(x, back, top, r, foot, i);
  });

  // One stair from the landing to the tower: stone treads that overlap, a rail on the open side
  // and three lamps. Points are [x, back, height].
  const PATH = [
    [1.25, -4.5, -2.22],
    [-0.55, -3.95, -1.05],
    [0.35, -2.75, 0.45],
    [-0.05, -1.45, 0.75],
    [0.45, -0.5, 1.6],
    [0.95, 0.35, 1.95],
    [1.6, 0.75, 2.68],
  ];
  const flight = (q, a, b, n) => {
    const yaw = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const run = Math.hypot(b[0] - a[0], b[1] - a[1]) / n;
    const rise = (b[2] - a[2]) / n;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const at = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const top = a[2] + rise * (i + 1);
      // Two near-identical tones keep each tread its own box (one colour unions into more triangles).
      q.box(i % 2 ? 0x9a8f78 : 0x938871, [...at, top - rise / 2 - 0.08], [run + 0.14, 0.46, rise + 0.2], {
        rot: [0, 0, yaw],
        jit: 0,
      });
    }
  };
  // The open (bay) side of a flight: offset toward smaller `back`.
  const side = (a, b, up) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const k = (dx > 0 ? 0.25 : -0.25) / Math.hypot(dx, dy);
    return [a, b].map(([x, y, z]) => [x + dy * k, y - dx * k, z + up]);
  };
  // Two pieces, to stay under the per-piece triangle cap.
  const lower = add('climb', 26);
  const upper = add('climb_top', 28);
  const part = (i) => (i < 3 ? lower : upper);
  PATH.slice(1).forEach((b, i) => {
    const a = PATH[i];
    const n = Math.max(3, Math.round(Math.abs(b[2] - a[2]) / 0.14));
    const stair = part(i);
    flight(stair, a, b, n);
    const [ra, rb] = side(a, b, 0.34);
    stair.cylBetween(PAL.rope, ra, rb, 0.05, 0.05, { seg: 4, jit: 0.01 });
    for (const t of [0, 0.5, 1]) {
      const at = ra.map((v, k) => v + (rb[k] - v) * t);
      stair.box(PAL.timber_dark, [at[0], at[1], at[2] - 0.2], [0.085, 0.085, 0.44], { jit: 0.02 });
    }
    // a pier of rock under the middle of the flight
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 - 0.12];
    stair.cyl(PAL.stone_dark, [mid[0], mid[1], (mid[2] - 3.6) / 2], 0.24, 0.18, mid[2] + 3.6, { seg: 5 });
  });
  // the walk out to the low ledge
  flight(lower, [-0.55, -3.95, -1.05], [-1.6, -3.6, -1.06], 5);
  // Lamp posts stand in the rail line, so the rail holds them.
  for (const i of [3, 5]) {
    const [[x, back, z]] = side(PATH[i], PATH[i + 1], 0);
    const stair = part(i);
    stair.box(PAL.iron, [x, back, z + 0.35], [0.05, 0.05, 0.9]);
    stair.lantern([x, back, z + 0.85], 0.1);
  }

  // Far off the stair is one slab per flight.
  const ramp = add('climb_far', 27);
  PATH.slice(1).forEach((b, i) => {
    const a = PATH[i];
    ramp.cylBetween(PAL.stone, [a[0], a[1], a[2] - 0.05], [b[0], b[1], b[2] - 0.05], 0.2, 0.2, { seg: 4 });
  });

  // Nets drying at the left edge of the yard.
  p = add('rack', 33);
  for (const x of [-3.3, -2.65]) p.box(PAL.timber_dark, [x, -2.05, 0.8], [0.07, 0.07, 1.6]);
  p.box(PAL.timber_dark, [-2.97, -2.05, 1.58], [0.82, 0.05, 0.05]);
  [-3.17, -2.97, -2.77].forEach((x, i) => {
    p.box(i % 2 ? PAL.rope : PAL.timber_grey, [x, -2.05, 1.35 - 0.04 * i], [0.17, 0.03, 0.38 + 0.08 * i], {
      jit: 0.05,
    });
  });

  // Steep, dark cottages: the shared house builder, black roofs, lit windows toward the bay.
  const house = (name, seed, w, d, h, wall, extra = {}) => {
    add(name, seed).house(0, 0, 0, w, d, h, {
      wall,
      roof: SLATE,
      facing: FRONT,
      pitch: 1.15,
      windows: 2,
      ...extra,
    });
  };
  house('cottage_big', 34, 1.15, 1.0, 0.85, 'timber_grey');
  house('cottage_small', 35, 0.85, 0.8, 0.68, 'timber_grey', { windows: 1, chimneySide: -1 });
  house('shed_red', 36, 1.0, 0.8, 0.72, 'brick', { pitch: 0.95, windows: 1 });
  house('shed_tar', 37, 0.85, 0.72, 0.58, 'timber_grey', { pitch: 0.95, windows: 1, chimney: false });

  // The wharf: origin on its deck, beside the stair landing, running left under the stair.
  p = add('wharf', 38);
  p.deck(-4.0, 0, -0.66, 0.66, -0.05, { plank: 0.22, along: 'y' });
  for (const x of [-3.9, -3.0, -2.0, -1.0, -0.1])
    for (const y of [-0.58, 0.58]) p.piling(x, y, 0.22, { foot: -1.7 });
  p.box(PAL.timber, [-3.55, -0.3, 0.1], [0.24, 0.24, 0.24]);
  p.box(PAL.timber_grey, [-3.35, -0.1, 0.07], [0.18, 0.2, 0.18]);
  // The lamp on its gallows arm at the far end.
  p.box(PAL.timber_dark, [-3.82, 0.2, 0.62], [0.09, 0.09, 1.3]);
  p.box(PAL.timber_dark, [-3.55, 0.2, 1.24], [0.66, 0.07, 0.07]);
  p.cylBetween(PAL.timber_dark, [-3.82, 0.2, 0.94], [-3.55, 0.2, 1.22], 0.028, 0.028, { seg: 4 });
  p.lantern([-3.28, 0.2, 1.04], 0.11, true, 0.1);

  // Distant silhouettes: a body, a steep roof and one lit window each.
  const far = (name, seed, w, d, h, wall) => {
    const q = add(name, seed);
    q.box(wall, [0, 0, h / 2], [w, d, h]);
    q.prism(PAL.stone, [0, 0, h], w + 0.14, (w / 2) * 1.15, d + 0.14);
    q.box(PAL.glow, [0, -d / 2 - 0.01, h * 0.55], [0.18, 0.02, 0.18], { mat: 'glow', jit: 0 });
  };
  far('distant_cottage', 39, 1.0, 0.9, 0.76, PAL.timber_grey);
  far('distant_shed', 40, 0.95, 0.76, 0.66, PAL.brick);
  p = add('distant_wharf', 41);
  p.box(PAL.timber_dark, [-2.0, 0, -0.1], [4.0, 1.32, 0.12]);
  for (const x of [-3.9, -2.0, -0.1]) p.box(PAL.wet, [x, -0.58, -0.9], [0.16, 0.16, 1.6]);
  p.box(PAL.timber_dark, [-3.28, 0.2, 0.45], [0.07, 0.07, 1.1]);
  p.box(PAL.glow, [-3.28, 0.2, 1.04], [0.14, 0.14, 0.18], { mat: 'glow', jit: 0 });
}
