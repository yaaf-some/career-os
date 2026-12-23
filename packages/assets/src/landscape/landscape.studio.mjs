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
// Neighbouring faces take tones well apart, so the planes still read at dusk.
const WET = 0x141819;
const SALT = 0xd3d8cc;
const WEED = 0x2b3522;
const BASALT = [0x596166, 0x717a7c, 0x8b9190];
const LICHEN = 0x86826a;
const MOSS = [0x34452a, 0x485a2a, 0x5a6c30];
const rgb = (c) => [(c >> 16) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
const pick = (list, r) => list[Math.floor(r * list.length)];

// The game darkens everything near the water line by about half, so boulders, which sit wholly inside
// that band, start paler than the stacks or they read as black lumps.
const basalt =
  (lift, salt, low) =>
  ({ c, n, rng }) => {
    const [z, up] = [c[2], n[2]];
    const lifted = (hex, k = 1) => rgb(hex).map((x) => Math.min(1, x * lift * k));
    if (up > 0.6 && z > 0.04) {
      // broken tops: a little moss, the rest fresh pale stone
      return lifted(rng() < (low ? 0.3 : 0.45) ? pick(MOSS, rng()) : pick(BASALT, rng()));
    }
    if (z < salt[0]) return rgb(WET);
    if (z < salt[1]) return lifted(rng() < (low ? 0.5 : 0.85) ? SALT : pick(BASALT, rng()));
    if (rng() < 0.3 && z < 0.45 && !low) return lifted(WEED);
    const tone = rng() < 0.08 ? LICHEN : pick(BASALT, rng());
    return lifted(tone, 0.86 + 0.22 * Math.min(1, z / 1.4)); // damp low down, bleached higher up
  };

export const fields = { basalt: basalt(1.22, [0.2, 0.3]), boulder: basalt(1.5, [0.045, 0.085], true) };

/**
 * One basalt column: an uneven prism with a wet foot and a salt line, leaning by a few degrees, its
 * top broken off at a slant.
 */
function column(p, x, y, r, h, sides, leanX, leanY, slant, facing) {
  const boulder = p.name.startsWith('rock_');
  const turn = p.uniform(0, 1.2);
  const corners = Array.from({ length: sides }, (_, i) => ({
    a: turn + (2 * Math.PI * (i + p.uniform(-0.22, 0.22))) / sides,
    r: r * p.uniform(0.76, 1.22),
  }));
  const ring = (z, s) =>
    `(${z.toFixed(4)},[${corners
      .map((k) => `(${(Math.cos(k.a) * k.r * s).toFixed(4)},${(Math.sin(k.a) * k.r * s).toFixed(4)})`)
      .join(',')}])`;
  const over = h + r * 1.5; // the column is made too tall, then the slant cuts it back to h
  const [wet, salt] = boulder ? [0.045, 0.085] : [0.2, 0.3];
  const rings = [ring(-0.15, 1.18)];
  // distant pieces skip the salt line; so do stubs too short to show it
  if (!p.name.endsWith('_lod1') && h > salt + 0.05) rings.push(ring(wet, 1.07), ring(salt, 1.05));
  rings.push(ring(over, boulder ? 0.7 : 0.82));
  // a tilted box above the break takes the top off: its underside passes through (0, 0, h)
  const [t, f] = [(slant * Math.PI) / 180, (facing * Math.PI) / 180];
  const [tx, ty] = [-Math.asin(Math.sin(t) * Math.sin(f)), Math.atan(Math.tan(t) * Math.cos(f))];
  const up = [Math.sin(ty) * Math.cos(tx), -Math.sin(tx), Math.cos(ty) * Math.cos(tx)];
  const centre = [up[0], up[1], up[2]].map((v, i) => (v + (i === 2 ? h : 0)).toFixed(4));
  const cut = `cut(box(2,2,2) | rot(${((tx * 180) / Math.PI).toFixed(3)},0,0) | rot(0,${((ty * 180) / Math.PI).toFixed(3)},0) | move(${centre.join(',')}))`;
  p._add(`loft([${rings.join(',')}]) | ${cut}`, {
    field: boulder ? 'boulder' : 'basalt',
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
  // A column is [x, y, radius, height, sides, lean x, lean y, slant, facing]: leans and the slant of
  // its broken top are in degrees, facing is the way the broken face looks. Each rock is a tight
  // cluster of them; its _lod1 keeps the biggest with fewer sides, so the outline holds. Cliffs that
  // should read as the same stone can reuse column() and the colours below.
  const rockPiece = (name, seed, columns) => {
    const p = piece(name, seed);
    for (const c of columns) column(p, ...c);
    return p;
  };

  // Boulders are instanced in the game (placed many times with their own turn and scale). They sit
  // low in the water, with only the broken tops standing clear.
  rockPiece('rock_a', 301, [
    [-0.07, 0.02, 0.17, 0.3, 7, 5, -9, 24, 200],
    [0.13, 0.04, 0.14, 0.19, 6, -6, 15, 30, 20],
    [0.02, -0.12, 0.13, 0.11, 5, 18, 6, 22, 280],
    [-0.22, -0.06, 0.09, 0.08, 5, -12, -22, 28, 150],
    [0.22, -0.09, 0.07, 0.04, 4, 30, 35, 20, 330],
  ]);
  rockPiece('rock_a_lod1', 301, [
    [-0.07, 0.02, 0.19, 0.3, 5, 5, -9, 24, 200],
    [0.13, 0.0, 0.17, 0.17, 4, -6, 15, 30, 20],
  ]);
  rockPiece('rock_b', 302, [
    [-0.14, 0.02, 0.16, 0.25, 7, -7, -11, 28, 170],
    [0.1, 0.06, 0.13, 0.13, 5, 8, 14, 18, 60],
    [0.28, -0.03, 0.12, 0.22, 6, -4, 20, 32, 10],
    [-0.02, -0.12, 0.12, 0.07, 5, 20, -5, 24, 260],
    [-0.26, -0.09, 0.08, 0.04, 4, 14, -40, 20, 200],
  ]);
  rockPiece('rock_b_lod1', 302, [
    [-0.14, 0.02, 0.19, 0.25, 5, -7, -11, 28, 170],
    [0.13, 0.0, 0.18, 0.11, 4, 8, 14, 18, 60],
    [0.28, -0.03, 0.14, 0.21, 4, -4, 20, 32, 10],
  ]);
  // a low shelf of slabs, awash
  rockPiece('rock_c', 303, [
    [-0.12, 0.0, 0.23, 0.12, 6, 4, -10, 16, 190],
    [0.18, 0.04, 0.18, 0.08, 5, -8, 11, 20, 40],
    [0.07, -0.13, 0.12, 0.04, 4, 12, 6, 14, 290],
  ]);

  // Three sea stacks, so a wide view never shows the same one twice. Fallen blocks lie at each foot.
  rockPiece('sea_stack', 311, [
    [-0.05, 0.03, 0.3, 2.38, 7, 2, 3.5, 30, 200],
    [0.27, 0.07, 0.21, 1.62, 6, -3, 8, 34, 10],
    [0.02, 0.3, 0.19, 1.9, 5, -7, -2, 26, 90],
    [-0.31, 0.04, 0.22, 1.12, 6, 3, -9, 32, 170],
    [0.08, -0.27, 0.24, 0.72, 7, 9, 3, 24, 280],
    [-0.27, -0.27, 0.15, 0.4, 5, 16, -14, 30, 230],
    [0.35, -0.17, 0.13, 0.24, 5, 16, 18, 18, 330],
    [0.24, 0.3, 0.12, 0.2, 5, -20, 12, 20, 60],
  ]);
  rockPiece('sea_stack_lod1', 311, [
    [-0.05, 0.03, 0.34, 2.38, 5, 2, 3.5, 30, 200],
    [0.26, 0.08, 0.24, 1.62, 4, -3, 8, 34, 10],
    [0.0, 0.29, 0.22, 1.88, 4, -7, -2, 26, 90],
    [-0.2, -0.18, 0.34, 1.0, 5, 3, -9, 32, 170],
  ]);
  rockPiece('sea_stack_b', 313, [
    [-0.14, 0.02, 0.29, 1.95, 6, -2, -4, 34, 180],
    [0.17, 0.08, 0.22, 1.55, 7, -2, 4, 28, 20],
    [0.02, 0.16, 0.18, 1.22, 5, -6, 1, 30, 60],
    [0.03, -0.18, 0.3, 0.82, 7, 7, 2, 22, 270],
    [0.36, -0.14, 0.15, 0.56, 5, 8, 17, 32, 340],
    [-0.36, -0.2, 0.13, 0.3, 5, 22, -34, 24, 220],
    [0.02, 0.34, 0.16, 1.1, 5, -12, 2, 30, 90],
    [-0.36, 0.16, 0.11, 0.24, 5, -18, -16, 18, 130],
  ]);
  rockPiece('sea_stack_b_lod1', 313, [
    [-0.14, 0.02, 0.33, 1.95, 5, -2, -4, 34, 180],
    [0.17, 0.09, 0.26, 1.54, 4, -2, 4, 28, 20],
    [0.05, -0.16, 0.38, 0.8, 5, 7, 2, 22, 270],
    [0.02, 0.34, 0.19, 1.1, 4, -12, 2, 30, 90],
  ]);
  rockPiece('sea_stack_c', 314, [
    [0.04, 0.0, 0.34, 1.34, 7, 3, 5, 36, 30],
    [-0.23, 0.08, 0.25, 1.68, 6, -3, -5, 30, 170],
    [0.34, -0.08, 0.2, 0.9, 5, 6, 14, 26, 350],
    [-0.14, -0.26, 0.24, 0.6, 6, 14, -5, 28, 250],
    [0.22, 0.31, 0.17, 0.5, 5, -18, 10, 24, 80],
    [-0.38, -0.15, 0.12, 0.22, 5, 14, -18, 18, 210],
  ]);
  rockPiece('sea_stack_c_lod1', 314, [
    [0.04, 0.0, 0.38, 1.34, 5, 3, 5, 36, 30],
    [-0.23, 0.08, 0.29, 1.68, 4, -3, -5, 30, 170],
    [0.34, -0.08, 0.23, 0.9, 4, 6, 14, 26, 350],
    [-0.14, -0.24, 0.3, 0.6, 4, 14, -5, 28, 250],
  ]);
  rockPiece('sea_stack_low', 312, [
    [-0.08, 0.03, 0.24, 1.04, 7, 3, -7, 32, 200],
    [0.18, 0.06, 0.18, 0.72, 6, -4, 9, 28, 20],
    [0.03, -0.18, 0.18, 0.44, 5, 11, 3, 24, 270],
    [-0.27, -0.12, 0.11, 0.24, 5, -8, -20, 30, 150],
    [0.25, -0.15, 0.1, 0.16, 5, 15, 17, 16, 320],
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
    // Turf in the crag's own L shape, one slab per upper step, so none of it hangs over the notch.
    p.box(PAL.moss, [-0.18, 0.38, 2.92], [1.54, 0.9, 0.24], { taper: 0.84, jit: 0.05 });
    p.box(PAL.moss, [0.28, -0.1, 3.02], [0.88, 1.4, 0.24], { taper: 0.82, jit: 0.05 });
    p.box(PAL.moss_light, [-0.52, 0.42, 3.04], [0.72, 0.68, 0.16], { taper: 0.75, jit: 0.06 });
  }
  {
    const p = piece('cliff_corner_lod1', 356);
    p.box(PAL.wet, [0.05, 0.05, 0.1], [2.45, 2.4, 0.5], { rot: [0, 0, 0.2], jit: 0.06 });
    p.box(PAL.stone_dark, [0.05, 0.12, 1.56], [2.15, 2.1, 2.55], {
      rot: [0, 0, 0.2],
      taper: 0.82,
      jit: 0.09,
    });
    p.box(PAL.moss, [0.05, 0.12, 2.92], [1.76, 1.72, 0.28], { rot: [0, 0, 0.2], taper: 0.84, jit: 0.05 });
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
