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

export default function build() {
  let v = new Piece('coral_base', 41);
  const pieces = [v];

  // Only the three tree beds share this piece. The houses carry their own foundations.
  v.box(CORAL_DARK, [-1.89, 0.79, -0.56], [0.88, 1.02, 1.32], { taper: 0.78 });
  v.box(CORAL_DARK, [1.7, -0.5, -0.4], [0.79, 0.8, 0.89], { taper: 0.74 });
  // --- A house: white block, hipped terracotta roof, arched door and lit windows --------------
  const villa = (name, w, d, h, arch = true) => {
    v = new Piece(name, 42);
    pieces.push(v);
    const x = 0,
      y = 0,
      z = 0;
    // Stepped footings key back into the slope below each front door.
    v.box(0xc77c5c, [0, 0.08, -0.49], [w + 0.05, d - 0.1, 1.02], { taper: 0.95, jit: 0.03 });
    v.box(WHITE, [x, y, z + h / 2], [w, d, h], { jit: 0.03 });
    v.prism(TILE, [x, y, z + h], w + 0.14, 0.26, d + 0.14, { jit: 0.03 });
    v.anchor('door', [-w * 0.22, -d / 2, 0]);
    if (arch) {
      v.box(DARK, [x - w * 0.22, y - d / 2 - 0.005, z + 0.2], [0.2, 0.02, 0.4], { jit: 0 });
      v.halfDisc(DARK, [x - w * 0.22, y - d / 2 - 0.005, z + 0.4], 0.1, 0.02, { seg: 3, jit: 0 });
    }
    if (name === 'villa') v.box(0x29504b, [0, 0.04, h * 0.6], [w + 0.035, 0.16, 0.21], { jit: 0 });
    if (arch) v.box(PAL.glow, [w * 0.2, -d / 2 - 0.012, h * 0.6], [0.12, 0.03, 0.2], { mat: 'glow', jit: 0 });
    // A cornice under the eaves and a plinth course, so the walls have edges instead of being cubes.
    v.box(WHITE_SHADE, [x, y, z + h - 0.04], [w + 0.08, d + 0.08, 0.07], { jit: 0.02 });
    v.box(0xe3c7a6, [x, y, z + 0.05], [w + 0.05, d + 0.05, 0.1], { jit: 0.03 });
    if (arch) {
      // dark arched shutters beside the lit window
      for (const sx of [-1, 1])
        v.box(0x29504b, [w * 0.2 + sx * 0.1, -d / 2 - 0.012, h * 0.6], [0.05, 0.03, 0.2], { jit: 0 });
      v.halfDisc(PAL.glow, [w * 0.2, -d / 2 - 0.012, h * 0.6 + 0.1], 0.06, 0.03, {
        seg: 3,
        mat: 'glow',
        jit: 0,
      });
    }
    if (name === 'villa') {
      // a low annex with a flat roof and parapet, and a chimney on the tiles
      v.box(WHITE, [x + w * 0.62, y + 0.1, z + 0.22], [w * 0.5, d * 0.6, 0.44], { jit: 0.03 });
      v.box(WHITE_SHADE, [x + w * 0.62, y + 0.1, z + 0.46], [w * 0.55, d * 0.65, 0.06], { jit: 0.02 });
      v.box(0xc77c5c, [x + w * 0.62, y + 0.1, z - 0.4], [w * 0.52, d * 0.6, 0.85], {
        taper: 0.95,
        jit: 0.03,
      });
      v.box(0x955e4b, [x - w * 0.25, y + d * 0.15, z + h + 0.2], [0.1, 0.1, 0.3], { jit: 0.03 });
    }
    if (name === 'high_house') {
      // a roof terrace with a rail and a small blue dome over a drum, instead of a plain hip
      v.box(WHITE_SHADE, [x + w * 0.3, y, z + h + 0.3], [0.3, 0.3, 0.3], { jit: 0.02 });
      v.dome(0x2f6f86, [x + w * 0.3, y, z + h + 0.46], 0.2, 0.2, { seg: 8, rings: 2, jit: 0.02 });
      v.cyl(OCHRE, [x + w * 0.3, y, z + h + 0.7], 0.015, 0.01, 0.12, { seg: 5, jit: 0 });
    }
    if (name === 'distant_house') {
      v.box(0xe3c7a6, [x + w * 0.3, y - d * 0.2, z + h + 0.2], [0.22, 0.22, 0.18], { jit: 0.03 });
    }
  };
  villa('villa', 1, 0.8, 0.8);
  villa('high_house', 0.95, 0.8, 1);
  villa('distant_house', 1, 0.8, 0.86, false);

  v = new Piece('belfry', 43);
  pieces.push(v);
  // --- The ochre tower with its lamp, standing up behind the roofs ---------------------------
  v.box(CORAL_DARK, [0, 0, -0.6], [0.88, 0.88, 1.22]);
  v.box(OCHRE, [0, 0, 1.2], [0.7, 0.7, 2.4], { taper: 0.9, jit: 0.03 });
  v.box(WHITE_SHADE, [0, 0, 2.45], [0.82, 0.82, 0.1], { jit: 0.02 });
  v.box(PAL.glow, [0, 0, 2.68], [0.4, 0.4, 0.4], { mat: 'glow', jit: 0 });
  v.prism(TILE, [0, 0, 2.86], 0.62, 0.3, 0.62, { jit: 0.02 });
  v.anchor('door', [0, -0.36, 0]);
  v.anchor('beacon', [0, 0, 2.68]);
  v.box(DARK, [0, -0.36, 0.5], [0.24, 0.02, 0.5], { jit: 0 });
  v.halfDisc(DARK, [0, -0.36, 0.75], 0.12, 0.02, { seg: 3, jit: 0 });

  v = new Piece('loggia', 44);
  pieces.push(v);
  // --- A low loggia of arches along the water -------------------------------------------------
  v.anchor('door', [0, -0.26, 0]);
  v.box(0x814e40, [0, 0.06, -0.32], [2.48, 0.51, 0.67], { taper: 0.96 });
  v.box(CORAL, [0, 0, -0.1], [2.52, 0.65, 0.22]);
  v.box(WHITE, [0, 0, 0.25], [2.4, 0.5, 0.6], { jit: 0.03 });
  for (let k = 0; k < 4; k++) {
    const ax = -0.93 + k * 0.62;
    v.box(DARK, [ax, -0.26, 0.18], [0.3, 0.02, 0.36], { jit: 0 });
    v.halfDisc(DARK, [ax, -0.26, 0.36], 0.15, 0.02, { seg: 3, jit: 0 });
  }
  v.box(WHITE_SHADE, [0, 0, 0.58], [2.5, 0.6, 0.08], { jit: 0.02 });

  // Lane origins are the centre of the walking surface at the start of the run.
  // Let paving overlap at elbows so angled segments meet without open seams.
  for (const [name, run, rise = 0] of [
    ['incline', 1.49, 0.16],
    ['street', 1.6],
    ['alley', 0.93],
    ['landing', 0.48],
  ]) {
    v = new Piece(name, 45);
    pieces.push(v);
    v.extrude(
      0xd79e70,
      [
        [-0.065, -0.15],
        [run + 0.065, rise - 0.15],
        [run + 0.065, rise],
        [-0.065, 0],
      ],
      -0.235,
      0.235,
      { rot: [Math.PI / 2, 0, 0], jit: 0.018 },
    );
    v.anchor('start', [0, 0, 0]);
    v.anchor('end', [run, 0, rise]);
  }

  // A single sawtooth profile shares risers. Keep the landings in the same
  // place when the distant silhouette replaces the individual treads.
  for (const [name, n, run, rise] of [
    ['quay_stairs', 7, 1.23, 0.84],
    ['turn_stairs', 4, 0.76, 0.47],
    ['flight', 4, 0.76, 0.55],
  ]) {
    for (const far of [false, true]) {
      v = new Piece(far ? `${name}_slope` : name, 46);
      pieces.push(v);
      const profile = [
        [0, -0.22],
        [run, rise - 0.22],
        [run, rise],
      ];
      if (far) profile.push([0, 0]);
      else
        for (let k = n - 1; k >= 0; k--) {
          profile.push([(run * k) / n, (rise * (k + 1)) / n]);
          if (k > 0) profile.push([(run * k) / n, (rise * k) / n]);
        }
      v.extrude(0xf0c694, profile, -0.215, 0.215, { rot: [Math.PI / 2, 0, 0], jit: 0.03 });
      v.anchor('start', [0, 0, 0]);
      v.anchor('end', [run, 0, rise]);
    }
  }
  // Each outlying terrace has a short return into the hillside under its floor.
  v = new Piece('brace', 48);
  pieces.push(v);
  v.extrude(
    0x885340,
    [
      [-1.04, -1.1],
      [0.13, -0.11],
      [-1.04, -0.11],
    ],
    -0.13,
    0.13,
    { rot: [Math.PI / 2, 0, 0] },
  );
  v = new Piece('parapet', 49);
  pieces.push(v);
  v.box(0xb97454, [0, 0, 0.027], [0.93, 0.095, 0.25], { jit: 0.04 });
  v = new Piece('return_wall', 46);
  pieces.push(v);
  v.box(0x955e4b, [0, 0.55, -0.75], [1.04, 1.29, 1.26], { taper: 0.96, jit: 0.055 });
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
