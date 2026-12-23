// Landscape kit: the small shoreline pieces every island and cove is dressed from (boulders, sea
// stacks, drift logs, marsh tufts, shingle). Placed from apps/web/src/app/world/stage/models/landscape-layout.json
// (docs/studio/kits.md); a new island or cove is mostly a layout entry, not new modelling.
//
// Build: pnpm assets build landscape   (Sculta geometry, contact check per piece, Hullyeah, paint and AO)
// Plan: each piece is built around its own origin at the water line; 1 unit is about 3.5 m.

import { PAL, Piece } from '../../studio/kit.mjs';

const BARK = 0x4a3426;
const NEEDLE_LO = 0x10261f;
const NEEDLE = 0x17322d;
const NEEDLE_HI = 0x1e3c32;

// Wet, weathered basalt: one colour per face, chosen by height above the water and which way it faces.
const WET = 0x15191c;
const WEED = 0x222a1d;
const BASALT = [0x4c5357, 0x596064, 0x676d6f];
const LICHEN = 0x6b6a55;
const MOSS = [0x2b3820, 0x3e4b25, 0x50602c];
const rgb = (c) => [(c >> 16) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
const pick = (list, r) => list[Math.floor(r * list.length)];

// The game darkens everything near the water line by about half, so boulders, which sit wholly inside
// that band, start paler than the stacks or they read as black lumps.
const basalt =
  (lift) =>
  ({ c, n, rng }) => {
    const [z, up] = [c[2], n[2]];
    const lifted = (hex, k = 1) => rgb(hex).map((x) => Math.min(1, x * lift * k));
    if (up > 0.6 && z > 0.05) return lifted(rng() < 0.7 ? pick(MOSS, rng()) : BASALT[0]);
    if (z < 0.05) return rgb(WET);
    if (z < 0.2 && rng() < 0.55) return lifted(WEED);
    const tone = rng() < 0.08 ? LICHEN : pick(BASALT, rng());
    return lifted(tone, 0.74 + 0.3 * Math.min(1, z / 1.4)); // damp and dark low down, bleached higher up
  };

export const fields = { basalt: basalt(1), boulder: basalt(1.45) };

/**
 * One basalt column: an uneven prism with a tide line, leaning by a few degrees so its top breaks
 * at an angle. With a fracture height the block above is narrower and shoved aside, leaving a shelf.
 */
function column(p, x, y, r, h, sides, leanX, leanY, fracture) {
  const turn = p.uniform(0, 1.2);
  const corners = Array.from({ length: sides }, (_, i) => ({
    a: turn + (2 * Math.PI * (i + p.uniform(-0.2, 0.2))) / sides,
    r: r * p.uniform(0.78, 1.22),
  }));
  const ring = (z, s, dx = 0, dy = 0) =>
    `(${z.toFixed(4)},[${corners
      .map(
        (k) => `(${(Math.cos(k.a) * k.r * s + dx).toFixed(4)},${(Math.sin(k.a) * k.r * s + dy).toFixed(4)})`,
      )
      .join(',')}])`;
  const tide = Math.min(0.09, h * 0.45);
  const rings = [ring(-0.15, 1.16), ring(tide, 1.04)];
  if (fracture) {
    const d = Math.hypot(x, y) || 1;
    const [dx, dy] = [(-x / d) * r * 0.24, (-y / d) * r * 0.24];
    rings.push(ring(fracture, 0.98), ring(fracture + 0.04, 0.72, dx, dy), ring(h, 0.66, dx, dy));
  } else {
    rings.push(ring(h, sides > 4 ? 0.86 : 0.78));
  }
  p._add(`loft([${rings.join(',')}])`, {
    field: p.name.startsWith('rock_') ? 'boulder' : 'basalt',
    jit: 0.07,
    rot: [(leanX * Math.PI) / 180, (leanY * Math.PI) / 180, 0],
    center: [x, y, 0],
  });
}

export default function build() {
  const pieces = [];
  const piece = (name, seed) => {
    const p = new Piece(name, seed);
    pieces.push(p);
    return p;
  };

  // --- Sea rocks: broken basalt columns --------------------------------------------------------
  // A column is [x, y, radius, height, sides, lean x, lean y, fracture height]. Each rock is a tight
  // cluster of them; its _lod1 keeps the biggest columns with four sides, so the outline holds.
  const rockPiece = (name, seed, columns) => {
    const p = piece(name, seed);
    for (const c of columns) column(p, ...c);
    return p;
  };

  // Boulders are instanced in the game (placed many times with their own turn and scale).
  rockPiece('rock_a', 301, [
    [-0.08, 0.02, 0.19, 0.36, 6, 3, -7],
    [0.17, 0.05, 0.16, 0.24, 5, -4, 14],
    [0.05, -0.15, 0.15, 0.17, 5, 16, 6],
    [-0.27, -0.06, 0.12, 0.13, 5, -10, -18],
    [0.29, -0.11, 0.1, 0.08, 4, 8, 20],
  ]);
  rockPiece('rock_a_lod1', 301, [
    [-0.08, 0.02, 0.23, 0.36, 4, 3, -7],
    [0.17, 0.0, 0.21, 0.21, 4, -4, 14],
  ]);
  rockPiece('rock_b', 302, [
    [-0.17, 0.02, 0.18, 0.31, 6, -5, -9],
    [0.1, 0.07, 0.15, 0.2, 5, 6, 12],
    [0.33, -0.03, 0.15, 0.27, 5, -3, 18],
    [-0.02, -0.14, 0.14, 0.11, 5, 17, -4],
    [-0.31, -0.11, 0.1, 0.09, 4, 10, -22],
    [0.45, 0.09, 0.08, 0.07, 4, -12, 16],
  ]);
  rockPiece('rock_b_lod1', 302, [
    [-0.17, 0.02, 0.23, 0.31, 4, -5, -9],
    [0.14, 0.0, 0.22, 0.17, 4, 6, 12],
    [0.34, -0.03, 0.17, 0.26, 4, -3, 18],
  ]);
  // a low shelf of slabs, awash
  rockPiece('rock_c', 303, [
    [-0.14, 0.0, 0.26, 0.19, 5, 2, -8],
    [0.19, 0.04, 0.22, 0.13, 5, -5, 9],
    [0.08, -0.14, 0.15, 0.07, 4, 9, 4],
  ]);

  // Sea stacks: one broken spine with fracture shelves, shoulders and fallen steps at its foot.
  rockPiece('sea_stack', 311, [
    [-0.04, 0.04, 0.34, 2.4, 6, 0, 1.5, 1.45],
    [0.3, 0.07, 0.25, 1.55, 5, -1, 3, 0.85],
    [0.0, 0.34, 0.23, 1.8, 5, -3, 0],
    [-0.34, 0.09, 0.25, 1.1, 5, 1, -4],
    [0.05, -0.32, 0.27, 0.74, 6, 4, 1],
    [-0.29, -0.29, 0.19, 0.42, 5, 7, -8],
    [0.44, -0.24, 0.18, 0.3, 5, 6, 10],
  ]);
  rockPiece('sea_stack_lod1', 311, [
    [-0.04, 0.04, 0.4, 2.4, 5, 0, 1.5],
    [0.27, 0.1, 0.3, 1.6, 4, -1, 3],
    [-0.3, 0.0, 0.3, 1.1, 4, 1, -4],
    [0.05, -0.3, 0.33, 0.7, 4, 4, 1],
  ]);
  rockPiece('sea_stack_low', 312, [
    [-0.08, 0.03, 0.27, 1.02, 6, 2, -5, 0.6],
    [0.21, 0.05, 0.21, 0.7, 5, -3, 7],
    [0.04, -0.21, 0.2, 0.43, 5, 8, 2],
    [-0.3, -0.12, 0.14, 0.22, 5, -5, -14],
  ]);

  // --- Wreck: a half-sunk hull, bow cocked up, ribs bare on one side, planks adrift ----------
  {
    const p = piece('wreck_hull', 421);
    const T = PAL.timber_dark;
    // keel and stem: sunk amidships, the bow lifted out of the water
    p.box(T, [0, 0, 0.0], [2.9, 0.17, 0.15], { rot: [0, -0.1, 0], jit: 0.05 });
    p.box(T, [1.38, 0, 0.5], [0.13, 0.11, 0.95], { rot: [0, 0.32, 0], jit: 0.06 });
    p.box(T, [-1.42, 0, 0.2], [0.13, 0.11, 0.42], { rot: [0, -0.2, 0], jit: 0.06 });
    // starboard side stands: bare ribs with a run of planking left low down
    for (let i = 0; i < 7; i++) {
      const x = -1.2 + i * 0.4;
      const h = 0.95 - Math.abs(x - 0.1) * 0.22 - (i % 3 === 1 ? 0.28 : 0);
      p.box(T, [x, 0.38, h / 2 - 0.02], [0.075, 0.075, h], { rot: [0.5, 0, 0], jit: 0.06 });
    }
    p.box(PAL.timber, [0.15, 0.5, 0.16], [2.1, 0.06, 0.34], { rot: [0.48, -0.06, 0], jit: 0.07 });
    // port side is mostly under: a few broken stubs
    for (let i = 0; i < 4; i++) {
      p.box(T, [-0.95 + i * 0.62, -0.34, 0.1 + (i % 2) * 0.06], [0.075, 0.075, 0.28 + (i % 2) * 0.12], {
        rot: [-0.45, 0, 0],
        jit: 0.07,
      });
    }
    // deck beams and a bent iron knee left bare across the middle
    for (const x of [-0.4, 0.4]) p.box(T, [x, 0, 0.3], [0.07, 0.9, 0.07], { rot: [0.2, 0, 0], jit: 0.06 });
    p.box(PAL.rust_dark, [0.8, 0.33, 0.24], [0.07, 0.07, 0.36], { rot: [0.3, 0, 0.5], jit: 0.07 });
    // planks adrift on the water
    p.box(PAL.timber, [1.9, 0.55, 0.03], [0.75, 0.13, 0.05], { rot: [0, 0, 0.5], jit: 0.07 });
    p.box(PAL.timber, [-1.85, -0.6, 0.03], [0.65, 0.12, 0.05], { rot: [0, 0, -0.35], jit: 0.07 });
    p.box(PAL.timber_dark, [0.4, -0.75, 0.03], [0.55, 0.1, 0.05], { rot: [0, 0, 0.2], jit: 0.07 });
  }

  // --- Cliffs (-Y faces the bay, Z up, seated below waterline) --------------------------------
  {
    const p = piece('cliff_face_a', 331);
    // Wet basalt waterline apron
    p.box(PAL.wet, [0, 0.08, 0.1], [3.6, 1.56, 0.5], { taper: 0.94, jit: 0.06 });
    p.box(PAL.wet, [-1.1, -0.28, 0.06], [1.1, 0.85, 0.4], { rot: [0, 0, 0.14], taper: 0.9, jit: 0.07 });
    // Lower fractured basalt wall
    p.box(PAL.stone_dark, [0, 0.18, 0.92], [3.35, 1.38, 1.35], { taper: 0.88, jit: 0.09 });
    p.box(PAL.stone, [-0.95, -0.04, 0.85], [1.18, 0.92, 1.15], {
      rot: [0.06, -0.04, 0.08],
      taper: 0.82,
      jit: 0.1,
    });
    p.box(PAL.stone, [1.05, 0.02, 0.72], [1.05, 0.82, 0.98], {
      rot: [0.04, 0.05, -0.1],
      taper: 0.8,
      jit: 0.09,
    });
    // Upper terraced ledge stepping back
    p.box(PAL.stone, [-0.12, 0.34, 2.02], [2.95, 1.12, 1.15], { taper: 0.86, jit: 0.09 });
    p.box(PAL.stone_dark, [0.92, 0.28, 1.78], [1.1, 0.95, 0.95], {
      rot: [0, 0.05, -0.08],
      taper: 0.84,
      jit: 0.09,
    });
    p.box(PAL.stone_dark, [-1.05, 0.38, 2.25], [0.95, 0.9, 1.1], {
      rot: [0, -0.05, 0.1],
      taper: 0.82,
      jit: 0.09,
    });
    // Mossy coastal turf cap
    p.box(PAL.moss, [0, 0.42, 2.7], [2.75, 1.0, 0.36], { taper: 0.86, jit: 0.08 });
    p.box(PAL.moss_light, [-0.92, 0.44, 2.86], [0.92, 0.8, 0.22], { taper: 0.78, jit: 0.09 });
    p.box(PAL.moss, [0.88, 0.36, 2.34], [0.95, 0.82, 0.26], { taper: 0.78, jit: 0.08 });
  }
  {
    const p = piece('cliff_face_a_lod1', 354);
    p.box(PAL.wet, [0, 0.08, 0.1], [3.55, 1.5, 0.48], { jit: 0.06 });
    p.box(PAL.stone_dark, [0, 0.24, 1.48], [3.2, 1.24, 2.4], { taper: 0.84, jit: 0.09 });
    p.box(PAL.moss, [0, 0.38, 2.74], [2.6, 0.96, 0.32], { taper: 0.82, jit: 0.08 });
  }
  {
    const p = piece('cliff_face_b', 332);
    // Wet foot + projecting buttress
    p.box(PAL.wet, [0, 0.12, 0.12], [3.2, 1.68, 0.56], { taper: 0.94, jit: 0.06 });
    p.box(PAL.wet, [0.45, -0.5, 0.08], [1.22, 0.88, 0.44], { rot: [0, 0, -0.12], taper: 0.88, jit: 0.07 });
    // Main basalt mass
    p.box(PAL.stone_dark, [0, 0.22, 1.15], [2.95, 1.48, 1.75], { taper: 0.86, jit: 0.09 });
    p.box(PAL.stone, [0.45, -0.24, 1.0], [1.12, 0.95, 1.5], {
      rot: [0.05, 0.04, -0.08],
      taper: 0.78,
      jit: 0.1,
    });
    p.box(PAL.stone, [-0.88, 0.04, 1.55], [1.15, 1.05, 1.45], {
      rot: [0, -0.04, 0.12],
      taper: 0.82,
      jit: 0.09,
    });
    // Tall upper spire block
    p.box(PAL.stone_dark, [-0.15, 0.38, 2.65], [2.35, 1.15, 1.55], { taper: 0.82, jit: 0.09 });
    p.box(PAL.stone, [0.58, 0.3, 2.38], [1.05, 0.96, 1.2], { taper: 0.76, jit: 0.1 });
    // Ledge and summit turf
    p.box(PAL.moss, [-0.12, 0.42, 3.5], [2.05, 0.98, 0.34], { taper: 0.8, jit: 0.08 });
    p.box(PAL.moss_light, [0.46, -0.16, 1.78], [0.88, 0.72, 0.2], { taper: 0.74, jit: 0.09 });
    p.box(PAL.moss, [-0.82, 0.14, 2.3], [0.9, 0.78, 0.22], { taper: 0.78, jit: 0.08 });
  }
  {
    const p = piece('cliff_face_b_lod1', 355);
    p.box(PAL.wet, [0, 0.1, 0.12], [3.15, 1.62, 0.52], { jit: 0.06 });
    p.box(PAL.stone_dark, [0, 0.28, 1.85], [2.8, 1.32, 3.1], { taper: 0.78, jit: 0.09 });
    p.box(PAL.moss, [-0.1, 0.4, 3.48], [2.0, 0.92, 0.32], { taper: 0.78, jit: 0.08 });
  }
  {
    const p = piece('cliff_corner', 333);
    // 90-degree headland corner turning from -Y to +X
    p.box(PAL.wet, [-0.25, 0.3, 0.1], [2.4, 1.4, 0.52], { taper: 0.94, jit: 0.06 });
    p.box(PAL.wet, [0.35, -0.25, 0.1], [1.4, 2.35, 0.52], { taper: 0.94, jit: 0.06 });
    // Lower stone wings
    p.box(PAL.stone_dark, [-0.22, 0.32, 1.0], [2.15, 1.25, 1.5], { taper: 0.86, jit: 0.09 });
    p.box(PAL.stone, [0.32, -0.22, 1.05], [1.22, 2.1, 1.6], { taper: 0.84, jit: 0.09 });
    // Corner prow buttress facing (-Y, +X)
    p.box(PAL.stone, [0.58, -0.62, 0.88], [1.05, 1.05, 1.35], {
      rot: [0.05, -0.05, 0.72],
      taper: 0.8,
      jit: 0.1,
    });
    // Upper step
    p.box(PAL.stone_dark, [-0.18, 0.38, 2.22], [1.85, 1.08, 1.25], { taper: 0.82, jit: 0.09 });
    p.box(PAL.stone, [0.28, -0.1, 2.3], [1.08, 1.72, 1.35], { taper: 0.8, jit: 0.09 });
    // Mossy corner crown
    p.box(PAL.moss, [0.05, 0.15, 3.0], [1.78, 1.68, 0.36], { rot: [0, 0, 0.25], taper: 0.82, jit: 0.08 });
    p.box(PAL.moss_light, [-0.52, 0.42, 2.94], [0.9, 0.82, 0.22], { taper: 0.75, jit: 0.09 });
  }
  {
    const p = piece('cliff_corner_lod1', 356);
    p.box(PAL.wet, [0.05, 0.05, 0.1], [2.45, 2.4, 0.5], { rot: [0, 0, 0.2], jit: 0.06 });
    p.box(PAL.stone_dark, [0.05, 0.12, 1.56], [2.15, 2.1, 2.55], {
      rot: [0, 0, 0.2],
      taper: 0.82,
      jit: 0.09,
    });
    p.box(PAL.moss, [0.05, 0.15, 2.96], [1.75, 1.65, 0.32], { rot: [0, 0, 0.2], taper: 0.8, jit: 0.08 });
  }

  // --- Beach / shoreline strip (-Y meets the water) -----------------------------------------
  {
    const p = piece('beach_strip', 341);
    // Wet tideline apron dipping below waterline at -Y
    p.box(PAL.wet, [0, -0.62, -0.02], [3.8, 0.9, 0.16], { rot: [0.09, 0, 0], jit: 0.05 });
    // Sloped weathered sand / shingle bank rising toward +Y
    p.box(PAL.plaster, [0, 0.04, 0.1], [3.65, 1.25, 0.22], { rot: [0.14, 0, 0], taper: 0.94, jit: 0.07 });
    p.box(PAL.timber_grey, [0.08, 0.52, 0.22], [3.5, 0.85, 0.28], {
      rot: [0.12, 0, 0],
      taper: 0.9,
      jit: 0.07,
    });
    // Low mossy turf edge behind the beach
    p.box(PAL.moss, [0, 0.92, 0.3], [3.4, 0.65, 0.28], { taper: 0.86, jit: 0.08 });
    // Scattered seated shingle stones
    p.box(PAL.stone, [-1.05, -0.18, 0.14], [0.46, 0.32, 0.16], {
      rot: [0.08, 0.05, 0.4],
      taper: 0.72,
      jit: 0.08,
    });
    p.box(PAL.stone_dark, [0.92, 0.05, 0.19], [0.38, 0.28, 0.18], {
      rot: [0.05, -0.06, -0.5],
      taper: 0.7,
      jit: 0.08,
    });
    p.box(PAL.stone, [0.18, -0.34, 0.1], [0.3, 0.22, 0.14], { rot: [0.1, 0, 0.8], taper: 0.75, jit: 0.08 });
    p.box(PAL.stone_dark, [-0.35, 0.38, 0.28], [0.32, 0.24, 0.16], {
      rot: [0, 0.08, 0.2],
      taper: 0.74,
      jit: 0.08,
    });
  }
  {
    const p = piece('beach_strip_lod1', 357);
    p.box(PAL.wet, [0, -0.58, -0.01], [3.75, 0.95, 0.16], { rot: [0.09, 0, 0], jit: 0.05 });
    p.box(PAL.plaster, [0, 0.36, 0.18], [3.55, 1.65, 0.3], { rot: [0.13, 0, 0], taper: 0.92, jit: 0.07 });
  }

  // --- Coastal pines (instanced/merged via kit planner) -------------------------------------
  {
    const p = piece('pine_small', 361);
    p.cyl(BARK, [0, 0, 0.09], 0.06, 0.042, 0.32, { seg: 5, jit: 0.04 });
    p.cyl(NEEDLE_LO, [0.01, -0.01, 0.42], 0.34, 0.02, 0.42, { seg: 6, rot: [0.04, 0.03, 0.2], jit: 0.07 });
    p.cyl(NEEDLE, [0.02, -0.02, 0.68], 0.27, 0.018, 0.42, { seg: 6, rot: [0.05, 0.03, 0.7], jit: 0.07 });
    p.cyl(NEEDLE_HI, [0.03, -0.03, 0.94], 0.19, 0.012, 0.42, { seg: 5, rot: [0.06, 0.04, 1.1], jit: 0.07 });
  }
  {
    const p = piece('pine_small_lod1', 362);
    p.cyl(BARK, [0, 0, 0.09], 0.06, 0.042, 0.32, { seg: 4, jit: 0.04 });
    p.cyl(NEEDLE, [0.02, -0.02, 0.66], 0.33, 0.015, 0.9, { seg: 5, rot: [0.04, 0.03, 0.2], jit: 0.07 });
  }
  {
    const p = piece('pine_tall', 363);
    p.cyl(BARK, [0, 0, 0.2], 0.08, 0.052, 0.56, { seg: 5, jit: 0.04 });
    p.cyl(NEEDLE_LO, [0.01, 0, 0.68], 0.46, 0.024, 0.64, { seg: 6, rot: [0.03, -0.02, 0.15], jit: 0.07 });
    p.cyl(NEEDLE, [0.02, -0.01, 1.08], 0.36, 0.02, 0.62, { seg: 6, rot: [0.04, -0.02, 0.65], jit: 0.07 });
    p.cyl(NEEDLE_HI, [0.03, -0.02, 1.46], 0.25, 0.014, 0.6, { seg: 5, rot: [0.05, -0.02, 1.15], jit: 0.07 });
  }
  {
    const p = piece('pine_tall_lod1', 364);
    p.cyl(BARK, [0, 0, 0.2], 0.08, 0.052, 0.56, { seg: 4, jit: 0.04 });
    p.cyl(NEEDLE, [0.02, -0.01, 1.05], 0.44, 0.016, 1.38, { seg: 5, rot: [0.03, -0.02, 0.15], jit: 0.07 });
  }

  // --- Shore dressing ------------------------------------------------------------------------
  {
    const p = piece('driftwood', 321);
    p.cylBetween(PAL.timber_grey, [-0.5, 0, 0.04], [0.5, 0.1, 0.06], 0.06, 0.05, { seg: 6, jit: 0.07 });
    p.cylBetween(PAL.timber_dark, [0.1, 0.05, 0.05], [0.3, 0.4, 0.1], 0.03, 0.02, { seg: 5, jit: 0.07 });
  }
  {
    const p = piece('marsh_tuft', 322);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const h = 0.45 + p.uniform(0, 0.3);
      p.box(
        k % 2 ? PAL.moss_light : PAL.moss,
        [Math.cos(a) * 0.08, Math.sin(a) * 0.08, h / 2 - 0.02],
        [0.05, 0.03, h],
        {
          taper: 0.3,
          rot: [Math.sin(a) * 0.2, -Math.cos(a) * 0.2, 0],
          jit: 0.08,
        },
      );
    }
  }
  {
    const p = piece('shingle', 323);
    p.sphere(PAL.plaster, [0, 0, 0.0], 0.5, { scale: [1.3, 1, 0.14], jit: 0.07 });
    p.sphere(PAL.stone, [0.25, 0.1, 0.02], 0.2, { scale: [1, 1, 0.3], jit: 0.08 });
    p.sphere(PAL.stone_dark, [-0.3, -0.12, 0.02], 0.15, { scale: [1, 1, 0.3], jit: 0.08 });
  }

  return pieces;
}
