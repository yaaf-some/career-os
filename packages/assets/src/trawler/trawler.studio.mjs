// WaterLine steam trawler, built on the studio path (Sculta geometry, per-face colour fields, ray-cast
// AO). Ported from the approved Blender build; the concept painting is
// apps/wheelhouse/source/trawler/v1/trawler-painting.png.
//
// Axes and units are the game's: +X bow, +Z up, waterline at z = 0, hull about 2 units long.
// Pieces and anchors (read by apps/web/src/app/world/stage/shaders/trawlerGlb.ts):
//   trawler   hull, deck, bulwark, cabins, chimney, mast, derrick, gear (paint) and windows (glow)
//   lantern   built around its own origin at the bow lamp's hang point (the game swings it)
//   smoke     top of the chimney          pennant   masthead          line_tip   derrick sheave

import { Piece } from '../../studio/kit.mjs';

const hx = (s) => Number.parseInt(s, 16);
const P = {
  slate: hx('3f5266'),
  slate_lo: hx('2c3a4a'),
  slate_wx: hx('5b6f80'),
  moss: hx('6f8f2c'),
  moss_dk: hx('43591f'),
  ochre: hx('c08a3e'),
  ochre_lt: hx('d9a656'),
  deck: hx('7d5b3b'),
  deck_lt: hx('94704a'),
  bulwark: hx('8f6438'),
  green: hx('4f7d5d'),
  green_dk: hx('3c6149'),
  verdigris: hx('4f9783'),
  verdigris_lt: hx('63ad93'),
  copper: hx('a4643a'),
  chimney: hx('a63b27'),
  chimney_dk: hx('8e2f1f'),
  iron: hx('3a3330'),
  soot: hx('161210'),
  brass: hx('c99b42'),
  timber: hx('7a5233'),
  timber_dk: hx('5a3b24'),
  rope: hx('c9a56b'),
  tyre: hx('2e2f33'),
  net: hx('5a6b4a'),
  float: hx('e08a2c'),
  pot: hx('8a5a2e'),
  pot_dk: hx('6e4524'),
  bucket: hx('9c8b74'),
  frame: hx('6b4527'),
  lamp: hx('ffb34d'),
};
const rgb = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const C = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, rgb(v)]));

// ---- hull lines ------------------------------------------------------------------------------
const STERN = -0.94;
const BOW = 1.06;
const BEAM = 0.45;
const halfBeam = (x) => {
  if (x < -0.52) {
    const u = (x + 0.52) / 0.44;
    return Math.max(0.02, BEAM * Math.sqrt(Math.max(0, 1 - u * u)) ** 0.9);
  }
  if (x > 0.32) {
    const u = (x - 0.32) / (BOW - 0.32);
    return Math.max(0.012, BEAM * Math.max(0, 1 - u * u) ** 0.55);
  }
  return BEAM;
};
const railZ = (x) => 0.28 + 0.25 * smooth(0.2, BOW, x) ** 1.4 + 0.045 * smooth(-0.5, STERN, x);
const keelZ = (x) => {
  let k = -0.13;
  if (x > 0.42) k += 0.52 * ((x - 0.42) / (BOW - 0.42)) ** 2.1;
  if (x < -0.5) k += 0.17 * ((-0.5 - x) / (-0.5 - STERN)) ** 1.5;
  return k;
};
const deckZ = (x) => 0.195 + 0.13 * smooth(0.3, 1.0, x) + 0.02 * smooth(-0.55, STERN, x);
const S = [0, 0.11, 0.23, 0.36, 0.49, 0.61, 0.73, 0.85, 1];
// the hull is built from these stations; the stem is closed by a post
const XS = [
  STERN,
  -0.93,
  -0.91,
  -0.88,
  -0.83,
  -0.76,
  -0.66,
  -0.52,
  -0.3,
  -0.05,
  0.2,
  0.4,
  0.56,
  0.7,
  0.8,
  0.88,
  0.95,
  1.0,
  1.035,
  BOW,
];

// [y, z] of the hull outline at station x, s in 0 (keel) .. 1 (rail), starboard side
const sectionYZ = (x, s) => {
  const w = halfBeam(x);
  const k = keelZ(x);
  const r = railZ(x);
  const a = (s * Math.PI) / 2;
  return [w * Math.sin(a) ** 0.55 * (1 + 0.07 * s ** 3), k + (r - k) * (1 - Math.cos(a)) ** 0.8];
};
const sectionPoint = (x, s, side) => {
  const [y, z] = sectionYZ(x, s);
  return [x, side * y, z];
};
// half width the deck and inner bulwark may use at x without poking through the hull
const innerW = (x) => {
  const dz = floorZ(x);
  const w = halfBeam(x) * 0.86;
  for (let i = 1; i <= 100; i++) {
    const [y, z] = sectionYZ(x, i / 100);
    if (z >= dz) return Math.max(0.01, Math.min(w, y - 0.03));
  }
  return w;
};
// the deck, but never below the rising keel at the bow
const floorZ = (x) => Math.max(deckZ(x), keelZ(x) + 0.06);

/** Hull, deck and bulwark as one lofted solid: a U shaped section with the deck as its floor. */
function hullSections() {
  return XS.map((x) => {
    const wall = (side) => {
      const r = railZ(x);
      const [yo] = sectionYZ(x, 1);
      const yi = innerW(x);
      return [
        [side * yo * 1.035, r + 0.045],
        [side * Math.min(halfBeam(x) * 0.86, yo * 0.97), r + 0.045],
        [side * yi, floorZ(x)],
      ];
    };
    const stbd = S.map((s) => sectionYZ(x, s)); // keel .. rail, y >= 0
    const poly = [
      ...stbd.map(([y, z]) => [y, z]),
      ...wall(1),
      ...wall(-1).reverse(),
      ...stbd
        .slice(1)
        .reverse()
        .map(([y, z]) => [-y, z]),
    ];
    return { x, poly };
  });
}

// ---- colour fields ----------------------------------------------------------------------------
const tone = (v, k) => v.map((c) => Math.min(1, c * k));
const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
// the game rebuilds flat normals from the face colours, so ship none and snap colour to a coarse ramp
export const finishOptions = { normals: false, levels: 48 };

export const fields = {
  /** Slate strakes with moss at the waterline, plank deck lanes, ochre bulwark cap. */
  hull: ({ c, n }) => {
    const rail = railZ(c[0]);
    const inside =
      n[1] * c[1] < -0.2 ||
      (Math.abs(n[1]) > 0.5 && Math.abs(c[1]) < halfBeam(c[0]) * 0.9 && c[2] > floorZ(c[0]) + 0.01);
    if (n[2] > 0.6) {
      if (c[2] > rail + 0.02) return mixc(C.ochre, C.ochre_lt, hash(c[0] * 31) * 0.5); // cap
      const lane = Math.floor((c[1] + 0.45) / 0.064);
      return tone(lane % 2 ? C.deck : C.deck_lt, 0.92 + hash(lane) * 0.16);
    }
    if (inside && c[2] > floorZ(c[0]) - 0.001) return C.bulwark;
    if (n[0] < -0.7) return mixc(C.slate_lo, C.slate, 0.4);
    const strake = Math.floor((c[2] + 0.2) * 9);
    let base = mixc(C.slate_lo, C.slate, smooth(-0.08, 0.22, c[2]));
    base = tone(base, 0.93 + hash(strake) * 0.14);
    if (c[2] > rail - 0.1) base = mixc(base, C.slate_wx, 0.35);
    if (c[2] < 0) return mixc(C.moss_dk, C.moss, smooth(-0.1, 0, c[2]));
    if (c[2] < 0.06)
      return mixc(base, C.moss, 0.25 + 0.6 * hash(c[0] * 17) * (0.5 + 0.5 * Math.sin(c[0] * 17)));
    return base;
  },
  cabin: ({ n, c }) =>
    Math.abs(n[2]) > 0.7 ? C.green_dk : mixc(C.green, C.green_dk, 0.25 * smooth(0.42, 0.2, c[2])),
  roof: ({ n, c }) => {
    if (n[2] < -0.7) return C.timber_dk;
    if (Math.abs(n[0]) > 0.7) return C.copper;
    const a = Math.atan2(c[2] - 0.62, -c[1]);
    return mixc(C.verdigris, C.verdigris_lt, Math.floor((a / Math.PI) * 8) % 2 ? 0.45 : 0);
  },
  chimney: ({ n, c }) =>
    Math.abs(n[2]) > 0.8
      ? C.iron
      : mixc(C.chimney, C.chimney_dk, 0.35 * (Math.floor((c[2] - 0.44) / 0.055) % 2)),
  potwood: ({ c }) => mixc(C.pot, C.pot_dk, hash(c[0] * 91 + c[1] * 57 + c[2] * 33) * 0.6),
};

// ---- the model --------------------------------------------------------------------------------
function build() {
  const t = new Piece('trawler', 1907);
  const col = (k) => P[k];

  // hull: strakes, deck lanes, bulwark in one watertight loft, plus the wales and the stem post
  t.loftX(0, hullSections(), { field: 'hull', jit: 0.04 });
  for (const side of [-1, 1]) {
    const pts = [-0.86, -0.7, -0.45, -0.1, 0.25, 0.5, 0.7, 0.84, 0.94].map((x) => {
      const p = sectionPoint(x, 0.8, side);
      return [p[0], p[1] + side * 0.012, p[2]];
    });
    t.tube(col('timber'), pts, 0.016, { jit: 0.08 });
  }
  const stem = [0.62, 0.8, 0.92, 1.0, BOW].map((x) => sectionPoint(x, 0, 1));
  stem.push([BOW + 0.012, 0, railZ(BOW) + 0.05]);
  t.tube(
    col('ochre'),
    stem.map((p, i) => (i < 5 ? [p[0], 0, p[2]] : p)),
    0.022,
  );

  // engine house: aft and lower, with a door and portholes
  const eh0 = -0.02;
  const eh1 = 0.22;
  t.box(col('green_dk'), [(eh0 + eh1) / 2, 0, 0.34], [eh1 - eh0, 0.42, 0.34]);
  t.box(col('green'), [eh0 - 0.004, 0.08, 0.31], [0.012, 0.12, 0.22], { jit: 0.1 });
  t.box(col('copper'), [eh0 - 0.01, 0.08, 0.42], [0.008, 0.14, 0.025]);
  t.box(col('verdigris'), [(eh0 + eh1) / 2, 0, 0.525], [eh1 - eh0 + 0.05, 0.48, 0.04], { rot: [0, 0.06, 0] });
  for (const side of [-1, 1]) {
    t.ring(col('copper'), [0.1, side * 0.214, 0.36], 0.048, 0.012, {
      seg: 10,
      tseg: 4,
      rot: [Math.PI / 2, 0, 0],
    });
    t.cyl(col('lamp'), [0.1, side * 0.2095, 0.36], 0.038, 0.038, 0.007, {
      seg: 10,
      mat: 'glow',
      jit: 0,
      rot: [Math.PI / 2, 0, 0],
    });
  }

  // main cabin: tapered planked box (top view trapezoid), battens, rubbing strake, corner posts
  const [x0, x1, z0, z1, hw0, hw1] = [0.2, 0.76, 0.16, 0.6, 0.27, 0.21];
  t.extrude(
    0,
    [
      [x0, -hw0],
      [x1, -hw1],
      [x1, hw1],
      [x0, hw0],
    ],
    z0,
    z1,
    { field: 'cabin', jit: 0.03 },
  );
  const hwAt = (x) => hw0 + ((hw1 - hw0) * (x - x0)) / (x1 - x0);
  const zbAt = (x) => z0 + (0.1 * (x - x0)) / (x1 - x0);
  for (const side of [-1, 1]) {
    for (let i = 1; i < 9; i++) {
      const x = x0 + ((x1 - x0) * i) / 9;
      const top = x > 0.31 && x < 0.69 ? 0.39 : z1;
      t.box(
        col('green_dk'),
        [x, side * (hwAt(x) + 0.004), (zbAt(x) + top) / 2],
        [0.012, 0.008, top - zbAt(x)],
        { jit: 0.06 },
      );
    }
    t.box(col('timber'), [0.47, side * 0.247, 0.385], [0.57, 0.03, 0.028], { rot: [0, 0, side * 0.105] });
    for (const [x, hw] of [
      [x0, hw0],
      [x1, hw1],
    ])
      t.box(col('timber_dk'), [x, side * hw, (z0 + z1) / 2 + 0.04], [0.036, 0.036, z1 - z0]);
  }

  // barrel roof (verdigris copper, overhang, visible underside) lofted along X
  const arc = (hw, k) => {
    const pts = [[-hw, z1 - 0.005]];
    for (let i = 0; i <= 8; i++)
      pts.push([-Math.cos((Math.PI * i) / 8) * hw, z1 + 0.02 + Math.sin((Math.PI * i) / 8) * 0.12]);
    pts.push([hw, z1 - 0.005]);
    // clockwise seen from +X after the loft's rotation: reverse so the solid is outward facing
    return k ? pts.reverse() : pts;
  };
  t.loftX(
    0,
    [
      { x: 0.15, poly: arc(0.31, true) },
      { x: 0.81, poly: arc(0.31 * 0.82, true) },
    ],
    { field: 'roof', jit: 0.05 },
  );
  for (let i = 1; i < 8; i++) {
    const a = (Math.PI * i) / 8;
    t.box(
      col('copper'),
      [0.48, -Math.cos(a) * 0.31 * 0.93 * 0.91, z1 + 0.024 + Math.sin(a) * 0.12],
      [0.66, 0.012, 0.012],
      { rot: [a - Math.PI / 2, 0, 0], jit: 0.08 },
    );
  }
  t.box(col('green_dk'), [0.66, 0, z1 + 0.15], [0.12, 0.13, 0.08]);
  t.box(col('verdigris'), [0.66, 0, z1 + 0.2], [0.15, 0.16, 0.026]);
  t.box(col('lamp'), [0.723, 0, z1 + 0.15], [0.006, 0.07, 0.045], { mat: 'glow', jit: 0 });

  // windows: three a side with frames and mullions, two at the front
  for (const side of [-1, 1]) {
    for (const x of [0.36, 0.5, 0.64]) {
      const y = side * (hwAt(x) + 0.004);
      const r = [0, 0, side * 0.105];
      t.box(col('lamp'), [x, y, 0.475], [0.1, 0.006, 0.14], { rot: r, mat: 'glow', jit: 0 });
      t.box(col('frame'), [x, y + side * 0.006, 0.475], [0.112, 0.008, 0.016], { rot: r });
      t.box(col('frame'), [x, y + side * 0.006, 0.475], [0.014, 0.008, 0.15], { rot: r });
      t.box(col('frame'), [x, y + side * 0.005, 0.555], [0.122, 0.014, 0.022], { rot: r });
    }
  }
  for (const y of [-0.085, 0.085]) {
    t.box(col('lamp'), [x1 + 0.004, y, 0.49], [0.006, 0.11, 0.12], { mat: 'glow', jit: 0 });
    t.box(col('frame'), [x1 + 0.01, y, 0.49], [0.008, 0.016, 0.13]);
  }
  t.box(col('frame'), [x1 + 0.01, 0, 0.555], [0.012, 0.3, 0.02]);

  // chimney with iron bands, cap and soot mouth, and two copper mushroom vents
  const [cx, cz0, cz1, cr] = [0.17, 0.44, 0.88, 0.075];
  t.cyl(0, [cx, 0, (cz0 + cz1) / 2], cr, cr * 0.95, cz1 - cz0, { seg: 10, field: 'chimney', jit: 0.04 });
  for (const [z, rr] of [
    [cz0 + 0.12, cr + 0.01],
    [cz1 - 0.04, cr + 0.014],
  ])
    t.cyl(col('iron'), [cx, 0, z], rr, rr, 0.036, { seg: 10 });
  t.cyl(col('iron'), [cx, 0, cz1 + 0.0125], cr + 0.006, cr + 0.026, 0.045, { seg: 10 });
  t.cyl(col('soot'), [cx, 0, cz1 + 0.033], cr + 0.014, cr + 0.014, 0.006, { seg: 10 });
  for (const [x, y, z, h] of [
    [0.03, 0.13, 0.54, 0.16],
    [0.3, -0.18, 0.64, 0.12],
  ]) {
    t.cyl(col('copper'), [x, y, z + (h - 0.02) / 2], 0.022, 0.022, h + 0.02, { seg: 7 });
    t.sphere(col('copper'), [x, y, z + h + 0.02], 0.04, { scale: [1, 1, 0.7] });
    t.sphere(col('brass'), [x, y, z + h + 0.058], 0.016);
  }
  t.anchor('smoke', [cx, 0, cz1 + 0.05]);

  // mast with brass bands, a fore-aft yard, a crosstree and iron stays
  const mx = -0.12;
  const mz0 = deckZ(mx);
  const mz1 = 1.34;
  t.cyl(col('timber'), [mx, 0, (mz0 + mz1) / 2], 0.034, 0.022, mz1 - mz0, { seg: 7, jit: 0.07 });
  for (const z of [mz0 + 0.02, 0.78, 1.0]) t.cyl(col('brass'), [mx, 0, z], 0.04, 0.04, 0.03, { seg: 7 });
  t.cyl(col('brass'), [mx, 0, mz1 + 0.01], 0.03, 0.03, 0.02, { seg: 7 });
  t.sphere(col('brass'), [mx, 0, mz1 + 0.045], 0.032);
  const yz = 1.12;
  t.cylBetween(col('timber'), [mx - 0.15, 0, yz], [mx + 0.15, 0, yz], 0.017, 0.017, { seg: 6 });
  t.box(col('brass'), [mx, 0, yz], [0.05, 0.05, 0.05]);
  for (const dx of [-0.15, 0.15]) t.sphere(col('brass'), [mx + dx, 0, yz], 0.022, { subdiv: 0 });
  t.cylBetween(col('timber_dk'), [mx, -0.13, 1.0], [mx, 0.13, 1.0], 0.012, 0.012, { seg: 5 });
  t.tube(
    col('iron'),
    [
      [mx - 0.15, 0, yz - 0.02],
      [-0.33, 0, deckZ(-0.33) + 0.02],
    ],
    0.006,
  );
  t.tube(
    col('iron'),
    [
      [mx + 0.15, 0, yz - 0.02],
      [0.02, 0, 0.56],
    ],
    0.006,
  );
  for (const side of [-1, 1])
    t.tube(
      col('iron'),
      [
        [mx, side * 0.13, 1.0],
        [mx, side * halfBeam(mx) * 0.97, railZ(mx) + 0.03],
      ],
      0.005,
    );
  t.anchor('pennant', [mx, 0, mz1 + 0.08]);

  // derrick: post, boom, brace, sheaves, rope, net and floats
  const [px, bx, top] = [-0.42, -0.78, 0.74];
  const dz0 = deckZ(px);
  t.box(col('timber'), [px, 0, (dz0 + top) / 2], [0.06, 0.06, top - dz0], { jit: 0.08 });
  t.box(col('timber'), [(px + bx) / 2 - 0.02, 0, top + 0.03], [Math.abs(px - bx) + 0.08, 0.05, 0.05], {
    jit: 0.08,
  });
  const a = [px, 0, dz0 + 0.25];
  const b = [px - 0.24, 0, top + 0.005];
  t.box(
    col('timber'),
    [(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2],
    [Math.hypot(b[0] - a[0], b[2] - a[2]), 0.04, 0.035],
    { rot: [0, -Math.atan2(b[2] - a[2], b[0] - a[0]), 0], jit: 0.08 },
  );
  for (const z of [top - 0.05, dz0 + 0.08]) t.box(col('iron'), [px, 0, z], [0.07, 0.07, 0.018]);
  for (const dz of [0, -0.08])
    t.cylBetween(col('copper'), [bx, -0.03, top - 0.01 + dz], [bx, 0.03, top - 0.01 + dz], 0.03, 0.03, {
      seg: 8,
    });
  t.box(col('iron'), [bx, 0, top - 0.05], [0.02, 0.07, 0.1]);
  t.tube(
    col('rope'),
    [
      [-0.2, 0, 0.3],
      [px + 0.03, 0, top + 0.02],
      [bx + 0.02, 0, top + 0.02],
    ],
    0.008,
  );
  const ny = top - 0.27;
  t.tube(
    col('iron'),
    [
      [bx, 0, top - 0.09],
      [bx, 0, ny + 0.1],
    ],
    0.006,
  );
  t.sphere(col('net'), [bx, 0, ny], 0.085, { scale: [1, 1, 1.25], jit: 0.1 });
  for (let i = 0; i < 5; i++) {
    const ang = i * 1.3;
    t.sphere(
      col('float'),
      [bx + Math.cos(ang) * 0.045, Math.sin(ang) * 0.045, ny - 0.03 + 0.03 * (i % 2)],
      0.035,
      { subdiv: 0 },
    );
  }
  t.anchor('line_tip', [bx, 0, top - 0.04]);

  // winch: green net drum, copper gear wheel, iron frame, crank; a bucket
  const wx = -0.2;
  const wz = deckZ(wx);
  for (const side of [-1, 1]) t.box(col('iron'), [wx, side * 0.1, wz + 0.07], [0.1, 0.02, 0.14]);
  t.cylBetween(col('net'), [wx, -0.09, wz + 0.11], [wx, 0.09, wz + 0.11], 0.065, 0.065, {
    seg: 10,
    jit: 0.1,
  });
  t.ring(col('copper'), [wx, 0.118, wz + 0.11], 0.085, 0.014, { seg: 12, tseg: 4, rot: [Math.PI / 2, 0, 0] });
  t.cylBetween(col('brass'), [wx, 0.1, wz + 0.11], [wx, 0.135, wz + 0.11], 0.03, 0.03, { seg: 8 });
  for (let i = 0; i < 3; i++)
    t.box(col('copper'), [wx, 0.118, wz + 0.11], [0.16, 0.01, 0.012], { rot: [0, -(i * Math.PI) / 3, 0] });
  t.box(col('iron'), [wx, -0.13, wz + 0.11], [0.012, 0.03, 0.07]);
  t.cyl(col('bucket'), [0, -0.25, deckZ(0) + 0.035], 0.035, 0.042, 0.07, { seg: 8 });

  // lobster pots: a half barrel of slats with hoops
  const pot = (x, y, z, yaw) => {
    const w = 0.15;
    const d = 0.1;
    const h = 0.055;
    const poly = [[-d / 2, 0]];
    for (let i = 0; i <= 6; i++)
      poly.push([-Math.cos((Math.PI * i) / 6) * (d / 2), h + Math.sin((Math.PI * i) / 6) * h]);
    poly.push([d / 2, 0]);
    // the polygon lives in (y, z): extrude along x via loft would do, so use two sections
    t.loftX(
      0,
      [
        {
          x: x - (w / 2) * Math.cos(yaw),
          poly: poly.map(([py, pz]) => [py + y - (w / 2) * Math.sin(yaw), pz + z]).reverse(),
        },
        {
          x: x + (w / 2) * Math.cos(yaw),
          poly: poly.map(([py, pz]) => [py + y + (w / 2) * Math.sin(yaw), pz + z]).reverse(),
        },
      ],
      { field: 'potwood', jit: 0.08 },
    );
    for (const xx of [-0.05, 0, 0.05]) {
      const cxp = x + xx * Math.cos(yaw);
      const cyp = y + xx * Math.sin(yaw);
      const hoop = [];
      for (let i = 0; i <= 4; i++) {
        const an = (Math.PI * i) / 4;
        const ly = -Math.cos(an) * 0.058;
        hoop.push([cxp - ly * Math.sin(yaw), cyp + ly * Math.cos(yaw), z + 0.055 + Math.sin(an) * 0.06]);
      }
      t.chain(col('timber_dk'), hoop, 0.006, { seg: 4 });
    }
  };
  const pz = deckZ(-0.62);
  pot(-0.63, -0.16, pz, 0.15);
  pot(-0.61, 0.14, pz, -0.1);
  pot(-0.62, -0.01, pz + 0.11, 0.05);

  // bollards with coiled rope, a rope coil aft
  for (const [x, y] of [
    [-0.86, -0.12],
    [-0.86, 0.12],
    [-0.34, -0.3],
    [0.86, 0],
  ]) {
    const z = deckZ(x);
    t.cyl(col('timber_dk'), [x, y, z + 0.05], 0.028, 0.028, 0.1, { seg: 7 });
    t.cyl(col('iron'), [x, y, z + 0.1075], 0.034, 0.034, 0.015, { seg: 7 });
    t.ring(col('rope'), [x, y, z + 0.03], 0.036, 0.012, { seg: 8, tseg: 3 });
    t.ring(col('rope'), [x, y, z + 0.054], 0.034, 0.012, { seg: 8, tseg: 3 });
  }
  for (let i = 0; i < 3; i++)
    t.ring(col('rope'), [-0.76, 0.2, deckZ(-0.76) + 0.012 + i * 0.022], 0.07 - 0.01 * i, 0.012, {
      seg: 10,
      tseg: 3,
    });

  for (const side of [-1, 1]) {
    // tyre fenders on short ropes
    for (const x of [0.05, 0.36]) {
      const p = sectionPoint(x, 0.6, side);
      t.ring(col('tyre'), [x, p[1] + side * 0.03, p[2]], 0.058, 0.024, {
        seg: 10,
        tseg: 5,
        rot: [Math.PI / 2, 0, 0],
        jit: 0.04,
      });
      t.tube(
        col('rope'),
        [
          [x, side * halfBeam(x), railZ(x) + 0.025],
          [x, p[1] + side * 0.03, p[2] + 0.06],
        ],
        0.008,
      );
    }
    // rope coils hung over the side
    for (const x of [-0.25, 0.62]) {
      const tp = sectionPoint(x, 1.0, side);
      const topP = [tp[0], tp[1] + side * 0.02, tp[2] + 0.025];
      const loop = [];
      for (let i = 0; i <= 4; i++)
        loop.push([
          topP[0] + 0.035 * Math.cos((Math.PI * i) / 4),
          topP[1] + side * 0.008,
          topP[2] - 0.06 - 0.08 * Math.sin((Math.PI * i) / 4),
        ]);
      t.chain(
        col('rope'),
        [[topP[0] - 0.035, topP[1], topP[2]], ...loop, [topP[0] + 0.035, topP[1], topP[2]]],
        0.011,
        { jit: 0.08, seg: 4 },
      );
    }
    // rope garland along the bow
    const g = [];
    for (let i = 0; i <= 8; i++) {
      const tt = i / 8;
      const p = sectionPoint(0.5 + 0.44 * tt, 0.93, side);
      g.push([p[0], p[1] + side * 0.026, p[2] - 0.09 * Math.sin(Math.PI * tt)]);
    }
    t.tube(col('rope'), g, 0.014, { jit: 0.06 });
  }

  // bow lamp post: the lantern itself is its own piece
  const lx = 0.9;
  const lz0 = deckZ(lx);
  t.tube(
    col('copper'),
    [
      [lx, 0, lz0],
      [lx, 0, 0.72],
      [lx + 0.03, 0, 0.8],
      [lx + 0.09, 0, 0.82],
      [lx + 0.12, 0, 0.79],
    ],
    0.016,
    { seg: 6 },
  );
  t.cyl(col('brass'), [lx, 0, lz0 + 0.02], 0.03, 0.03, 0.04, { seg: 7 });
  return t;
}

function lantern() {
  const l = new Piece('lantern', 42);
  l.origin = [1.02, 0, 0.785];
  l.pivot = true;
  l.cyl(P.brass, [0, 0, -0.01], 0.012, 0.012, 0.02, { seg: 6 });
  l.cyl(P.brass, [0, 0, -0.0325], 0.044, 0.016, 0.025, { seg: 6 });
  l.cyl(P.brass, [0, 0, -0.1165], 0.038, 0.038, 0.017, { seg: 6 });
  l.cyl(P.lamp, [0, 0, -0.0765], 0.03, 0.03, 0.063, { seg: 6, mat: 'glow', jit: 0 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    l.box(P.brass, [Math.cos(a) * 0.032, Math.sin(a) * 0.032, -0.077], [0.008, 0.008, 0.066]);
  }
  return l;
}

export default function make() {
  return [build(), lantern()];
}
