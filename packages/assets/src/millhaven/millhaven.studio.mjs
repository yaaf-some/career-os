// Millhaven: the larger working shore, as a kit of pieces (approved Field Notes plate "Millhaven
// yard", apps/wheelhouse/p/millhaven-yard.webp): deck tiles on pilings, the arched boatyard shed
// with a hull on the slip, a wooden derrick crane with its net basket, the red mill wheel and its
// bearing frames, brick stacks, timber houses, a public berth pontoon and quay props.
//
// Every piece is its own node in one GLB, built around its own origin; the game places them from
// apps/web/src/app/world/stage/models/millhaven-layout.json and merges them into one mesh per
// material at load (the wheel stays separate so it can turn).
//
// Build: pnpm assets build millhaven   (Sculta geometry, contact check per piece, Hullyeah, paint and AO)
// Plan: each piece faces the bay along -Y (game +z). Deck tiles have their origin at the water line;
// buildings and props at their floor. 1 unit is about 3.5 m. Look rules: docs/design/model-style.md.

import { PAL, Piece } from '../../studio/kit.mjs';

const FRONT = Math.PI; // house() with facing=FRONT has its door toward the bay (-Y)
const DECK = 0.42; // plank centre; the walking surface is at 0.45
const PI = Math.PI;
const WR = 1.35; // mill wheel radius
const AXLE = 1.3; // axle height; the layout places the wheel here
const RED = 0x9b4029; // old paint gone to rust
const GRIME = 0x5a2c22; // the wheel's own red, brighter than PAL.red_wheel so it survives dusk on a phone
const BOARD = 0xa47a55;
const PLANKS = [0x9c7a58, 0x886647, 0xa78560]; // interior boards, three ages of timber // shed boards, light enough to read on a phone in the dark
const FOAM = 0xbdd2cc;
const NEW_PLANK = 0xc69c6d; // fresh-cut planking, the palest thing on the slip
const RIB = 0x3e2a22; // tarred frames, dark against the lit wall behind them
const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);

export default function build() {
  const pieces = [];
  const piece = (name, seed) => {
    const p = new Piece(name, seed);
    pieces.push(p);
    return p;
  };

  // --- Deck tiles ---------------------------------------------------------------------------
  const tile = (name, seed, { edge = false, planks = true } = {}) => {
    const p = piece(name, seed);
    if (planks) p.deck(-1.0, 1.0, -0.6, 0.6, DECK, { plank: 0.2 });
    // under buildings: one rough slab, nobody sees the boards
    else p.box(PAL.timber_grey, [0, 0, DECK], [2.0, 1.2, 0.07], { jit: 0.05 });
    // Four corner posts carry each tile. Keep the centre bay open under the deck.
    for (const x of [-0.9, 0.9])
      for (const y of [-0.5, 0.5]) p.piling(x, y, DECK - 0.03, { thick: y < 0 ? 0.11 : 0.1 });
    for (const y of [-0.6, 0.6])
      p.box(PAL.timber_dark, [0, y, DECK - 0.08], [2.04, 0.08, 0.1], { jit: 0.04 });
    if (edge) {
      // Two uneven clumps drape over the deck edge, clear of the tyre.
      for (const [cx, long] of [
        [-0.74, 0.3],
        [0.42, 0.19],
      ]) {
        p.box(PAL.moss_light, [cx, -0.646, DECK + 0.035], [0.34, 0.035, 0.045], { jit: 0.1 });
        for (const [dx, w, h] of [
          [-0.1, 0.14, long * 0.45],
          [0.01, 0.12, long],
          [0.11, 0.09, long * 0.3],
        ]) {
          p.box(PAL.moss, [cx + dx, -0.652, DECK + 0.045 - h / 2], [w, 0.03, h], {
            taper: 0.55,
            rot: [Math.PI, 0, 0],
            jit: 0.1,
          });
        }
      }
      // the quay edge: trim board, bollards, a tyre fender and one braced bay
      p.box(PAL.trim, [0, -0.62, DECK + 0.01], [2.04, 0.04, 0.08], { jit: 0.05 });
      for (const x of [-0.55, 0.6]) {
        p.cyl(PAL.iron, [x, -0.45, DECK + 0.1], 0.06, 0.07, 0.16, { seg: 6, jit: 0.02 });
        p.cyl(PAL.iron, [x, -0.45, DECK + 0.2], 0.08, 0.08, 0.04, { seg: 6, jit: 0.02 });
      }
      p.ring(PAL.tar, [0.05, -0.66, DECK - 0.17], 0.1, 0.035, { seg: 10, tseg: 4, rot: [PI / 2, 0, 0] });
      const L = Math.hypot(0.9, DECK + 0.1);
      const ang = Math.atan2(DECK + 0.1, 0.9);
      for (const s of [1, -1])
        p.box(PAL.timber_dark, [-0.45, -0.52, (DECK - 0.1) / 2], [L, 0.04, 0.045], {
          rot: [0, s * ang, 0],
          jit: 0.05,
        });
    }
  };
  tile('pier', 21);
  tile('pier_edge', 22, { edge: true });
  tile('footing', 23, { planks: false });
  // Under the middle of a building only the back piles can be seen.
  {
    const p = piece('sill', 24);
    p.box(PAL.timber_grey, [0, 0, DECK], [2.0, 1.2, 0.07], { jit: 0.05 });
    for (const x of [-0.9, 0.9]) p.piling(x, 0.5, DECK - 0.03, { thick: 0.1 });
    p.box(PAL.timber_dark, [0, 0.6, DECK - 0.08], [2.04, 0.08, 0.1], { jit: 0.04 });
  }

  // --- Public berth pontoon, with its gangway up to the quay behind ---------------------------
  {
    const p = piece('pontoon', 31);
    const PZ = 0.12;
    p.deck(-0.9, 0.9, -0.25, 0.25, PZ, { plank: 0.18 });
    for (const x of [-0.6, 0.0, 0.6]) p.box(PAL.tar, [x, 0, PZ - 0.12], [0.36, 0.44, 0.14], { jit: 0.04 }); // floats
    for (const x of [-0.75, 0.75]) {
      p.ring(PAL.tar, [x, -0.29, PZ - 0.05], 0.08, 0.03, { seg: 10, tseg: 4, rot: [PI / 2, 0, 0] });
      p.cyl(PAL.iron, [x * 0.8, -0.16, PZ + 0.07], 0.05, 0.06, 0.12, { seg: 6, jit: 0.02 });
    }
    // gangway: from the pontoon's back edge up to the quay edge (deck top 0.45, 0.7 behind)
    const g0 = [0.45, 0.25, PZ + 0.03];
    const g1 = [0.45, 0.72, 0.45];
    const L = dist(g0, g1);
    const ang = Math.atan2(g1[2] - g0[2], g1[1] - g0[1]);
    const m = mid(g0, g1);
    p.box(PAL.timber_grey, m, [0.32, L, 0.04], { rot: [ang, 0, 0], jit: 0.06 });
    for (let k = 0; k < 5; k++) {
      const t = (k + 0.5) / 5;
      p.box(
        PAL.trim,
        [0.45, g0[1] + t * (g1[1] - g0[1]), g0[2] + t * (g1[2] - g0[2]) + 0.025],
        [0.3, 0.03, 0.02],
        { rot: [ang, 0, 0], jit: 0.05 },
      );
    }
    for (const sx of [-1, 1]) {
      p.box(PAL.timber, [0.45 + sx * 0.16, m[1], m[2] + 0.2], [0.03, L, 0.03], {
        rot: [ang, 0, 0],
        jit: 0.05,
      });
      for (const t of [0.1, 0.9])
        p.box(
          PAL.timber,
          [0.45 + sx * 0.16, g0[1] + t * (g1[1] - g0[1]), g0[2] + t * (g1[2] - g0[2]) + 0.1],
          [0.03, 0.03, 0.2],
          { jit: 0.05 },
        );
    }
    // the striped public berth flag
    p.box(PAL.timber_dark, [-0.8, 0.1, PZ + 0.5], [0.05, 0.05, 0.95], { lean: 0.02, jit: 0.04 });
    for (let k = 0; k < 4; k++)
      p.box(
        k % 2 === 0 ? PAL.red_cloth : PAL.cream_cloth,
        [-0.62, 0.1, PZ + 0.86 - k * 0.07],
        [0.32, 0.015, 0.07],
        { rot: [0, 0.04 * k, 0], jit: 0.04 },
      );
    p.lantern([-0.8, 0.1, PZ + 1.02], 0.06);
    p.box(PAL.rope, [0.1, -0.05, PZ + 0.05], [0.22, 0.22, 0.04], { rot: [0, 0, 0.6], jit: 0.08 });
  }

  // A small louvred lantern house astride a roof ridge, with a lit window to the bay
  const cupola = (p, x, y, z, w) => {
    p.box(BOARD, [x, y, z + 0.14], [w, w, 0.3], { jit: 0.05 });
    p.prism(PAL.copper_light, [x, y, z + 0.29], w + 0.14, 0.22, w + 0.1, { jit: 0.08 });
    p.window(x, y - w / 2, z + 0.15, w * 0.45, 0.14, PI);
  };

  // The inside of an open shed: boards on the back and side walls, a tie beam on two posts, a work
  // bench, stacked timber and hanging lamps. The boards are cut short so the lamp light baked into
  // their corners can fall off towards the dark ends.
  const interior = (p, { W, D, WALL, R = 0, lamps }) => {
    const back = D / 2 - 0.055;
    const n = Math.round((W - 0.16) / 0.22);
    const step = (W - 0.16) / n;
    for (let i = 0; i < n; i++) {
      const x = -(W - 0.16) / 2 + (i + 0.5) * step;
      const top = R ? WALL + Math.sqrt(Math.max(0, (R - 0.08) ** 2 - x ** 2)) - 0.03 : WALL - 0.02;
      const cuts = [0.04, WALL * (0.45 + 0.2 * (i % 3) * 0.5), top];
      for (let k = 0; k < cuts.length - 1; k++)
        p.box(
          PLANKS[(i * 2 + k) % 3],
          [x, back, (cuts[k] + cuts[k + 1]) / 2],
          [step - 0.018, 0.025, cuts[k + 1] - cuts[k]],
          {
            jit: 0.14,
          },
        );
    }
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const y = -D / 2 + 0.1 + (i + 0.5) * ((D - 0.16) / 4);
        const cut = WALL * (i % 2 ? 0.62 : 0.4);
        for (const [a, b] of [
          [0.04, cut],
          [cut, WALL - 0.02],
        ])
          p.box(
            PLANKS[(i + (sx > 0 ? 1 : 0) + (a > 0.1 ? 1 : 0)) % 3],
            [sx * (W / 2 - 0.055), y, (a + b) / 2],
            [0.025, (D - 0.16) / 4 - 0.018, b - a],
            {
              jit: 0.14,
            },
          );
      }
      p.box(PAL.timber_dark, [sx * (W / 2 - 0.12), 0.28, WALL / 2 + 0.02], [0.11, 0.09, WALL], { jit: 0.05 });
    }
    p.box(PAL.timber_dark, [0, 0.28, WALL], [W - 0.06, 0.09, 0.08], { jit: 0.05 });
    if (R) p.box(PAL.timber_dark, [0, 0.28, WALL + R / 2 - 0.02], [0.07, 0.07, R - 0.04], { jit: 0.05 });
    // lamps on iron arms off the back wall, so their light pools on the boards behind the work
    for (const x of lamps) {
      p.box(PAL.iron, [x, D / 2 - 0.15, WALL * 0.82], [0.03, 0.2, 0.03], { jit: 0.02 });
      p.lantern([x, D / 2 - 0.22, WALL * 0.82 - 0.12], 0.15, true, 0.08);
      // at this size the cap sits clear of the glass, so a short neck joins them
      p.box(PAL.iron, [x, D / 2 - 0.22, WALL * 0.82 - 0.12 + 0.088], [0.03, 0.03, 0.035], { jit: 0 });
    }
    // bench along the back, sawn timber stacked beside it
    const left = -(W / 2 - 0.4);
    p.box(PAL.timber_dark, [left, D / 2 - 0.2, 0.3], [0.55, 0.28, 0.05], { jit: 0.06 });
    for (const dx of [-0.23, 0.23])
      p.box(PAL.timber_dark, [left + dx, D / 2 - 0.2, 0.16], [0.05, 0.24, 0.25], { jit: 0.05 });
    for (const [dx, z, len] of [
      [0, 0.085, 0.6],
      [-0.04, 0.165, 0.5],
      [0.05, 0.245, 0.36],
    ])
      p.box(PAL.trim, [-left + dx, D / 2 - 0.2, z], [len, 0.14, 0.082], { jit: 0.14 });
  };

  // --- Net loft: the second, smaller arched shed, with the catch hung across its open front ------
  {
    const p = piece('netshed', 45);
    const [W, D, WALL, R] = [1.8, 1.5, 0.72, 0.9];
    p.box(PAL.timber_grey, [0, 0, 0.02], [W + 0.08, D + 0.08, 0.05], { jit: 0.04 });
    for (const sx of [-1, 1]) {
      p.box(BOARD, [(sx * W) / 2, 0, WALL / 2], [0.08, D, WALL], { lean: 0.01, jit: 0.07 });
      p.box(PAL.trim, [(sx * W) / 2, -D / 2, WALL / 2 + 0.02], [0.11, 0.11, WALL + 0.04], { jit: 0.04 });
      p.window(sx * (W / 2 + 0.05), -0.2, WALL * 0.55, 0.18, 0.17, (sx * PI) / 2);
    }
    p.box(BOARD, [0, D / 2, WALL / 2], [W, 0.08, WALL], { jit: 0.05 });
    p.halfDisc(BOARD, [0, D / 2, WALL], R - 0.02, 0.08, { seg: 8 });
    p.archRoof('copper_light', [0, 0, WALL], R, D, { seg: 7, sag: 0.05 });
    p.halfDisc(BOARD, [0, -D / 2 + 0.07, WALL], R - 0.04, 0.04, { seg: 8 });
    for (const [x, z, w] of [
      [-0.42, WALL + 0.26, 0.2],
      [0.0, WALL + 0.42, 0.24],
      [0.42, WALL + 0.26, 0.2],
    ])
      p.window(x, -D / 2 + 0.05, z, w, 0.2, PI);
    p.box(PAL.timber_dark, [0, -D / 2, WALL], [W + 0.06, 0.08, 0.1], { jit: 0.04 });
    // fish on a drying line, no two the same
    for (const [x, len] of [
      [-0.68, 0.24],
      [-0.47, 0.17],
      [-0.22, 0.27],
      [0.05, 0.19],
      [0.24, 0.23],
      [0.55, 0.15],
      [0.72, 0.22],
    ])
      p.box(PAL.cream_cloth, [x, -D / 2 - 0.05, WALL - 0.05 - len / 2], [0.08, 0.03, len], {
        taper: 0.35,
        rot: [PI, p.uniform(-0.12, 0.12), 0],
        jit: 0.12,
      });
    interior(p, { W, D, WALL, lamps: [0.15] });
    for (const sx of [-1, 1]) p.lantern([sx * (W / 2 - 0.1), -D / 2 - 0.1, 0.55], 0.11);
    cupola(p, -0.25, 0.05, WALL + R - 0.02, 0.4);
  }

  // --- Floating dock: a low plank raft on barrels, with a ramp up to the quay --------------------
  {
    const p = piece('float', 32);
    p.deck(-1.3, 1.3, -0.24, 0.24, 0.14, { plank: 0.17 });
    for (const x of [-1.05, -0.38, 0.34, 1.02]) {
      p.cyl(PAL.rust_dark, [x, 0, 0.02], 0.12, 0.12, 0.5, { seg: 8, rot: [PI / 2, 0, 0], jit: 0.08 });
      p.cyl(PAL.iron, [x, -0.16, 0.02], 0.128, 0.128, 0.03, { seg: 8, rot: [PI / 2, 0, 0], jit: 0.02 });
    }
    for (const [x, h] of [
      [-1.26, 0.22],
      [-0.55, 0.16],
      [0.62, 0.24],
      [1.26, 0.18],
    ])
      p.box(PAL.timber, [x, -0.2, 0.14 + h / 2], [0.07, 0.07, h], { lean: 0.06, jit: 0.06 });
    p.box(PAL.rope, [-0.8, 0.02, 0.19], [0.2, 0.2, 0.05], { rot: [0, 0, 0.5], jit: 0.08 });
  }

  // --- Boatyard shed: arched copper roof, glazed fan, a hull on the slip ----------------------
  {
    const p = piece('boatshed', 41);
    const [W, D, WALL, R] = [2.2, 2.0, 0.85, 1.1];
    p.box(PAL.timber_grey, [0, 0, 0.02], [W + 0.1, D + 0.1, 0.05], { jit: 0.04 });
    for (const sx of [-1, 1]) {
      p.box(BOARD, [(sx * W) / 2, 0, WALL / 2], [0.09, D, WALL], { lean: 0.01, jit: 0.05 });
      for (const y of [-D / 2, D / 2])
        p.box(PAL.trim, [(sx * W) / 2, y, WALL / 2 + 0.03], [0.13, 0.13, WALL + 0.06], { jit: 0.04 });
      // side windows high up, lit from the work inside
      for (const y of [-0.5, 0.4]) p.window(sx * (W / 2 + 0.05), y, WALL * 0.62, 0.2, 0.18, (sx * PI) / 2);
    }
    p.box(BOARD, [0, D / 2, WALL / 2], [W, 0.09, WALL], { jit: 0.05 });
    p.halfDisc(BOARD, [0, D / 2, WALL], R - 0.02, 0.09, { seg: 8 });
    p.archRoof('copper', [0, 0, WALL], R, D, { seg: 7 });
    cupola(p, 0, 0.1, WALL + R + 0.02, 0.5);
    // the open front: an arched timber frame, nothing across it, so the ribs show against the lit wall
    for (const sx of [-1, 1]) {
      p.box(PAL.trim, [sx * (W / 2 - 0.06), -D / 2, WALL / 2 + 0.02], [0.1, 0.1, WALL], { jit: 0.04 });
      p.lantern([sx * (W / 2 - 0.16), -D / 2 - 0.08, WALL * 0.85], 0.12);
    }
    interior(p, { W, D, WALL, R, lamps: [-0.45, 0.5] });
    // a half-built hull on the slip, well back under the roof and turned so the bow comes round to the
    // bay: keel and curved stem, raised frames, planking begun from the stern, shores and a ladder
    const yaw = 0.56;
    const [dx, dy] = [Math.cos(yaw), -Math.sin(yaw)];
    // (u along the keel toward the bow, v out to the near side, z up)
    const at = (u, v, z) => [dx * u * 1.22 + dy * v * 1.22, dy * u * 1.22 - dx * v * 1.22 + 0.02, z];
    const beam = (from, to, w, h, color = RIB, jit = 0.05) => {
      const [a, b] = [at(...from), at(...to)];
      const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
      p.box(color, mid(a, b), [dist(a, b) + 0.03, w, h], {
        rot: [0, -Math.atan2(b[2] - a[2], run), Math.atan2(b[1] - a[1], b[0] - a[0])],
        jit,
      });
    };
    const along = (pts, w, h, color) => {
      for (let i = 0; i < pts.length - 1; i++) beam(pts[i], pts[i + 1], w, h, color);
    };
    // station: u, half beam, top of the frame, whether the near-side frame still stands bare
    const stations = [
      [-0.66, 0.2, 0.62, false],
      [-0.36, 0.3, 0.64, false],
      [-0.06, 0.33, 0.66, false],
      [0.24, 0.3, 0.7, true],
      [0.5, 0.18, 0.76, true],
    ];
    // the far frames stand up behind the planking; on the near side only the unplanked bow ones show
    for (const [u, b, top, bare] of stations) {
      beam([u, -b, 0.43], [u, -b * 1.04, top], 0.055, 0.06);
      if (bare) beam([u, b, 0.43], [u, b * 1.04, top], 0.055, 0.06);
    }
    // keel, curved stem and sternpost
    along(
      [
        [-0.72, 0, 0.235],
        [0.55, 0, 0.235],
        [0.74, 0, 0.4],
        [0.8, 0, 0.72],
        [0.76, 0, 0.98],
      ],
      0.08,
      0.09,
    );
    beam([-0.72, 0, 0.24], [-0.74, 0, 0.7], 0.08, 0.08);
    for (const z of [0.35, 0.5]) beam([-0.71, -0.2, z], [-0.71, 0.2, z], 0.035, 0.09, PLANKS[0], 0.14); // transom
    beam([-0.72, 0.2, 0.3], [-0.72, 0.21, 0.62], 0.05, 0.05); // quarter post
    // new timber, paler than the tarred frames: two strakes run the whole way to the stem, the third
    // has only reached amidships
    const [aft, , waist, , bow] = stations;
    for (const [out, z, end, color] of [
      [0.8, 0.3, 0.67, BOARD],
      [1, 0.405, 0.74, NEW_PLANK],
    ])
      along([...[aft, waist, bow].map(([u, b]) => [u, b * out, z]), [end, 0, z + 0.04]], 0.04, 0.105, color);
    beam([aft[0], aft[1] * 1.04, 0.505], [waist[0], waist[1] * 1.04, 0.505], 0.04, 0.1, BOARD);
    // the far sheer ties the frame heads to the stem, so the whole hull has one curved outline
    along(
      [...[aft, waist, bow].map(([u, b, top]) => [u, -b * 1.04, top]), [0.77, 0, 0.93]],
      0.05,
      0.06,
      PAL.trim,
    );
    for (const u of [-0.45, 0.35]) beam([u, -0.11, 0.13], [u, 0.11, 0.13], 0.15, 0.17, PAL.timber_dark); // blocks
    for (const u of [-0.36, 0.24]) beam([u, 0.48, 0.06], [u, 0.31, 0.42], 0.045, 0.045, PAL.timber); // shores
  }

  // --- Derrick crane with a net basket ----------------------------------------------------------
  {
    const p = piece('crane', 51);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1])
        p.box(PAL.timber, [sx * 0.3, sy * 0.3, 0.28], [0.1, 0.1, 0.56], { lean: 0.02, jit: 0.05 });
      const L = Math.hypot(0.6, 0.5);
      for (const s of [1, -1]) {
        p.box(PAL.timber_dark, [sx * 0.3, 0, 0.28], [0.04, L, 0.04], {
          rot: [s * Math.atan2(0.5, 0.6), 0, 0],
          jit: 0.05,
        });
        p.box(PAL.timber_dark, [0, sx * 0.3, 0.28], [L, 0.04, 0.04], {
          rot: [0, s * Math.atan2(0.5, 0.6), 0],
          jit: 0.05,
        });
      }
    }
    p.box(PAL.timber_grey, [0, 0, 0.58], [0.78, 0.78, 0.06], { jit: 0.05 });
    p.box(PAL.trim, [0, 0, 0.62], [0.8, 0.8, 0.02], { jit: 0.04 });
    p.box(PAL.timber, [0, 0.05, 1.28], [0.15, 0.15, 1.36], { lean: 0.01, jit: 0.04 }); // mast
    p.box(PAL.iron, [0, 0.05, 1.98], [0.2, 0.2, 0.06], { jit: 0.02 });
    // winch house at the back, counterweight under it
    p.box(PAL.timber_dark, [0, 0.26, 0.82], [0.4, 0.26, 0.36], { jit: 0.05 });
    p.box(PAL.copper, [0, 0.28, 1.03], [0.46, 0.34, 0.05], { rot: [0.15, 0, 0], jit: 0.05 });
    p.cyl(PAL.iron, [0.0, 0.1, 0.74], 0.07, 0.07, 0.36, { seg: 8, rot: [0, PI / 2, 0], jit: 0.02 });
    p.cyl(PAL.rope, [0.0, 0.1, 0.74], 0.08, 0.08, 0.2, { seg: 8, rot: [0, PI / 2, 0], jit: 0.05 });
    p.box(PAL.stone_dark, [0, 0.42, 0.72], [0.34, 0.12, 0.16], { jit: 0.04 });
    // the jib: heel on the mast, tip out over the water
    const heel = [0.0, -0.05, 0.9];
    const tip = [0.0, -1.5, 2.45];
    const L = dist(heel, tip);
    const a = Math.atan2(tip[2] - heel[2], -(tip[1] - heel[1]));
    const m = mid(heel, tip);
    for (const sx of [-1, 1])
      p.box(PAL.timber, [sx * 0.06, m[1], m[2]], [0.06, L, 0.09], { rot: [-a, 0, 0], jit: 0.04 });
    for (let k = 0; k < 5; k++) {
      const t = (k + 0.5) / 5;
      p.box(
        PAL.timber_dark,
        [0, heel[1] + t * (tip[1] - heel[1]), heel[2] + t * (tip[2] - heel[2])],
        [0.15, 0.03, 0.03],
        { jit: 0.04 },
      );
    }
    p.box(PAL.iron, [0, tip[1], tip[2]], [0.16, 0.1, 0.08], { jit: 0.02 });
    // the stay from the mast head to the jib tip, and the hoist rope down to the basket
    const top = [0.0, 0.05, 2.0];
    const L2 = dist(top, tip);
    const a2 = Math.atan2(tip[2] - top[2], -(tip[1] - top[1]));
    p.box(PAL.iron, mid(top, tip), [0.02, L2, 0.02], { rot: [-a2, 0, 0], jit: 0 });
    p.box(PAL.rope, [0, tip[1], 2.12], [0.02, 0.02, 0.66], { jit: 0 });
    p.ring(PAL.iron, [0, tip[1], 1.78], 0.03, 0.01, { seg: 6, tseg: 3, rot: [PI / 2, 0, 0] });
    // net basket: a slung bag of rope with the catch showing at the mouth
    for (const [rr, z] of [
      [0.2, 1.7],
      [0.22, 1.6],
      [0.21, 1.5],
      [0.18, 1.42],
    ])
      p.ring(PAL.rope, [0, tip[1], z], rr, 0.02, { seg: 10, tseg: 3 });
    // three lines from the hook ring down to the rim of the basket
    for (let k = 0; k < 3; k++) {
      const a4 = (k * 2 * PI) / 3;
      const dx = Math.cos(a4) * 0.17;
      const dy = Math.sin(a4) * 0.17;
      p.box(PAL.rope, [dx / 2, tip[1] + dy / 2, 1.745], [Math.hypot(0.17, 0.08), 0.015, 0.015], {
        rot: [0, Math.atan2(0.08, 0.17), a4],
        jit: 0,
      });
    }
    for (let k = 0; k < 6; k++) {
      const a3 = (k * PI) / 3;
      p.box(PAL.rope, [Math.cos(a3) * 0.2, tip[1] + Math.sin(a3) * 0.2, 1.57], [0.02, 0.02, 0.3], {
        jit: 0.05,
      });
    }
    p.cyl(PAL.moss_light, [0, tip[1], 1.56], 0.2, 0.12, 0.22, { seg: 8, jit: 0.08 });
    p.cyl(PAL.stone, [0, tip[1], 1.68], 0.17, 0.17, 0.03, { seg: 8, jit: 0.12 });
    p.anchor('crane_hook', [0, tip[1], 1.78]);
  }

  // --- The red mill wheel (turns about its axle: Y, game z) -----------------------------------
  // As tall as the sheds and brighter than any roof, so it reads red from the berth.
  {
    const p = piece('wheel', 61);
    for (const y of [-0.22, 0.22]) {
      p.ring(RED, [0, y, 0], WR, 0.085, { seg: 20, tseg: 4, rot: [PI / 2, 0, 0] });
      p.ring(RED, [0, y, 0], WR * 0.56, 0.05, { seg: 14, tseg: 3, rot: [PI / 2, 0, 0] });
      for (let k = 0; k < 4; k++)
        p.box(RED, [0, y, 0], [WR * 2, 0.07, 0.11], { rot: [0, (k * PI) / 4 + 0.2, 0], jit: 0.05 });
    }
    for (let k = 0; k < 18; k++) {
      const a = (k * 2 * PI) / 18;
      // a few boards have gone dark with weed and rust, at uneven spacing
      const color = [2, 3, 8, 11, 16].includes(k) ? GRIME : RED;
      p.box(color, [Math.cos(a) * (WR + 0.03), 0, Math.sin(a) * (WR + 0.03)], [0.07, 0.56, 0.22], {
        rot: [0, -a, 0],
        jit: 0.14,
      });
    }
    p.cyl(PAL.iron, [0, 0, 0], 0.18, 0.18, 0.7, { seg: 8, rot: [PI / 2, 0, 0], jit: 0.02 });
    p.cyl(PAL.brass, [0, -0.36, 0], 0.1, 0.1, 0.07, { seg: 8, rot: [PI / 2, 0, 0], jit: 0.02 });
    p.anchor('wheel_axle', [0, 0, 0]);
  }

  // --- Bearing frames, guard piles and the water running off the wheel ---------------------------
  {
    const p = piece('wheelhouse', 62);
    for (const y of [-0.46, 0.46]) {
      for (const sx of [-1, 1]) {
        const L = Math.hypot(0.45, AXLE + 0.4);
        p.box(PAL.timber, [sx * 0.25, y, (AXLE - 0.4) / 2], [0.13, 0.13, L], {
          rot: [0, -sx * Math.atan2(0.45, AXLE + 0.4), 0],
          jit: 0.05,
        });
        p.box(PAL.moss, [sx * 0.47, y, 0.06], [0.18, 0.18, 0.18], { jit: 0.05 });
      }
      p.box(PAL.timber_dark, [0, y, AXLE - 0.13], [0.6, 0.15, 0.11], { jit: 0.04 });
      p.box(PAL.timber_dark, [0, y, 0.5], [0.8, 0.1, 0.09], { jit: 0.04 });
      p.box(PAL.iron, [0, y, AXLE], [0.24, 0.17, 0.16], { jit: 0.02 });
    }
    p.box(PAL.iron, [0.27, -0.62, AXLE - 0.13], [0.05, 0.36, 0.05], { jit: 0.02 });
    p.lantern([0.27, -0.78, AXLE - 0.22], 0.13, true);
    // the flume: a plank trough on trestles that feeds the top of the wheel from behind
    const top = AXLE + WR + 0.2;
    p.box(PAL.timber, [-0.25, 0.85, top], [0.42, 1.3, 0.06], { jit: 0.06 });
    for (const sx of [-1, 1])
      p.box(PAL.timber_grey, [-0.25 + sx * 0.21, 0.85, top + 0.08], [0.05, 1.3, 0.14], { jit: 0.06 });
    for (const sx of [-1, 1])
      p.box(PAL.timber_dark, [-0.25 + sx * 0.18, 1.35, (top - 0.45) / 2], [0.09, 0.09, top + 0.45], {
        jit: 0.05,
      });
    // the sheet off the flume lip and the streams off the paddles, falling to a sluice apron
    p.box(PAL.timber_dark, [0, -0.05, -0.03], [3.0, 0.95, 0.07], { jit: 0.05 });
    p.box(FOAM, [-0.25, 0.22, top - 0.14], [0.3, 0.04, 0.3], { rot: [0.25, 0, 0], jit: 0.12, taper: 1.3 });
    for (const [x, len, w] of [
      [-1.34, 1.25, 0.1],
      [-1.17, 0.86, 0.05],
      [-0.98, 0.55, 0.08],
      [1.22, 0.9, 0.05],
      [1.38, 1.35, 0.035],
    ]) {
      p.box(FOAM, [x, -0.3, len / 2], [w * 1.6, 0.03, len], { taper: 0.45, jit: 0.15 });
      p.box(FOAM, [x + w, -0.32, 0.03], [w * 2.6, 0.2, 0.05], { rot: [0, 0, len], jit: 0.15 });
    }
    // white water churned up under the wheel
    for (const [x, y, sx, sy, r] of [
      [-0.55, -0.42, 0.5, 0.22, 0.3],
      [0.15, -0.5, 0.36, 0.18, -0.4],
      [0.72, -0.36, 0.24, 0.3, 0.9],
    ])
      p.box(FOAM, [x, y, 0.02], [sx, sy, 0.05], { rot: [0, 0, r], jit: 0.18 });
    // guard piles keep hulls off the paddles; they stand flush with the quay front
    for (const x of [-1.5, -0.75, 0.05, 0.8, 1.5])
      p.piling(x, -0.72, 0.34 + (x % 0.5) * 0.12, { thick: 0.12 });
    p.box(PAL.timber_dark, [0, -0.72, 0.16], [3.1, 0.08, 0.09], { jit: 0.04 });
    for (const x of [-1.5, 1.5]) p.lamppost(x > 0 ? x - 0.16 : x, -0.72, 0.17, 0.62); // warm light on the paddles
  }

  // --- Brick smokestack ------------------------------------------------------------------------
  {
    const p = piece('stack', 71);
    const SH = 1.7;
    p.box(PAL.stone_dark, [0, 0, 0.12], [0.46, 0.46, 0.24], { jit: 0.04 });
    p.box(PAL.brick, [0, 0, 0.24 + SH / 2], [0.32, 0.32, SH], { taper: 0.82, lean: 0.015, jit: 0.05 });
    for (const z of [0.7, 1.25, 1.75]) {
      const w = 0.32 * (1 - (0.18 * (z - 0.24)) / SH) + 0.04;
      p.box(PAL.stone_dark, [0, 0, z], [w, w, 0.05], { jit: 0.04 });
    }
    p.box(PAL.stone, [0, 0, 0.24 + SH + 0.03], [0.34, 0.34, 0.07], { jit: 0.04 });
    p.box(PAL.iron, [0, 0, 0.24 + SH + 0.08], [0.2, 0.2, 0.04], { jit: 0.02 });
    p.anchor('stack_smoke', [0, 0, 0.24 + SH + 0.12]);
  }

  // --- Houses ----------------------------------------------------------------------------------
  {
    const p = piece('house_tall', 81);
    p.anchor(
      'chimney_smoke',
      p.house(0, 0, 0, 0.75, 0.8, 1.15, {
        wall: 'timber',
        roof: 'rust',
        facing: FRONT,
        floors: 2,
        windows: 2,
        pitch: 0.8,
      }),
    );
  }
  {
    const p = piece('house_tall_b', 84);
    p.anchor(
      'chimney_smoke',
      p.house(0, 0, 0, 0.85, 0.8, 1.05, {
        wall: 'timber_grey',
        roof: 'copper',
        facing: FRONT,
        floors: 2,
        windows: 2,
        pitch: 0.7,
      }),
    );
  }
  {
    const p = piece('house_small', 82);
    p.anchor(
      'chimney_smoke',
      p.house(0, 0, 0, 0.9, 0.75, 0.6, {
        wall: 'timber_grey',
        roof: 'copper',
        facing: FRONT,
        floors: 1,
        windows: 3,
      }),
    );
    p.box(PAL.timber, [0.62, 0.05, 0.25], [0.3, 0.5, 0.5], { jit: 0.05 }); // lean-to store
    p.box(PAL.copper_dark, [0.64, 0.05, 0.53], [0.36, 0.58, 0.04], { rot: [0, 0.35, 0], jit: 0.05 });
  }
  {
    const p = piece('workshop', 83);
    p.anchor(
      'chimney_smoke',
      p.house(0, 0, 0, 1.1, 0.85, 0.78, {
        wall: 'timber',
        roof: 'copper',
        facing: FRONT,
        floors: 1,
        windows: 2,
        chimney: true,
      }),
    );
    // striped awning over the front, on two posts
    for (let k = 0; k < 7; k++)
      p.box(
        k % 2 === 0 ? PAL.red_cloth : PAL.cream_cloth,
        [-0.45 + k * 0.15, -0.62, 0.7],
        [0.15, 0.4, 0.025],
        { rot: [-0.38, 0, 0], jit: 0.05 },
      );
    p.box(PAL.timber_dark, [0, -0.8, 0.62], [1.08, 0.04, 0.05], { jit: 0.04 });
    for (const x of [-0.5, 0.5])
      p.box(PAL.timber, [x, -0.8, 0.31], [0.05, 0.05, 0.62], { lean: 0.02, jit: 0.05 });
    p.box(PAL.timber_dark, [-0.25, -0.68, 0.22], [0.4, 0.2, 0.05], { jit: 0.05 }); // bench
    for (const dx of [-0.15, 0.15])
      p.box(PAL.timber_dark, [-0.25 + dx, -0.68, 0.1], [0.04, 0.16, 0.2], { jit: 0.05 });
    p.box(PAL.rope, [0.3, -0.62, 0.08], [0.18, 0.18, 0.16], { jit: 0.08 });
  }

  // --- Quay props ------------------------------------------------------------------------------
  piece('lamp', 91).lamppost(0, 0, 0, 0.75);
  {
    const p = piece('crates', 92);
    for (const [x, y, z, s] of [
      [0, 0, 0.09, 0.18],
      [0.2, 0.03, 0.09, 0.18],
      [0.1, 0.0, 0.27, 0.17],
      [-0.05, -0.22, 0.07, 0.14],
    ]) {
      p.box(PAL.timber, [x, y, z], [s, s, s], { rot: [0, 0, p.uniform(-0.2, 0.2)], jit: 0.08 });
      p.box(PAL.trim, [x, y - s / 2 - 0.005, z], [s * 0.9, 0.01, 0.025], { jit: 0.05 });
    }
    p.box(PAL.cream_cloth, [0.3, -0.18, 0.06], [0.14, 0.1, 0.12], { rot: [0, 0.1, 0.3], jit: 0.06 });
  }
  {
    const p = piece('barrels', 93);
    for (const [x, y] of [
      [0, 0],
      [0.2, 0.05],
      [0.1, -0.18],
    ]) {
      p.cyl(PAL.timber, [x, y, 0.12], 0.085, 0.085, 0.24, { seg: 8, jit: 0.07 });
      for (const z of [0.05, 0.19]) p.cyl(PAL.iron, [x, y, z], 0.09, 0.09, 0.02, { seg: 8, jit: 0.02 });
    }
    p.ring(PAL.rope, [-0.2, -0.05, 0.03], 0.09, 0.03, { seg: 10, tseg: 3 });
  }

  // A striped cloth awning on four posts over a stall, sloping toward the bay (Millhaven board).
  // Few broad stripes: narrow ones blur into one colour on a phone.
  {
    const p = piece('awning', 94);
    for (const [x, y, h] of [
      [-0.78, 0.36, 0.84],
      [0.78, 0.36, 0.84],
      [-0.78, -0.36, 0.66],
      [0.78, -0.36, 0.66],
    ])
      p.box(PAL.timber_dark, [x, y, h / 2], [0.05, 0.05, h], { jit: 0.04 });
    for (let k = 0; k < 5; k++) {
      p.box(k % 2 ? 0xecd9ac : 0xc23a2a, [-0.68 + k * 0.34, 0, 0.77], [0.34, 0.92, 0.035], {
        rot: [0.24, 0, 0],
        jit: 0.03,
      });
    }
    p.box(PAL.timber, [0, 0, 0.24], [1.56, 0.74, 0.06], { jit: 0.05 }); // the stall board
  }

  return pieces;
}
