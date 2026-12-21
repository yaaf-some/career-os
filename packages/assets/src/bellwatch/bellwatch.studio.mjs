// Bellwatch: the stilt village with the bell tower (approved Field Notes plate "Bellwatch",
// apps/wheelhouse/p/bellwatch-2.webp), as a kit of pieces: stilt platforms, the braced bell tower,
// the covered bridge, berth stairs, houses and deck dressing.
//
// Every piece is its own node in one GLB, built around its own origin; the game places them from
// apps/web/src/app/world/stage/models/bellwatch-layout.json and merges them per material at load
// (docs/studio/kits.md). Platforms are parametric, so a new jetty or stilt cluster is a layout entry.
//
// Build: pnpm assets build bellwatch   (Sculta geometry, contact check per piece, Hullyeah, paint and AO)
// Plan: each piece faces the bay along -Y (game +z). Platforms are centred on their origin at the
// water line; houses and props stand at their floor. 1 unit is about 3.5 m. Look rules: docs/design/model-style.md.

import { PAL, Piece } from '../../studio/kit.mjs';

const FRONT = Math.PI; // a house with facing=FRONT has its door toward the bay (-Y)
const DECK = 0.78; // village deck height above the water line

export default function build() {
  const pieces = [];
  const piece = (name, seed) => {
    const p = new Piece(name, seed);
    pieces.push(p);
    return p;
  };

  // --- Stilt platforms (centred on their origin) --------------------------------------------
  function platform(name, seed, w, d, { z = DECK, step = 0.65, along = 'x', brace = true } = {}) {
    const town = piece(name, seed);
    const [x0, x1, y0, y1] = [-w / 2, w / 2, -d / 2, d / 2];
    town.deck(x0, x1, y0, y1, z, { along });
    // Hanging moss drapes the three outer edges of every platform (Bell Marsh board)
    town.moss(x0 + 0.1, x1 - 0.1, y0, z - 0.03, { along: 'x', side: -1 });
    town.moss(y0 + 0.1, y1 - 0.1, x0, z - 0.03, { along: 'y', side: -1 });
    town.moss(y0 + 0.1, y1 - 0.1, x1, z - 0.03, { along: 'y', side: 1 });
    const nx = Math.max(1, Math.round((x1 - x0) / step));
    const ny = Math.max(1, Math.round((y1 - y0) / step));
    const xs = Array.from({ length: nx + 1 }, (_, i) => x0 + 0.08 + (i * (x1 - x0 - 0.16)) / nx);
    const ys = Array.from({ length: ny + 1 }, (_, j) => y0 + 0.08 + (j * (y1 - y0 - 0.16)) / ny);
    for (const x of xs) for (const y of ys) town.piling(x, y, z - 0.03, { thick: 0.1 });
    if (brace) {
      // X bracing on the front row, the way the plates show it (every other bay)
      for (let i = 0; i < xs.length - 1; i += 2) {
        const a = xs[i];
        const b = xs[i + 1];
        const mx = (a + b) / 2;
        const L = Math.hypot(b - a, z - 0.15);
        const ang = Math.atan2(z - 0.15, b - a);
        for (const s of [1, -1])
          town.box(PAL.timber_dark, [mx, ys[0] - 0.02, (z + 0.15) / 2], [L, 0.045, 0.045], {
            rot: [0, s * ang, 0],
            jit: 0.05,
          });
      }
    }
    for (const y of [y0, y1])
      town.box(PAL.timber_dark, [(x0 + x1) / 2, y, z - 0.07], [x1 - x0 + 0.06, 0.08, 0.09], { jit: 0.04 });
    return town;
  }
  platform('stilts_turret', 11, 1.55, 1.35); // under the turret house
  platform('stilts_tower', 12, 1.8, 1.75); // under the bell tower
  platform('stilts_cluster', 13, 1.85, 2.25); // the right cluster
  platform('stilts_back', 14, 3.2, 1.5, { z: DECK + 0.05 }); // the back row
  platform('stilts_berth', 15, 2.4, 0.85, { z: 0.3, step: 0.6, brace: false }); // the low lit berth

  // --- The bell tower (origin: its centre at the water line) -------------------------------
  {
    const town = piece('bell_tower', 16);
    const [TX, TY] = [0, 0];
    const top = 3.55;
    // four splayed legs from the water to the lantern deck: heavy, slightly out of true
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const bx = TX + sx * 0.74;
        const by = TY + sy * 0.6;
        const tx = TX + sx * 0.44;
        const ty = TY + sy * 0.38;
        const L = Math.hypot(tx - bx, ty - by, top);
        const ax = Math.atan2(ty - by, top) * -1;
        const ay = Math.atan2(tx - bx, top);
        town.box(PAL.timber, [(bx + tx) / 2, (by + ty) / 2, top / 2], [0.22, 0.22, L], {
          rot: [ax, ay, 0],
          lean: 0.01,
          jit: 0.04,
        });
        town.box(PAL.moss, [bx, by, 0.08], [0.27, 0.27, 0.2], { jit: 0.05 });
        town.box(PAL.wet, [bx, by, -0.25], [0.25, 0.25, 0.3], { jit: 0.03 });
      }
    }
    // girts, with knee braces under each; one raking brace low down where the plate has it
    for (const z0 of [DECK + 0.1, 1.85, 2.95]) {
      const f = z0 / top;
      const hw = 0.74 - (0.74 - 0.44) * f;
      const hd = 0.6 - (0.6 - 0.38) * f;
      for (const sy of [-1, 1]) {
        town.box(PAL.timber_dark, [TX, TY + sy * hd, z0], [hw * 2 + 0.16, 0.11, 0.12], { jit: 0.04 });
        town.box(PAL.timber_dark, [TX + sy * hw, TY, z0], [0.11, hd * 2 + 0.16, 0.12], { jit: 0.04 });
        if (z0 > 1) {
          for (const sx of [-1, 1])
            town.box(PAL.timber, [TX + sx * (hw - 0.16), TY + sy * hd, z0 - 0.15], [0.38, 0.07, 0.07], {
              rot: [0, sx * 0.75, 0],
              jit: 0.05,
            });
        }
      }
    }
    {
      const z0 = DECK + 0.1;
      const z1 = 1.85;
      const hw = 0.66;
      const L = Math.hypot(hw * 2, z1 - z0);
      const ang = Math.atan2(z1 - z0, hw * 2);
      for (const sy of [-1, 1])
        town.box(PAL.timber, [TX, TY + sy * 0.57, (z0 + z1) / 2], [L, 0.07, 0.08], {
          rot: [0, sy * ang, 0],
          jit: 0.05,
        });
    }
    // the bell hangs from the headstock, under the lantern deck
    town.bell([TX, TY, 2.88], 0.3, 0.46);
    town.box(PAL.timber_dark, [TX, TY, 2.95], [1.0, 0.16, 0.16], { jit: 0.03 });
    // red banners on the front legs
    for (const sx of [-1, 1]) {
      town.box(PAL.red_cloth, [TX + sx * 0.72, TY - 0.6, 2.25], [0.2, 0.02, 0.62], { lean: 0.02, jit: 0.05 });
      town.box(PAL.brass, [TX + sx * 0.72, TY - 0.61, 2.22], [0.06, 0.02, 0.18], { jit: 0.05 });
      town.box(PAL.timber_dark, [TX + sx * 0.72, TY - 0.6, 2.58], [0.26, 0.04, 0.04], { jit: 0.03 });
    }
    // lantern deck with rail, lantern room, copper dome, finial
    town.box(PAL.timber_dark, [TX, TY, top], [1.25, 1.1, 0.12], { jit: 0.04 });
    town.box(PAL.trim, [TX, TY, top + 0.07], [1.3, 1.15, 0.04], { jit: 0.04 });
    for (const sx of [-1, 1]) {
      town.box(PAL.timber, [TX, TY + sx * 0.55, top + 0.22], [1.25, 0.04, 0.04], { jit: 0.04 });
      town.box(PAL.timber, [TX + sx * 0.62, TY, top + 0.22], [0.04, 1.1, 0.04], { jit: 0.04 });
      for (let k = 0; k < 5; k++)
        town.box(PAL.timber, [TX - 0.55 + k * 0.275, TY + sx * 0.55, top + 0.12], [0.03, 0.03, 0.2], {
          jit: 0.04,
        });
    }
    town.cyl(PAL.timber, [TX, TY, top + 0.12], 0.42, 0.42, 0.08, { seg: 8, jit: 0.04 });
    town.cyl(PAL.glow, [TX, TY, top + 0.42], 0.34, 0.34, 0.5, { seg: 8, mat: 'glow', jit: 0 });
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4 + Math.PI / 8;
      town.box(
        PAL.timber_dark,
        [TX + Math.cos(a) * 0.35, TY + Math.sin(a) * 0.35, top + 0.42],
        [0.045, 0.045, 0.52],
        { rot: [0, 0, a], jit: 0.03 },
      );
    }
    town.cyl(PAL.copper_dark, [TX, TY, top + 0.7], 0.46, 0.4, 0.07, { seg: 8, jit: 0.04 });
    town.dome(PAL.copper, [TX, TY, top + 0.72], 0.4, 0.55, { seg: 8, rings: 3 });
    town.cyl(PAL.brass, [TX, TY, top + 1.32], 0.05, 0.02, 0.18, { seg: 6, jit: 0 });
    town.cyl(PAL.brass, [TX, TY, top + 1.44], 0.045, 0.045, 0.06, { seg: 6, jit: 0 });
    town.anchor('beacon', [TX, TY, top + 0.42]);
    town.anchor('bell', [TX, TY, 2.88]);
  }

  // --- Berth stairs up to the tower platform (origin: the stair's middle foot) --------------
  {
    const town = piece('berth_stairs', 17);
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      town.box(PAL.trim, [0.07 - 0.02 * i, -0.31 + t * 0.62, 0.34 + t * (DECK - 0.34)], [0.5, 0.12, 0.05], {
        jit: 0.07,
      });
    }
    // feet on the berth deck, so the stair stands on something
    for (const sx of [-1, 1])
      town.box(PAL.timber, [sx * 0.27, -0.31, 0.17], [0.07, 0.07, 0.34], { jit: 0.04 });
    for (const sx of [-1, 1]) {
      const L = Math.hypot(0.62, DECK - 0.3);
      town.box(PAL.timber, [sx * 0.27, 0, 0.56], [0.05, L, 0.06], {
        rot: [Math.atan2(DECK - 0.3, 0.62), 0, 0],
        jit: 0.05,
      });
      town.box(PAL.timber, [sx * 0.27, 0, 0.86], [0.04, L, 0.04], {
        rot: [Math.atan2(DECK - 0.3, 0.62), 0, 0],
        jit: 0.05,
      });
      for (const t of [0.1, 0.5, 0.9]) {
        const py = -0.31 + t * 0.62;
        const lo = 0.34 + t * (DECK - 0.34);
        const hi = 0.86 + py * ((DECK - 0.3) / 0.62);
        town.box(PAL.timber, [sx * 0.27, py, (lo + hi) / 2], [0.04, 0.04, hi - lo], { jit: 0.05 });
      }
    }
  }

  // --- Covered bridge (origin: its centre at the water line) -------------------------------
  {
    const town = piece('covered_bridge', 18);
    const BZ = DECK + 0.02;
    town.deck(-0.65, 0.65, -0.2, 0.2, BZ, { plank: 0.14 });
    for (const x of [-0.35, 0.05, 0.45])
      for (const y of [-0.18, 0.18]) town.piling(x, y, BZ - 0.02, { thick: 0.08 });
    for (const y of [-0.2, 0.2]) {
      town.rail([-0.65, y], [0.65, y], BZ, { h: 0.3, posts: 5 });
      for (let k = 0; k < 4; k++)
        town.box(PAL.timber, [-0.6 + k * 0.4, y, BZ + 0.455], [0.05, 0.05, 0.91], { lean: 0.02, jit: 0.05 });
    }
    // Pale knee braces reveal each arch against the dark covered span.
    for (const y of [-0.2, 0.2]) {
      for (let k = 0; k < 3; k++) {
        const x = -0.6 + k * 0.4;
        for (const side of [-1, 1]) {
          town.box(PAL.trim, [x + 0.2 + side * 0.12, y, BZ + 0.76], [0.26, 0.06, 0.044], {
            rot: [0, (side * Math.PI) / 4, 0],
          });
        }
      }
      town.box(PAL.trim, [0, y, BZ + 0.85], [1.4, 0.068, 0.06]);
    }
    // arched bents carrying a copper roof
    for (const side of [-1, 1])
      town.box(PAL.copper, [0, side * 0.15, BZ + 0.93], [1.5, 0.36, 0.05], {
        rot: [side * -0.42, 0, 0],
        jit: 0.06,
      });
    town.box(PAL.copper_light, [0, 0, BZ + 1.0], [1.52, 0.05, 0.05], { jit: 0.04 });
    for (let k = 0; k < 3; k++) town.lantern([-0.45 + k * 0.45, 0, BZ + 0.72], 0.06, true, 0.17);
  }

  // --- Houses (origin: the floor centre) ----------------------------------------------------
  {
    const town = piece('house_turret', 19);
    // turret house: two storeys, dome turret on the gable
    const ch = town.house(0, 0, 0, 1.1, 0.95, 1.05, {
      wall: 'timber',
      facing: FRONT,
      floors: 2,
      windows: 2,
      chimneySide: -1,
    });
    if (ch) town.anchor('chimney_0', ch);
    // the turret body runs down through the ridge so it is built into the house
    town.box(PAL.timber, [0, 0, 1.5], [0.36, 0.36, 0.92], { jit: 0.04 });
    town.window(0, -0.19, 1.78, 0.12, 0.16, FRONT);
    town.cyl(PAL.copper_dark, [0, 0, 1.99], 0.29, 0.29, 0.05, { seg: 8 });
    town.dome(PAL.copper, [0, 0, 2.0], 0.24, 0.36, { seg: 8, rings: 3 });
    town.cyl(PAL.brass, [0, 0, 2.42], 0.03, 0.015, 0.12, { seg: 6, jit: 0 });
    // a lean-to on its side
    town.box(PAL.timber_grey, [-0.6, 0.4, 0.3], [0.35, 0.45, 0.6], { jit: 0.05 });
    town.box(PAL.copper, [-0.6, 0.4, 0.69], [0.46, 0.55, 0.05], { rot: [0, -0.3, 0], jit: 0.06 });
  }
  {
    const town = piece('house_tall', 20);
    const ch = town.house(0, 0, 0, 1.2, 1.0, 1.15, { wall: 'timber', facing: FRONT, floors: 2, windows: 3 });
    if (ch) town.anchor('chimney_1', ch);
  }
  {
    const town = piece('house_low', 21);
    town.house(0, 0, 0, 0.95, 0.8, 0.8, {
      wall: 'timber_grey',
      facing: FRONT + 0.06,
      windows: 2,
      chimney: false,
      door: false,
    });
  }
  {
    const town = piece('house_back_a', 22);
    const ch = town.house(0, 0, 0, 0.9, 0.8, 0.85, {
      wall: 'timber_dark',
      facing: FRONT - 0.05,
      windows: 2,
    });
    if (ch) town.anchor('chimney_2', ch);
  }
  {
    const town = piece('house_back_b', 23);
    town.house(0, 0, 0, 0.75, 0.7, 0.7, {
      wall: 'timber',
      facing: FRONT + 0.04,
      windows: 1,
      chimney: false,
    });
  }
  {
    const town = piece('house_back_c', 24);
    town.house(0, 0, 0, 0.85, 0.75, 0.95, {
      wall: 'timber_grey',
      facing: FRONT,
      windows: 2,
      chimney: false,
    });
  }

  // --- Deck dressing -------------------------------------------------------------------------
  {
    // a gallery rail along the cluster's berth edge (origin: its middle, at deck height)
    const town = piece('gallery_rail', 25);
    town.rail([-0.9, 0], [0.9, 0], 0, { h: 0.3 });
  }
  {
    // a ladder leaning on the cluster's front, from the berth up to the deck edge (origin: its foot)
    const town = piece('ladder', 26);
    for (let i = 0; i < 7; i++) {
      const z = 0.18 + i * 0.1;
      town.box(PAL.timber, [0, 0.155 * z, z], [0.3, 0.04, 0.03], { jit: 0.05 });
    }
    for (const sx of [-1, 1])
      town.box(PAL.timber, [sx * 0.15, 0.07, 0.45], [0.04, 0.04, 0.9], { rot: [-0.155, 0, 0], jit: 0.05 });
  }
  {
    // bollards, lamps, crates, a coiled rope and fenders along the lit berth (origin: its middle)
    const town = piece('berth_props', 27);
    const [OX, OY] = [2.95, -2.65];
    const BZ = 0.33; // the berth deck surface; the piece stands on it
    for (const x of [2.0, 2.8, 3.6]) {
      town.cyl(PAL.iron, [x - OX, -2.98 - OY, 0.42 - BZ], 0.06, 0.07, 0.18, { seg: 8 });
      town.cyl(PAL.iron, [x - OX, -2.98 - OY, 0.52 - BZ], 0.085, 0.085, 0.04, { seg: 8 });
    }
    town.lamppost(2.35 - OX, -2.95 - OY, 0, 0.75);
    town.lamppost(3.95 - OX, -2.3 - OY, 0, 0.75);
    [
      [3.1, -2.45],
      [3.3, -2.5],
      [3.2, -2.35],
    ].forEach(([x, y], k) => {
      town.box(
        k % 2 ? PAL.timber : PAL.trim,
        [x - OX, y - OY, 0.42 - BZ + (k === 2 ? 0.15 : 0)],
        [0.17, 0.17, 0.15],
        {
          rot: [0, 0, 0.3 * k],
          jit: 0.08,
        },
      );
    });
    town.ring(PAL.timber_dark, [2.65 - OX, -2.4 - OY, 0.5 - BZ], 0.17, 0.03, {
      seg: 12,
      rot: [Math.PI / 2, 0, 0],
    });
    town.cyl(PAL.rope, [2.65 - OX, -2.4 - OY, 0.5 - BZ], 0.13, 0.13, 0.22, {
      seg: 10,
      rot: [Math.PI / 2, 0, 0],
    });
    town.cyl(PAL.rope, [3.75 - OX, -2.75 - OY, 0.36 - BZ], 0.12, 0.08, 0.06, { seg: 10 });
    // fenders on the berth face
    for (const x of [2.2, 3.0, 3.8])
      town.ring(PAL.iron, [x - OX, -3.1 - OY, 0.18 - BZ], 0.09, 0.035, {
        seg: 10,
        tseg: 4,
        rot: [Math.PI / 2, 0, 0],
      });
  }
  {
    // lobster pots, barrels and a lamp on the tower deck (origin: deck level, middle)
    const town = piece('deck_props', 28);
    const [OX, OY] = [0.9, -0.6];
    for (let k = 0; k < 3; k++)
      town.box(PAL.timber_grey, [0.4 + k * 0.22 - OX, 0.0 - OY, 0.08], [0.2, 0.16, 0.16], { jit: 0.08 });
    for (let k = 0; k < 2; k++)
      town.cyl(PAL.timber, [1.75 - OX, -1.35 + k * 0.22 - OY, 0.11], 0.09, 0.09, 0.22, { seg: 8 });
    town.lamppost(0.3 - OX, -1.45 - OY, 0, 0.7);
  }

  return pieces;
}
