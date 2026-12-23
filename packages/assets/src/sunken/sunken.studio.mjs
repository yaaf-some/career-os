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
  // Lantern room: a lamp behind slim mullions, a gallery rail, then an eight-sided cap and finial.
  v.box(PAL.glow, [0, 0, 2.7], [0.3, 0.3, 0.34], { mat: 'glow', jit: 0 });
  for (const x of [-1, 1])
    for (const y of [-1, 1]) {
      v.box(PAL.iron, [x * 0.17, y * 0.17, 2.7], [0.05, 0.05, 0.42], { jit: 0 });
      v.box(PAL.iron, [x * 0.37, y * 0.37, 2.6], [0.035, 0.035, 0.22], { jit: 0 });
    }
  for (const side of [-1, 1]) {
    v.box(PAL.iron, [0, side * 0.17, 2.7], [0.035, 0.035, 0.42], { jit: 0 });
    v.box(PAL.iron, [0, side * 0.37, 2.71], [0.77, 0.03, 0.03], { jit: 0 });
    v.box(PAL.iron, [side * 0.37, 0, 2.71], [0.03, 0.77, 0.03], { jit: 0 });
  }
  v.box(PAL.iron, [0, 0, 2.93], [0.5, 0.5, 0.06], { jit: 0.02 });
  v.cyl(TILE, [0, 0, 3.09], 0.3, 0.05, 0.26, { seg: 8, jit: 0.04 });
  v.cyl(PAL.iron, [0, 0, 3.29], 0.025, 0.01, 0.16, { seg: 5, jit: 0 });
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
  // --- Waterfront kit: quay, arcade, climb, great arch, crags and trees -------------------------
  // Reusable by prefix (ss:) from any layout. Each starts at its own local origin.

  // Quay runs, 2.4 and 1.8 long. The origin is the walking line at the left end; the wall reaches 1.0
  // toward the bay and 0.3 back into the rock, and its foot stays under water. Caps and posts share
  // one front line, so a hull slides along the face without catching.
  for (const [name, len, posts, seed] of [
    ['quay', 2.4, [0.22, 0.94, 1.55, 2.2], 51],
    ['quay_end', 1.8, [0.3, 0.95, 1.6], 58],
  ]) {
    v = new Piece(name, seed);
    pieces.push(v);
    v.box(0x9a7260, [len / 2, -0.33, -0.53], [len + 0.02, 1.3, 0.94], { jit: 0.04 });
    // Separate cap stones and face blocks, so no two stretches read the same.
    for (let k = 0, x = 0; x < len - 0.01; k++) {
      const w = Math.min(v.uniform(0.28, 0.52), len - x);
      v.box(k % 3 ? 0xd9b792 : 0xc59c7c, [x + w / 2, -0.945, -0.05 + v.uniform(-0.02, 0.01)], [w, 0.2, 0.1], {
        jit: 0.09,
      });
      v.box(
        k % 2 ? 0xb98d72 : 0xa87c66,
        [x + w / 2, -0.985, -0.22 + v.uniform(-0.03, 0.02)],
        [w * 0.92, 0.04, 0.2],
        {
          jit: 0.1,
        },
      );
      x += w;
    }
    // A dark weed line at the tide, then the mooring posts set flush under the caps.
    v.box(0x3d4630, [len / 2, -0.99, -0.45], [len + 0.02, 0.03, 0.2], { jit: 0.1 });
    for (const x of posts) {
      const top = v.uniform(0.14, 0.3);
      v.box(PAL.timber_dark, [x, -0.99, (top - 0.8) / 2], [0.09, 0.11, top + 0.8], { jit: 0.08 });
    }
    v.anchor('start', [0, 0, 0]);
    v.anchor('end', [len, 0, 0]);
  }

  // Arched boat sheds standing on the quay, lit from inside. Origin = the middle of the front sill.
  v = new Piece('arcade', 52);
  pieces.push(v);
  v.box(WHITE_SHADE, [0, 0.47, 0.4], [2.5, 0.9, 0.82], { jit: 0.03 });
  v.box(WHITE, [-0.55, 0.52, 0.98], [1.1, 0.75, 0.4], { jit: 0.04 });
  v.prism(TILE, [-0.55, 0.52, 1.18], 1.24, 0.24, 0.9, { jit: 0.05 });
  v.box(TILE, [0.66, 0.44, 0.86], [1.28, 1.02, 0.1], { jit: 0.06 });
  for (const [x, r, h] of [
    [-0.82, 0.22, 0.24],
    [-0.14, 0.22, 0.24],
    [0.66, 0.36, 0.3],
  ]) {
    // stone surround, dark mouth, then the lamp glow set low inside it
    v.halfDisc(0xc59c7c, [x, -0.005, h], r + 0.07, 0.04, { seg: 7, jit: 0.07 });
    v.box(0xc59c7c, [x, -0.005, h / 2], [2 * r + 0.14, 0.04, h], { jit: 0.07 });
    v.halfDisc(DARK, [x, -0.02, h], r, 0.04, { seg: 7, jit: 0 });
    v.box(DARK, [x, -0.02, h / 2], [2 * r, 0.04, h], { jit: 0 });
    // A low doorway of lamplight behind two bars: the mouth stays dark by day.
    v.halfDisc(PAL.glow, [x, -0.04, h * 0.4], r * 0.36, 0.02, { seg: 4, mat: 'glow', jit: 0 });
    v.box(PAL.glow, [x, -0.04, h * 0.2], [r * 0.72, 0.02, h * 0.4], { mat: 'glow', jit: 0 });
    for (const bar of [-1, 1])
      v.box(DARK, [x + bar * r * 0.15, -0.055, h * 0.35], [0.025, 0.01, h * 0.7], { jit: 0 });
  }
  v.anchor('door', [-0.48, 0, 0]);

  // The long white stair from the quay to the lower street, solid down to the deck.
  for (const far of [false, true]) {
    v = new Piece(far ? 'climb_slope' : 'climb', 53);
    pieces.push(v);
    const run = 2.4,
      rise = 1.99,
      n = 11;
    const profile = [
      [0, -0.06],
      [run, -0.06],
      [run, rise],
    ];
    if (!far)
      for (let k = n - 1; k >= 0; k--) {
        profile.push([(run * k) / n, (rise * (k + 1)) / n]);
        if (k > 0) profile.push([(run * k) / n, (rise * k) / n]);
      }
    v.extrude(0xe6c6a0, profile, -0.215, 0.215, { rot: [Math.PI / 2, 0, 0], jit: 0.04 });
    // An under-stair arch and a sloping coping break up the solid wall.
    v.halfDisc(0xc59c7c, [1.75, -0.225, 0.36], 0.4, 0.03, { seg: 6, jit: 0.07 });
    v.halfDisc(DARK, [1.75, -0.24, 0.36], 0.3, 0.03, { seg: 6, jit: 0 });
    v.box(0xc59c7c, [1.75, -0.225, 0.17], [0.8, 0.03, 0.4], { jit: 0.07 });
    v.box(DARK, [1.75, -0.24, 0.17], [0.6, 0.03, 0.4], { jit: 0 });
    v.cylBetween(0xc59c7c, [0, -0.2, 0.05], [run, -0.2, rise + 0.05], 0.06, 0.06, { seg: 4 });
    v.anchor('start', [0, 0, 0]);
    v.anchor('end', [run, 0, rise]);
  }

  // The tall ochre arch that leans on the belfry. Origin = between its feet.
  v = new Piece('great_arch', 54);
  pieces.push(v);
  for (const side of [-1, 1]) v.box(OCHRE, [side * 0.52, 0, 0.1], [0.3, 0.42, 2.2], { jit: 0.05 });
  for (let i = 0; i < 7; i++) {
    const a = (Math.PI * (i + 0.5)) / 7;
    v.box(i % 2 ? OCHRE : 0xb68c36, [0.52 * Math.cos(a), 0, 1.2 + 0.52 * Math.sin(a)], [0.3, 0.42, 0.3], {
      rot: [0, -(a - Math.PI / 2), 0],
      jit: 0.05,
    });
  }
  v.box(OCHRE, [0, 0, 1.86], [1.34, 0.4, 0.26], { jit: 0.04 });
  v.box(WHITE_SHADE, [0, 0, 2.01], [1.46, 0.48, 0.08], { jit: 0.03 });

  // A faceted coral buttress: leaning slabs of uneven height with pale sun edges.
  for (const [name, seed] of [
    ['crag', 55],
    ['crag_b', 61],
  ]) {
    v = new Piece(name, seed);
    pieces.push(v);
    for (const [x, y, w, d, h, color] of [
      [0, 0.1, 1.25, 1.1, 3.0, CORAL],
      [-0.68, -0.14, 0.8, 0.85, 2.2, CORAL_DARK],
      [0.62, -0.2, 0.75, 0.8, 1.75, 0xd9664a],
      [0.22, -0.55, 0.7, 0.6, 1.1, 0xf08a63],
      [-0.3, -0.5, 0.55, 0.55, 0.65, CORAL_DARK],
    ]) {
      // A broken column of rock: three uneven rings, each shifted and narrowed, so no face is square.
      const top = h * v.uniform(0.86, 1.12);
      const ring = (z, k) => {
        const [ox, oy] = [v.uniform(-0.1, 0.1), v.uniform(-0.08, 0.08)];
        const pts = [0, 1, 2, 3, 4, 5].map((i) => {
          const a = (i / 6) * Math.PI * 2 + v.uniform(-0.3, 0.3);
          const r = 0.6 * k * v.uniform(0.75, 1.2);
          return `(${(ox + Math.cos(a) * r * w).toFixed(3)},${(oy + Math.sin(a) * r * d).toFixed(3)})`;
        });
        return `(${z.toFixed(3)},[${pts.join(',')}])`;
      };
      const rings = [ring(0, 1.05), ring(top * v.uniform(0.45, 0.65), 0.9), ring(top, 0.6)];
      v._add(`loft([${rings.join(',')}])`, { color, mat: 'paint', jit: 0.14, center: [x, y, 0] });
    }
  }

  // Umbrella pine: a forked, leaning trunk under wide flat crowns.
  for (const far of [false, true]) {
    v = new Piece(far ? 'umbrella_pine_far' : 'umbrella_pine', 56);
    pieces.push(v);
    const limb = (a, b, r0, r1) => v.cylBetween(0x6a4632, a, b, r0, r1, { seg: far ? 4 : 6, jit: 0.08 });
    limb([0, 0, -0.1], [0.16, 0, 0.85], 0.11, 0.08);
    limb([0.16, 0, 0.82], [0.46, -0.02, 1.55], 0.075, 0.045);
    limb([0.12, 0, 0.7], [-0.36, 0.04, 1.34], 0.06, 0.035);
    const crown = (color, at, r, flat) =>
      v.sphere(color, at, r, { scale: [1.35, 1.1, flat], subdiv: far ? 0 : 1, jit: 0.12 });
    crown(0x5c6b2c, [0.46, -0.02, 1.68], 0.56, 0.32);
    crown(0x71802f, [-0.38, 0.04, 1.44], 0.38, 0.32);
    if (!far) {
      crown(0x84903a, [0.62, -0.12, 1.82], 0.34, 0.34);
      crown(0x3f5226, [0.3, 0.05, 1.58], 0.46, 0.22);
    }
  }

  // Cypress: a dark narrow flame on a short stem.
  v = new Piece('cypress', 57);
  pieces.push(v);
  v.cyl(0x6a4632, [0, 0, 0.05], 0.045, 0.04, 0.3, { seg: 5 });
  v.cyl(0x4a6436, [0, 0, 0.38], 0.1, 0.17, 0.42, { seg: 7, jit: 0.12 });
  v.cyl(0x56723a, [0, 0, 0.88], 0.17, 0.11, 0.6, { seg: 7, jit: 0.12 });
  v.cyl(0x668235, [0.01, 0, 1.4], 0.11, 0.01, 0.46, { seg: 7, jit: 0.12 });

  return pieces;
}
