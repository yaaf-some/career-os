// Last Watch: the lighthouse above Bellwatch and the hamlet stepping up the rock below it, with the
// cut stone stair down to two sheds on a short wharf (approved Field Notes board "Last Watch").
// Origin = the top of the rise (game height 3.2), -Y faces the bay, +X is the right from the bay.
// 1 unit is about 3.5 m. Weathered on purpose: chalk paint gone grey, black slate and tarred boards, green copper.
//
// Build: bash scripts/assets/build.sh lastwatch

import { PAL, Piece } from '../../studio/kit.mjs';

const CHALK = 0xb9b4a4;
const SLATE = 'tar';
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
    wall: 'timber_dark',
    roof: SLATE,
    pitch: 1,
    facing: FRONT,
    floors: 1,
    windows: 2,
  });
  lw = new Piece('path', 25);
  pieces.push(lw);
  lw.box(PAL.stone, [0, 0, -0.19], [0.88, 1.1, 0.4], { jit: 0.03 });
  lw.lamppost(-0.32, -0.25, 0, 0.75);

  // Inward ends of the treads sit in the rock. The outer edge follows the
  // widening shoulder, turning back toward the berth below.
  const offsets = [
    0, 0.14, 0.31, 0.45, 0.58, 0.74, 0.95, 1.13, 1.24, 1.29, 1.32, 1.36, 1.44, 1.52, 1.55, 1.51,
  ];
  const run = 0.217;
  const fall = 2.6 / 16;
  lw = new Piece('stair', 26);
  pieces.push(lw);
  let previous;
  for (const [i, offset] of offsets.entries()) {
    const top = -(i + 1) * fall;
    const x = run * i;
    lw.box(i % 2 ? 0xb29a7a : 0xceba96, [x, 0.12 - offset, top - 0.106], [run + 0.01, 1.01, 0.212], {
      jit: 0.018,
    });
    if (i % 3 === 0) {
      const end = [x, -offset - 0.32, top + 0.3];
      lw.box(PAL.iron, [x, end[1], top + 0.14], [0.048, 0.048, 0.34]);
      if (previous) lw.cylBetween(0x705342, previous, end, 0.027, 0.027, { seg: 4, jit: 0.01 * i });
      previous = end;
    }
  }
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
  lw = new Piece('distant_keeper', 30);
  pieces.push(lw);
  lw.box(PAL.timber_dark, [0, 0, 0.48], [1.3, 1, 0.96]);
  lw.prism(PAL.tar, [0, 0, 0.94], 1.48, 0.7, 1.14);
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

  // Three stone shelves that lift the upper houses and the tower, mossed on top.
  let p = add('terraces', 31);
  for (const [x, back, w, d, top] of [
    [-0.6, -0.35, 1.2, 1.0, 0.95],
    [0.45, 1.25, 1.5, 1.2, 1.45],
    [1.85, 1.35, 1.3, 1.3, 2.0],
  ]) {
    p.box(PAL.stone_dark, [x, back, top / 2], [w, d, top], { jit: 0.09, taper: 0.9 });
    p.box(PAL.moss, [x, back, top - 0.03], [w * 0.84, d * 0.84, 0.07], { jit: 0.08 });
  }

  // The upper flight, from the yard to the top shelf, with a lamp at its foot and its head.
  p = add('climb', 32);
  for (let i = 0; i < 8; i++) {
    const top = 0.45 + (i + 1) * 0.125;
    p.box(i % 2 ? PAL.stone : PAL.stone_dark, [0.35, -1.55 + i * 0.28, top / 2], [0.56, 0.31, top], {
      jit: 0.025,
    });
  }
  p.lamppost(0.7, -1.55, 0, 1.05);
  p.lamppost(-0.12, 0.6, 0, 2.0);

  // Nets drying at the left edge of the yard.
  p = add('rack', 33);
  for (const x of [-2.85, -2.2]) p.box(PAL.timber_dark, [x, -1.55, 0.72], [0.07, 0.07, 1.44]);
  p.box(PAL.timber_dark, [-2.52, -1.55, 1.4], [0.82, 0.05, 0.05]);
  [-2.72, -2.52, -2.32].forEach((x, i) => {
    p.box(i % 2 ? PAL.rope : PAL.timber_grey, [x, -1.55, 1.17 - 0.04 * i], [0.17, 0.03, 0.38 + 0.08 * i], {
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
  house('cottage_big', 34, 1.15, 1.0, 0.85, 'timber_dark');
  house('cottage_small', 35, 0.85, 0.8, 0.68, 'timber_dark', { windows: 1, chimneySide: -1 });
  house('shed_red', 36, 1.0, 0.8, 0.72, 'brick', { pitch: 0.95, windows: 1 });
  house('shed_tar', 37, 0.85, 0.72, 0.58, 'timber_dark', { pitch: 0.95, windows: 1, chimney: false });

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
    q.prism(PAL.tar, [0, 0, h], w + 0.14, (w / 2) * 1.15, d + 0.14);
    q.box(PAL.glow, [0, -d / 2 - 0.01, h * 0.55], [0.18, 0.02, 0.18], { mat: 'glow', jit: 0 });
  };
  far('distant_cottage', 39, 1.0, 0.9, 0.76, PAL.timber_dark);
  far('distant_shed', 40, 0.95, 0.76, 0.66, PAL.brick);
  p = add('distant_wharf', 41);
  p.box(PAL.timber_dark, [-2.0, 0, -0.1], [4.0, 1.32, 0.12]);
  for (const x of [-3.9, -2.0, -0.1]) p.box(PAL.wet, [x, -0.58, -0.9], [0.16, 0.16, 1.6]);
  p.box(PAL.timber_dark, [-3.28, 0.2, 0.45], [0.07, 0.07, 1.1]);
  p.box(PAL.glow, [-3.28, 0.2, 1.04], [0.14, 0.14, 0.18], { mat: 'glow', jit: 0 });
}
