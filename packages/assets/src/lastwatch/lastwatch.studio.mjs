// Last Watch: the lighthouse on the cliff above Bellwatch, with its keeper's cottage and the cut
// stone stair that walks down to the village (approved Field Notes board "Last Watch").
// Origin = the top of the rise (game height 3.2), -Y faces the bay, +X is the right from the bay.
// 1 unit is about 3.5 m. Weathered on purpose: chalk paint gone grey, a rust-red band, green copper.
//
// Build: bash scripts/assets/build.sh lastwatch

import { PAL, Piece } from '../../studio/kit.mjs';

const CHALK = 0xb9b4a4;
const BAND = 0x7e3326;
const FRONT = Math.PI;
const FOOT = -2.6; // the stair columns run down to here, the height of Bellwatch's deck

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
  lw.cyl(BAND, [TX, TY, 1.2], 0.44, 0.4, 0.62, { seg: 8, jit: 0.03 });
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
  lw = new Piece('path', 25);
  pieces.push(lw);
  lw.box(PAL.stone, [0, -0.29, -0.15], [1.1, 2.17, 0.32], { jit: 0.03 });
  for (const x of [-0.38, 0.38]) lw.box(PAL.timber_dark, [x, -1.14, -2.12], [0.16, 0.18, 3.92]);
  // a short stone wall and a lamp where the path starts down the stair
  lw.box(PAL.stone, [-0.5, 0, 0.12], [1.5, 0.12, 0.24], { jit: 0.1 });
  lw.lamppost(-0.5, -1, 0.0, 0.8);

  // --- The stair: one exposed cut-stone flight with an uphill rail ---------------
  lw = new Piece('stair', 26);
  pieces.push(lw);
  const run = 0.29;
  for (let i = 0; i < 12; i++) {
    const top = -0.2 * (i + 1);
    lw.box(i % 2 ? 0xc29e73 : 0xe0c89b, [run * i, 0, (top + FOOT) / 2], [run + 0.02, 0.84, top - FOOT], {
      jit: 0.012,
    });
    if (i % 2 === 0) lw.box(PAL.iron, [run * i, 0.36, top + 0.14], [0.055, 0.055, 0.34]);
  }
  lw.cylBetween(PAL.iron, [0, 0.36, 0.1], [run * 11, 0.36, -2.1], 0.035, 0.035, { seg: 5 });
  lw.box(PAL.timber_dark, [run * 11, 0.28, -2.12], [0.08, 0.08, 0.62]);
  lw.box(PAL.glow, [run * 11, 0.28, -1.77], [0.13, 0.13, 0.15], { mat: 'glow' });
  lw = new Piece('ramp', 27);
  pieces.push(lw);
  for (let i = 0; i < 4; i++)
    lw.box(PAL.stone, [run * (3 * i + 1), 0, -1.5 - 0.3 * i], [run * 3, 0.84, 2.2 - 0.6 * i]);
  lw = new Piece('landing', 28);
  pieces.push(lw);
  lw.box(PAL.stone_dark, [0, 0, -0.7], [4.18, 1.45, 1.4], { taper: 0.94, jit: 0.05 });
  lw.box(PAL.timber, [0, 0, 0], [4.28, 1.52, 0.1]);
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
  lw.cyl(BAND, [0, 0, 1.2], 0.44, 0.4, 0.62, { seg: 6 });
  lw.cyl(CHALK, [0, 0, 2.05], 0.4, 0.32, 1.1, { seg: 6 });
  lw.cyl(PAL.iron, [0, 0, 2.64], 0.5, 0.5, 0.09, { seg: 6 });
  lw.cyl(PAL.glow, [0, 0, 2.85], 0.24, 0.24, 0.36, { seg: 6, mat: 'glow' });
  lw.cyl(PAL.copper_dark, [0, 0, 3.17], 0.3, 0.04, 0.36, { seg: 6 });
  lw.anchor('beacon', [0, 0, 2.85]);
  lw = new Piece('distant_keeper', 30);
  pieces.push(lw);
  lw.box(PAL.timber_dark, [0, 0, 0.48], [1.3, 1, 0.96]);
  lw.prism(PAL.copper_dark, [0, 0, 0.94], 1.48, 0.46, 1.14);
  return pieces;
}
