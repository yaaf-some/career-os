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

export default function build() {
  const pieces = [];
  const piece = (name, seed) => {
    const p = new Piece(name, seed);
    pieces.push(p);
    return p;
  };

  // --- Boulders (instanced in the game: placed many times) ---------------------------------
  {
    const p = piece('rock_a', 301);
    p.sphere(PAL.stone, [0, 0, 0.12], 0.34, { scale: [1.2, 0.9, 0.7], jit: 0.09 });
    p.sphere(PAL.wet, [0, 0, -0.02], 0.3, { scale: [1.3, 1.0, 0.45], jit: 0.06 });
    p.sphere(PAL.moss, [0.04, 0, 0.3], 0.16, { scale: [1, 0.9, 0.45], jit: 0.08 });
  }
  {
    const p = piece('rock_a_lod1', 351);
    p.box(PAL.wet, [0, 0, 0.0], [0.76, 0.58, 0.2], { jit: 0.06 });
    p.box(PAL.stone, [0, 0, 0.18], [0.68, 0.5, 0.24], { taper: 0.72, jit: 0.09 });
  }
  {
    const p = piece('rock_b', 302);
    p.sphere(PAL.stone_dark, [-0.12, 0, 0.1], 0.28, { scale: [1, 0.9, 0.75], jit: 0.09 });
    p.sphere(PAL.stone, [0.22, 0.08, 0.08], 0.2, { scale: [1, 1, 0.8], jit: 0.09 });
    p.sphere(PAL.wet, [0.05, 0, -0.03], 0.34, { scale: [1.4, 0.9, 0.4], jit: 0.05 });
    p.sphere(PAL.moss_light, [-0.1, 0.02, 0.28], 0.12, { scale: [1, 1, 0.45], jit: 0.08 });
  }
  {
    const p = piece('rock_b_lod1', 352);
    p.box(PAL.wet, [0.05, 0, -0.01], [0.9, 0.58, 0.2], { jit: 0.05 });
    p.box(PAL.stone_dark, [-0.12, 0, 0.16], [0.5, 0.44, 0.26], { taper: 0.72, jit: 0.09 });
    p.box(PAL.stone, [0.22, 0.08, 0.13], [0.36, 0.36, 0.22], { taper: 0.75, jit: 0.09 });
  }
  {
    const p = piece('rock_c', 303);
    p.sphere(PAL.stone, [0, 0, 0.06], 0.3, { scale: [1.5, 1, 0.5], jit: 0.1 });
  }

  // --- Sea stacks ----------------------------------------------------------------------------
  {
    const p = piece('sea_stack', 311);
    p.cyl(PAL.wet, [0, 0, -0.05], 0.66, 0.62, 0.3, { seg: 8, jit: 0.07 });
    // Pale stone: the plain PAL.stone reads near-black against the sea in daylight (backlit vertical faces).
    p.cyl(0x8e908e, [0, 0, 0.35], 0.62, 0.5, 0.7, { seg: 8, jit: 0.09 });
    p.cyl(0x8e908e, [0.02, 0, 1.2], 0.5, 0.36, 1.0, { seg: 7, jit: 0.1 });
    p.cyl(0x8e908e, [0, 0, 2.0], 0.38, 0.26, 0.6, { seg: 7, jit: 0.1 });
    p.sphere(PAL.moss, [0, 0, 2.3], 0.28, { scale: [1, 1, 0.5], jit: 0.08 });
    p.box(PAL.moss_light, [0.12, 0.05, 2.38], [0.12, 0.12, 0.2], { taper: 0.4, jit: 0.1 });
  }
  {
    const p = piece('sea_stack_lod1', 353);
    p.cyl(PAL.wet, [0, 0, 0.05], 0.64, 0.58, 0.4, { seg: 5, jit: 0.07 });
    p.cyl(0x8e908e, [0, 0, 1.25], 0.56, 0.28, 2.15, { seg: 5, jit: 0.09 });
    p.box(PAL.moss, [0, 0, 2.32], [0.46, 0.42, 0.22], { taper: 0.65, jit: 0.08 });
  }
  {
    const p = piece('sea_stack_low', 312);
    p.cyl(PAL.wet, [0, 0, -0.05], 0.5, 0.46, 0.28, { seg: 7, jit: 0.07 });
    p.cyl(0x8e908e, [0, 0, 0.45], 0.46, 0.32, 0.9, { seg: 7, jit: 0.1 });
    p.sphere(PAL.moss, [0, 0, 0.9], 0.26, { scale: [1, 1, 0.5], jit: 0.08 });
  }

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
