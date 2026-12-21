// Sunken Sun: the white arched village on a coral headland, with its ochre bell tower and umbrella
// pines (approved Field Notes board "Sunken Sun"). Seen across the bay it answers the two stilt
// towns with a sun-bleached one. Origin = the top of the headland, -Y faces the bay, +X is the
// right from the bay. 1 unit is about 3.5 m.
//
// Build: bash scripts/assets/build.sh sunken

import { PAL, Piece } from '../../studio/kit.mjs';

const WHITE = 0xd8d1bf;
const WHITE_SHADE = 0xbdb5a2;
const TILE = 0x9b4a32;
const CORAL = 0xa86a52;
const CORAL_DARK = 0x84503f;
const OCHRE = 0xc79a3c;
const DARK = 0x2b2420;
const FRONT = Math.PI;

export default function build() {
  const v = new Piece('sunken', 41);

  // --- The headland the village is built into ------------------------------------------------
  v.box(CORAL_DARK, [0, 0, -1.1], [5.0, 3.6, 2.2], { taper: 0.9, jit: 0.08 });
  v.box(CORAL, [-0.2, 0.3, -0.2], [4.2, 2.8, 0.5], { jit: 0.08 });
  v.box(CORAL, [1.0, -1.35, -0.1], [2.6, 0.9, 0.3], { jit: 0.08 });

  // --- A house: white block, hipped terracotta roof, arched door and lit windows --------------
  const villa = (x, y, z, w, d, h, { arch = true } = {}) => {
    v.box(WHITE_SHADE, [x, y, (z - 0.25) / 2], [w + 0.05, d + 0.05, z + 0.35], { jit: 0.03 });
    v.box(WHITE, [x, y, z + h / 2], [w, d, h], { jit: 0.03 });
    v.box(WHITE_SHADE, [x, y, z + 0.05], [w + 0.05, d + 0.05, 0.1], { jit: 0.02 });
    v.prism(TILE, [x, y, z + h], w + 0.14, 0.26, d + 0.14, { jit: 0.03 });
    if (arch) {
      v.box(DARK, [x - w * 0.22, y - d / 2 - 0.005, z + 0.2], [0.2, 0.02, 0.4], { jit: 0 });
      v.halfDisc(DARK, [x - w * 0.22, y - d / 2 - 0.005, z + 0.4], 0.1, 0.02, { jit: 0 });
    }
    v.window(x + w * 0.2, y - d / 2, z + h * 0.6, 0.12, 0.2, FRONT, { frame: WHITE_SHADE });
  };
  villa(-1.5, -0.7, 0.2, 1.0, 0.8, 0.8);
  villa(-0.3, -0.95, 0.15, 0.9, 0.75, 0.7);
  villa(0.9, -0.8, 0.3, 1.0, 0.8, 0.85);
  villa(-1.1, 0.55, 0.45, 0.95, 0.8, 0.9);
  villa(0.3, 0.55, 0.45, 1.0, 0.8, 1.0);
  villa(1.5, 0.45, 0.4, 0.85, 0.7, 0.8, { arch: false });

  // --- The ochre tower with its lamp, standing up behind the roofs ---------------------------
  v.box(OCHRE, [1.75, 0.2, 1.2], [0.7, 0.7, 2.4], { taper: 0.9, jit: 0.03 });
  v.box(WHITE_SHADE, [1.75, 0.2, 2.45], [0.82, 0.82, 0.1], { jit: 0.02 });
  v.box(PAL.glow, [1.75, 0.2, 2.68], [0.4, 0.4, 0.4], { mat: 'glow', jit: 0 });
  v.prism(TILE, [1.75, 0.2, 2.86], 0.62, 0.3, 0.62, { jit: 0.02 });
  v.anchor('beacon', [1.75, 0.2, 2.68]);
  v.box(DARK, [1.75, -0.16, 0.5], [0.24, 0.02, 0.5], { jit: 0 });
  v.halfDisc(DARK, [1.75, -0.16, 0.75], 0.12, 0.02, { jit: 0 });

  // --- A low loggia of arches along the water -------------------------------------------------
  v.box(WHITE, [0.9, -1.45, 0.25], [2.4, 0.5, 0.6], { jit: 0.03 });
  for (let k = 0; k < 4; k++) {
    const ax = -0.05 + k * 0.62;
    v.box(DARK, [ax, -1.71, 0.18], [0.3, 0.02, 0.36], { jit: 0 });
    v.halfDisc(DARK, [ax, -1.71, 0.36], 0.15, 0.02, { jit: 0 });
  }
  v.box(WHITE_SHADE, [0.9, -1.45, 0.58], [2.5, 0.6, 0.08], { jit: 0.02 });

  // --- White stairs between the terraces ------------------------------------------------------
  for (let i = 0; i < 6; i++)
    v.box(
      i % 2 ? WHITE : WHITE_SHADE,
      [-1.7 + i * 0.12, -0.2 + i * 0.22, -0.2 + i * 0.12],
      [0.5, 0.26, 0.2],
      {
        jit: 0.03,
      },
    );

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

  return v;
}
