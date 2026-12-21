// Sunken Sun: the white arched village on a coral headland, with its ochre bell tower and umbrella
// pines (approved Field Notes board "Sunken Sun"). Seen across the bay it answers the two stilt
// towns with a sun-bleached one. Origin = the top of the headland, -Y faces the bay, +X is the
// right from the bay. 1 unit is about 3.5 m.
//
// Build: bash scripts/assets/build.sh sunken

import { PAL, Piece } from '../../studio/kit.mjs';

const WHITE = 0xfff9eb;
const WHITE_SHADE = 0xf0d6b4;
const TILE = 0xc45130;
const CORAL = 0xef7551;
const CORAL_DARK = 0xb94b39;
const OCHRE = 0xc79a3c;
const DARK = 0x2b2420;
const FRONT = Math.PI;

export default function build() {
  let v = new Piece('coral_base', 41);
  const pieces = [v];

  // --- The headland the village is built into ------------------------------------------------
  v.box(CORAL_DARK, [0, 0, -1.1], [3.9, 3.6, 2.2], { taper: 0.9, jit: 0.08 });
  v.box(CORAL, [-0.2, 0.3, -0.2], [4.2, 2.8, 0.5], { jit: 0.08 });

  // Staggered masonry under the promenade.
  for (const [x, y, h, w] of [
    [-1.47, -1.99, 1.32, 1.1],
    [-0.55, -2.18, 0.96, 0.96],
    [0.3, -2.3, 1.26, 0.98],
    [1.23, -2.08, 1.68, 1.18],
  ]) {
    v.box(CORAL_DARK, [x, y, -h / 2], [w, 1.64, h], { jit: 0.1, taper: 0.85 });
    v.box(CORAL, [x, y, -0.15], [w + 0.06, 1.68, 0.31], { jit: 0.05 });
  }
  // --- A house: white block, hipped terracotta roof, arched door and lit windows --------------
  const villa = (name, w, d, h, arch = true) => {
    v = new Piece(name, 42);
    pieces.push(v);
    const x = 0,
      y = 0,
      z = 0;
    v.box(WHITE_SHADE, [x, y, -0.25], [w + 0.05, d + 0.05, 0.6], { jit: 0.03 });
    v.box(WHITE, [x, y, z + h / 2], [w, d, h], { jit: 0.03 });
    v.prism(TILE, [x, y, z + h], w + 0.14, 0.26, d + 0.14, { jit: 0.03 });
    if (arch) {
      v.box(DARK, [x - w * 0.22, y - d / 2 - 0.005, z + 0.2], [0.2, 0.02, 0.4], { jit: 0 });
      v.halfDisc(DARK, [x - w * 0.22, y - d / 2 - 0.005, z + 0.4], 0.1, 0.02, { seg: 5, jit: 0 });
    }
    if (arch) v.window(x + w * 0.2, y - d / 2, z + h * 0.6, 0.12, 0.2, FRONT, { frame: WHITE_SHADE });
  };
  villa('villa', 1, 0.8, 0.8);
  villa('high_house', 0.95, 0.8, 1);
  villa('distant_house', 1, 0.8, 0.86, false);

  v = new Piece('belfry', 43);
  pieces.push(v);
  // --- The ochre tower with its lamp, standing up behind the roofs ---------------------------
  v.box(OCHRE, [0, 0, 1.2], [0.7, 0.7, 2.4], { taper: 0.9, jit: 0.03 });
  v.box(WHITE_SHADE, [0, 0, 2.45], [0.82, 0.82, 0.1], { jit: 0.02 });
  v.box(PAL.glow, [0, 0, 2.68], [0.4, 0.4, 0.4], { mat: 'glow', jit: 0 });
  v.prism(TILE, [0, 0, 2.86], 0.62, 0.3, 0.62, { jit: 0.02 });
  v.anchor('beacon', [0, 0, 2.68]);
  v.box(DARK, [0, -0.36, 0.5], [0.24, 0.02, 0.5], { jit: 0 });
  v.halfDisc(DARK, [0, -0.36, 0.75], 0.12, 0.02, { seg: 5, jit: 0 });

  v = new Piece('loggia', 44);
  pieces.push(v);
  // --- A low loggia of arches along the water -------------------------------------------------
  v.box(WHITE, [0, 0, 0.25], [2.4, 0.5, 0.6], { jit: 0.03 });
  for (let k = 0; k < 4; k++) {
    const ax = -0.93 + k * 0.62;
    v.box(DARK, [ax, -0.26, 0.18], [0.3, 0.02, 0.36], { jit: 0 });
    v.halfDisc(DARK, [ax, -0.26, 0.36], 0.15, 0.02, { seg: 5, jit: 0 });
  }
  v.box(WHITE_SHADE, [0, 0, 0.58], [2.5, 0.6, 0.08], { jit: 0.02 });

  v = new Piece('steps', 45);
  pieces.push(v);
  // --- White stairs between the terraces ------------------------------------------------------
  for (let i = 0; i < 6; i++)
    v.box(i % 2 ? WHITE : WHITE_SHADE, [i * 0.12, i * 0.22, i * 0.12], [0.5, 0.26, 0.2], {
      jit: 0.03,
    });

  v = pieces[0];
  // Raised terrace beds keep the existing trees seated independently of the houses.
  v.box(CORAL, [1.7, -0.5, 0.12], [0.6, 0.55, 0.36]);
  v.box(CORAL, [-0.4, 1.3, 0.32], [1.0, 0.76, 0.74]);
  // --- Umbrella pines: a leaning trunk and a wide flat crown ----------------------------------
  const pine = (x, y, z, s) => {
    v.cylBetween(0x4a3626, [x, y, z - 0.05], [x + 0.08 * s, y + 0.03 * s, z + 0.9 * s], 0.06 * s, 0.045 * s, {
      seg: 6,
    });
    v.sphere(0x3f5a26, [x + 0.08 * s, y + 0.03 * s, z + 1.0 * s], 0.5 * s, {
      scale: [1.4, 1.2, 0.34],
      subdiv: 1,
    });
    v.sphere(0x4f6a2c, [x + 0.3 * s, y - 0.1 * s, z + 1.08 * s], 0.3 * s, {
      scale: [1.3, 1.1, 0.34],
      subdiv: 1,
    });
  };
  pine(-2.0, 0.9, 0.1, 1.1);
  pine(1.7, -0.5, 0.3, 0.9);
  pine(-0.4, 1.3, 0.7, 1.0);

  return pieces;
}
