// Landscape kit: the small shoreline pieces every island and cove is dressed from (boulders, sea
// stacks, drift logs, marsh tufts, shingle). Placed from apps/web/src/app/world/stage/models/landscape-layout.json
// (docs/studio/kits.md); a new island or cove is mostly a layout entry, not new modelling.
//
// Build: pnpm assets build landscape   (Sculta geometry, contact check per piece, Hullyeah, paint and AO)
// Plan: each piece is built around its own origin at the water line; 1 unit is about 3.5 m.

import { PAL, Piece } from '../../studio/kit.mjs';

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
    const p = piece('rock_b', 302);
    p.sphere(PAL.stone_dark, [-0.12, 0, 0.1], 0.28, { scale: [1, 0.9, 0.75], jit: 0.09 });
    p.sphere(PAL.stone, [0.22, 0.08, 0.08], 0.2, { scale: [1, 1, 0.8], jit: 0.09 });
    p.sphere(PAL.wet, [0.05, 0, -0.03], 0.34, { scale: [1.4, 0.9, 0.4], jit: 0.05 });
    p.sphere(PAL.moss_light, [-0.1, 0.02, 0.28], 0.12, { scale: [1, 1, 0.45], jit: 0.08 });
  }
  {
    const p = piece('rock_c', 303);
    p.box(PAL.stone, [0, 0, 0.1], [0.62, 0.42, 0.2], { rot: [0, 0.12, 0.5], jit: 0.08 });
    p.box(PAL.stone_dark, [0.1, 0.05, 0.27], [0.3, 0.24, 0.14], { rot: [0.1, 0, 0.9], jit: 0.08 });
    p.box(PAL.wet, [0, 0, -0.05], [0.7, 0.5, 0.1], { rot: [0, 0, 0.5], jit: 0.05 });
  }

  // --- Sea stacks ----------------------------------------------------------------------------
  {
    const p = piece('sea_stack', 311);
    p.cyl(PAL.wet, [0, 0, -0.05], 0.66, 0.62, 0.3, { seg: 8, jit: 0.07 });
    p.cyl(PAL.stone_dark, [0, 0, 0.35], 0.62, 0.5, 0.7, { seg: 8, jit: 0.09 });
    p.cyl(PAL.stone, [0.02, 0, 1.2], 0.5, 0.36, 1.0, { seg: 7, jit: 0.1 });
    p.cyl(PAL.stone_dark, [0, 0, 2.0], 0.38, 0.26, 0.6, { seg: 7, jit: 0.1 });
    p.sphere(PAL.moss, [0, 0, 2.3], 0.28, { scale: [1, 1, 0.5], jit: 0.08 });
    p.box(PAL.moss_light, [0.12, 0.05, 2.38], [0.12, 0.12, 0.2], { taper: 0.4, jit: 0.1 });
  }
  {
    const p = piece('sea_stack_low', 312);
    p.cyl(PAL.wet, [0, 0, -0.05], 0.5, 0.46, 0.28, { seg: 7, jit: 0.07 });
    p.cyl(PAL.stone, [0, 0, 0.45], 0.46, 0.32, 0.9, { seg: 7, jit: 0.1 });
    p.sphere(PAL.moss, [0, 0, 0.9], 0.26, { scale: [1, 1, 0.5], jit: 0.08 });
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
