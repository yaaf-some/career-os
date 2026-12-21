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
  const lw = new Piece('lastwatch', 23);

  // --- A stone footing that ties tower, cottage and stair into one seated mass ---------------
  lw.box(PAL.stone_dark, [-0.3, 0.2, -0.7], [4.4, 2.8, 1.4], { jit: 0.08, taper: 0.94 });
  lw.box(PAL.stone, [-0.9, 0.9, -0.2], [2.6, 1.6, 0.5], { jit: 0.1 });
  lw.box(PAL.moss, [-1.6, 1.3, -0.02], [1.4, 0.8, 0.08], { jit: 0.1 });

  // --- The tower ----------------------------------------------------------------------------
  const [TX, TY] = [-0.15, 0.3];
  lw.cyl(CHALK, [TX, TY, 0.45], 0.5, 0.44, 0.9, { seg: 10, jit: 0.03 });
  lw.cyl(BAND, [TX, TY, 1.2], 0.44, 0.4, 0.62, { seg: 10, jit: 0.03 });
  lw.cyl(CHALK, [TX, TY, 2.05], 0.4, 0.32, 1.1, { seg: 10, jit: 0.03 });
  // gallery, rail and the lantern room
  lw.cyl(PAL.iron, [TX, TY, 2.64], 0.5, 0.5, 0.07, { seg: 10 });
  lw.ring(PAL.iron, [TX, TY, 2.86], 0.46, 0.02, { seg: 14, tseg: 3 });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    lw.box(PAL.iron, [TX + Math.cos(a) * 0.46, TY + Math.sin(a) * 0.46, 2.75], [0.03, 0.03, 0.22], {
      jit: 0.02,
    });
  }
  lw.cyl(PAL.glow, [TX, TY, 2.85], 0.24, 0.24, 0.34, { seg: 10, mat: 'glow', jit: 0 });
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    lw.box(PAL.iron, [TX + Math.cos(a) * 0.245, TY + Math.sin(a) * 0.245, 2.85], [0.03, 0.03, 0.36], {
      jit: 0.01,
    });
  }
  lw.cyl(PAL.copper_dark, [TX, TY, 3.17], 0.3, 0.04, 0.36, { seg: 10, jit: 0.02 });
  lw.box(PAL.iron, [TX, TY, 3.4], [0.03, 0.03, 0.2], { jit: 0.01 });
  lw.anchor('beacon', [TX, TY, 2.85]);
  // door facing the bay, two slit windows up the shaft
  lw.box(PAL.timber_dark, [TX, TY - 0.49, 0.3], [0.2, 0.06, 0.4], { jit: 0.03 });
  lw.window(TX, TY - 0.405, 1.25, 0.09, 0.18, FRONT);
  lw.window(TX, TY - 0.33, 1.95, 0.09, 0.18, FRONT);

  // --- The keeper's cottage -----------------------------------------------------------------
  lw.house(-1.75, 0.65, 0, 1.3, 1.0, 0.95, {
    wall: 'timber',
    roof: 'copper',
    facing: FRONT,
    floors: 1,
    windows: 2,
  });
  // a short stone wall and a lamp where the path starts down the stair
  lw.box(PAL.stone, [0.75, -0.85, 0.12], [1.5, 0.12, 0.24], { jit: 0.1 });
  lw.lamppost(0.55, -0.8, 0.0, 0.8);

  // --- The stair: two cut-stone flights with a landing, a rail on the open side ---------------
  const rise = 0.2;
  const run = 0.26;
  const flight1 = 6;
  for (let i = 0; i < flight1; i++) {
    const top = -rise * (i + 1);
    const h = top - FOOT;
    lw.box(
      i % 2 ? PAL.stone : PAL.stone_dark,
      [1.0 + run * i, -0.35, (top + FOOT) / 2],
      [run + 0.02, 0.7, h],
      { jit: 0.04 },
    );
  }
  const landTop = -rise * flight1 - 0.1;
  lw.box(PAL.stone, [2.8, -0.55, (landTop + FOOT) / 2], [0.7, 0.9, landTop - FOOT], { jit: 0.04 });
  const flight2 = 5;
  for (let j = 0; j < flight2; j++) {
    const top = landTop - rise * (j + 1);
    const h = top - FOOT;
    lw.box(
      j % 2 ? PAL.stone : PAL.stone_dark,
      [2.8, -1.1 - run * j, (top + FOOT) / 2],
      [0.7, run + 0.02, h],
      { jit: 0.04 },
    );
  }
  // rails on the outer edges
  lw.rail([1.0, -0.72], [2.55, -0.72], -0.3, { h: 0.3, posts: 5, color: 'iron' });
  lw.rail([3.18, -0.1], [3.18, -2.45], landTop - 0.4, { h: 0.3, posts: 6, color: 'iron' });
  lw.lamppost(3.1, -0.15, landTop, 0.7);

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
  lw.box(PAL.moss_light, [1.9, -0.3, landTop - 0.02], [0.5, 0.3, 0.05], { jit: 0.1 });
  return lw;
}
