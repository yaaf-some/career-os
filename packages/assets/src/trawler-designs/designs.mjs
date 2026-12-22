// S5-06: three steam trawler designs offered to the owner, who picked A (`harbour`) on 2026-12-22
// (S5-07). Nothing here is registered in the manifest or shipped; S5-08 moves the pick into
// src/trawler/. To look at one in the game, point trawler.studio.mjs at `design('<id>')`, build,
// and undo.
//
// Same axes, units and anchors as src/trawler/trawler.studio.mjs: +X bow, +Z up, waterline at z = 0,
// hull about 2 units long; `lantern`, `smoke`, `pennant`, `line_tip`.

import { Piece } from '../../studio/kit.mjs';

const hex = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const tone = (v, k) => v.map((c) => Math.min(1, c * k));
const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
// patchy, non-repeating grime from position
const blotch = (c, k = 9) =>
  hash(Math.floor(c[0] * k) * 7.3 + Math.floor(c[1] * k) * 3.1 + Math.floor(c[2] * k * 1.7) * 11.9);

// shared weathered palette: dulled on purpose, the game adds its own wear on top
const K = {
  timber: 0x6a4a31,
  timber_dk: 0x46311f,
  cap: 0x93713f,
  deck: 0x6e543b,
  iron: 0x35302d,
  soot: 0x161210,
  brass: 0x9d7c38,
  copper: 0x7e5134,
  rope: 0xa48a5e,
  tyre: 0x27282b,
  net: 0x55604a,
  float: 0xb06a2a,
  lamp: 0xffb34d,
  moss: 0x586b2c,
  rust: 0x7c3b24,
  cream: 0xa89a7c,
};

// ---- kit: hull ---------------------------------------------------------------------------------
const S = [0, 0.11, 0.23, 0.36, 0.49, 0.61, 0.73, 0.85, 1];

function hullKit(h) {
  const { stern, bow, beam, sternAt, bowAt, bowPow = 0.55, sternPow = 0.9, flare = 0.07 } = h;
  const halfBeam = (x) => {
    if (x < sternAt) {
      const u = (sternAt - x) / (sternAt - stern + 0.02);
      return Math.max(0.02, beam * Math.sqrt(Math.max(0, 1 - u * u)) ** sternPow);
    }
    if (x > bowAt) {
      const u = (x - bowAt) / (bow - bowAt);
      return Math.max(0.012, beam * Math.max(0, 1 - u * u) ** bowPow);
    }
    return beam;
  };
  const railZ = h.rail;
  const keelZ = h.keel;
  const floorZ = (x) => Math.max(h.deck(x), keelZ(x) + 0.06);
  const yz = (x, s) => {
    const w = halfBeam(x);
    const k = keelZ(x);
    const r = railZ(x);
    const a = (s * Math.PI) / 2;
    return [w * Math.sin(a) ** 0.55 * (1 + flare * s ** 3), k + (r - k) * (1 - Math.cos(a)) ** 0.8];
  };
  const point = (x, s, side) => {
    const [y, z] = yz(x, s);
    return [x, side * y, z];
  };
  const innerW = (x) => {
    const w = halfBeam(x) * 0.86;
    for (let i = 1; i <= 100; i++) {
      const [y, z] = yz(x, i / 100);
      if (z >= floorZ(x)) return Math.max(0.01, Math.min(w, y - 0.03));
    }
    return w;
  };
  const xs = [
    stern,
    stern + 0.012,
    stern + 0.032,
    stern + 0.065,
    stern + 0.12,
    stern + 0.2,
    stern + 0.3,
    sternAt,
    -0.3,
    -0.05,
    0.2,
    bowAt + 0.08,
    bowAt + 0.24,
    bow - 0.36,
    bow - 0.26,
    bow - 0.18,
    bow - 0.11,
    bow - 0.06,
    bow - 0.025,
    bow,
  ]
    .sort((a, b) => a - b)
    .filter((x, i, a) => i === 0 || x - a[i - 1] > 0.008);
  const sections = () =>
    xs.map((x) => {
      const wall = (side) => {
        const r = railZ(x);
        const [yo] = yz(x, 1);
        return [
          [side * yo * 1.035, r + 0.045],
          [side * Math.min(halfBeam(x) * 0.86, yo * 0.97), r + 0.045],
          [side * innerW(x), floorZ(x)],
        ];
      };
      const stbd = S.map((s) => yz(x, s));
      return {
        x,
        poly: [
          ...stbd,
          ...wall(1),
          ...wall(-1).reverse(),
          ...stbd
            .slice(1)
            .reverse()
            .map(([y, z]) => [-y, z]),
        ],
      };
    });
  return { ...h, halfBeam, railZ, keelZ, floorZ, yz, point, innerW, sections };
}

/** Strakes, deck planks, bulwark lining and waterline growth, painted per face. */
function hullField(h, look) {
  const cap = hex(look.cap);
  const top = hex(look.topsides);
  const low = hex(look.bottom);
  const inner = hex(look.inner);
  const deck = hex(K.deck);
  return ({ c, n }) => {
    const rail = h.railZ(c[0]);
    const inside =
      n[1] * c[1] < -0.2 ||
      (Math.abs(n[1]) > 0.5 && Math.abs(c[1]) < h.halfBeam(c[0]) * 0.9 && c[2] > h.floorZ(c[0]) + 0.01);
    if (n[2] > 0.6) {
      if (c[2] > rail + 0.02) return tone(cap, 0.82 + blotch(c, 11) * 0.3);
      const lane = Math.floor((c[1] + 0.5) / 0.064);
      return tone(deck, 0.8 + hash(lane) * 0.22 + blotch(c, 5) * 0.16);
    }
    if (inside && c[2] > h.floorZ(c[0]) - 0.001) return tone(inner, 0.85 + blotch(c) * 0.25);
    let base = c[2] < (look.boot ?? 0.02) ? low : top;
    if (look.stripe && Math.abs(c[2] - (rail - 0.085)) < 0.028) base = hex(look.stripe);
    base = tone(base, 0.86 + hash(Math.floor((c[2] + 0.2) * 14)) * 0.16 + blotch(c, 7) * 0.14);
    // rust bleeding from the scuppers, then weed at the waterline
    if (hash(Math.floor(c[0] * 13)) > 0.74 && c[2] < rail - 0.06 && c[2] > 0)
      base = mix(base, hex(K.rust), 0.55 * blotch(c, 15));
    if (c[2] < 0.05) base = mix(base, hex(K.moss), 0.2 + 0.55 * blotch(c, 17));
    return base;
  };
}

const sootField = (body, band, z0, z1) => {
  const b = hex(body);
  const d = hex(K.soot);
  return ({ c, n }) => {
    if (Math.abs(n[2]) > 0.8) return hex(K.iron);
    let col = b;
    if (band && c[2] > band[0] && c[2] < band[1]) col = hex(band[2]);
    col = tone(col, 0.82 + blotch(c, 19) * 0.3);
    return mix(col, d, smooth(z0 + (z1 - z0) * 0.55, z1, c[2]) * 0.65);
  };
};
const planks = (color) => {
  const base = hex(color);
  return ({ c, n }) => {
    const lane = Math.floor(c[0] * 17) + Math.floor(c[1] * 17) * 5;
    let col = tone(base, 0.84 + hash(lane) * 0.22 + blotch(c, 8) * 0.12);
    if (n[2] < 0.5 && c[2] < 0.32) col = mix(col, hex(K.timber_dk), 0.4);
    return col;
  };
};

// box() has no colour field, so painted blocks are extruded
function block(t, [x, y, z], [w, d, h], field) {
  const a = [x - w / 2, y - d / 2];
  const b = [x + w / 2, y + d / 2];
  t.extrude(0, [a, [b[0], a[1]], b, [a[0], b[1]]], z - h / 2, z + h / 2, { field });
}

// ---- kit: parts --------------------------------------------------------------------------------
function hullPiece(t, h) {
  t.loftX(0, h.sections(), { field: 'hull', jit: 0.04 });
  for (const side of [-1, 1]) {
    const pts = [0.02, 0.12, 0.24, 0.38, 0.52, 0.66, 0.78, 0.88, 0.95].map((u) => {
      const p = h.point(h.stern + (h.bow - h.stern) * u, 0.8, side);
      return [p[0], p[1] + side * 0.012, p[2]];
    });
    t.tube(K.timber_dk, pts, 0.016, { jit: 0.08 });
  }
  const stem = [0.3, 0.16, 0.07, 0.02, 0].map((d) => [h.bow - d, 0, h.point(h.bow - d, 0, 1)[2]]);
  stem.push([h.bow + 0.012, 0, h.railZ(h.bow) + 0.05]);
  t.tube(K.timber_dk, stem, 0.022);
}

const glass = (t, at, size, rot = [0, 0, 0]) => t.box(K.lamp, at, size, { mat: 'glow', jit: 0, rot });

/** Wheelhouse box with plank paint, lit windows with frames on all four faces. */
function wheelhouse(t, { x0, x1, hw, z0, z1, n = 3, field = 'cabin', frame = K.timber_dk, winH = 0.11 }) {
  const cx = (x0 + x1) / 2;
  block(t, [cx, 0, (z0 + z1) / 2], [x1 - x0, hw * 2, z1 - z0], field);
  const wz = z1 - winH / 2 - 0.035;
  const step = (x1 - x0) / n;
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const x = x0 + step * (i + 0.5);
      glass(t, [x, side * (hw + 0.002), wz], [step * 0.66, 0.008, winH]);
      t.box(frame, [x, side * (hw + 0.008), wz], [0.012, 0.008, winH + 0.01]);
      t.box(frame, [x, side * (hw + 0.008), wz + winH / 2], [step * 0.78, 0.014, 0.018]);
      t.box(frame, [x, side * (hw + 0.008), wz - winH / 2], [step * 0.78, 0.014, 0.018]);
    }
    for (const x of [x0, x1])
      t.box(frame, [x, side * hw, (z0 + z1) / 2], [0.034, 0.034, z1 - z0], { jit: 0.06 });
  }
  for (const y of [-hw * 0.45, hw * 0.45]) {
    glass(t, [x1 + 0.002, y, wz], [0.008, hw * 0.62, winH]);
    t.box(frame, [x1 + 0.008, y, wz], [0.008, 0.012, winH + 0.01]);
    t.box(frame, [x1 + 0.008, y, wz + winH / 2], [0.014, hw * 0.7, 0.018]);
  }
  t.box(frame, [x0 - 0.004, 0, z0 + 0.12], [0.012, 0.11, 0.24], { jit: 0.1 });
}

/** A raked funnel: stacked rings, so a colour field can paint its bands and soot. */
function chimney(t, { x, z0, z1, r, rake = 0 }) {
  const steps = 9;
  const tilt = Math.atan2(-rake, z1 - z0);
  for (let i = 0; i < steps; i++) {
    const u = (i + 0.5) / steps;
    t.cyl(0, [x - rake * u, 0, z0 + (z1 - z0) * u], r, r, (z1 - z0) / steps + 0.006, {
      seg: 10,
      rot: [0, tilt, 0],
      field: 'funnel',
    });
  }
  t.cyl(K.iron, [x - rake, 0, z1], r + 0.014, r + 0.014, 0.04, { seg: 10 });
  t.cyl(K.soot, [x - rake, 0, z1 + 0.024], r - 0.004, r - 0.004, 0.012, { seg: 10 });
  t.cyl(K.iron, [x - rake * 0.3, 0, z0 + (z1 - z0) * 0.3], r + 0.008, r + 0.008, 0.026, {
    seg: 10,
    rot: [0, tilt, 0],
  });
  t.anchor('smoke', [x - rake, 0, z1 + 0.05]);
}

function mast(t, x, z0, z1, { yard = 0, r = 0.028 } = {}) {
  t.cyl(K.timber, [x, 0, (z0 + z1) / 2], r, r * 0.65, z1 - z0, { seg: 7, jit: 0.08 });
  for (const z of [z0 + 0.03, z0 + (z1 - z0) * 0.6, z1])
    t.cyl(K.brass, [x, 0, z], r + 0.006, r + 0.006, 0.024, { seg: 7 });
  if (yard)
    t.cylBetween(K.timber, [x - yard, 0, z1 - 0.18], [x + yard, 0, z1 - 0.18], 0.015, 0.015, { seg: 6 });
}

const stay = (t, a, b, r = 0.005) => t.tube(K.iron, [a, b], r);

/** Net drum on an iron frame with a gear wheel. */
function winch(t, x, z, w = 0.09) {
  for (const s of [-1, 1]) t.box(K.iron, [x, s * (w + 0.01), z + 0.07], [0.1, 0.02, 0.14]);
  t.cylBetween(K.net, [x, -w, z + 0.11], [x, w, z + 0.11], 0.065, 0.065, { seg: 10, jit: 0.12 });
  t.ring(K.rust, [x, w + 0.028, z + 0.11], 0.082, 0.014, { seg: 12, tseg: 4, rot: [Math.PI / 2, 0, 0] });
  t.cylBetween(K.brass, [x, w, z + 0.11], [x, w + 0.045, z + 0.11], 0.028, 0.028, { seg: 8 });
}

function pots(t, x, y, z) {
  for (const [dx, dy, dz, yaw] of [
    [0, -0.09, 0, 0.2],
    [0.02, 0.1, 0, -0.15],
    [0.01, 0, 0.085, 0.1],
  ]) {
    t.box(K.timber_dk, [x + dx, y + dy, z + dz + 0.012], [0.15, 0.11, 0.024], { rot: [0, 0, yaw] });
    t.sphere(K.net, [x + dx, y + dy, z + dz + 0.04], 0.062, {
      scale: [1.15, 0.85, 0.85],
      subdiv: 0,
      jit: 0.15,
    });
  }
}

function barrel(t, x, y, z, r = 0.05) {
  t.cyl(K.timber, [x, y, z + 0.065], r, r, 0.13, { seg: 9, jit: 0.1 });
  for (const dz of [0.02, 0.11]) t.cyl(K.iron, [x, y, z + dz], r + 0.005, r + 0.005, 0.014, { seg: 9 });
}

function bollards(t, list, h) {
  for (const [x, y] of list) {
    const z = h.floorZ(x);
    t.cyl(K.timber_dk, [x, y, z + 0.05], 0.028, 0.028, 0.1, { seg: 7 });
    t.ring(K.rope, [x, y, z + 0.035], 0.036, 0.012, { seg: 8, tseg: 3 });
  }
}

function fenders(t, h, xs) {
  for (const side of [-1, 1])
    for (const x of xs) {
      const p = h.point(x, 0.6, side);
      t.ring(K.tyre, [x, p[1] + side * 0.028, p[2]], 0.056, 0.023, {
        seg: 10,
        tseg: 5,
        rot: [Math.PI / 2, 0, 0],
      });
      t.tube(
        K.rope,
        [
          [x, side * h.halfBeam(x), h.railZ(x) + 0.025],
          [x, p[1] + side * 0.028, p[2] + 0.055],
        ],
        0.008,
      );
    }
}

function rails(t, h, x0, x1, n = 6, up = 0.11) {
  for (const side of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const [y, z] = h.yz(x, 1);
      const p = [x, side * y * 0.97, z + 0.04];
      t.tube(K.iron, [p, [p[0], p[1], p[2] + up]], 0.007);
      pts.push([p[0], p[1], p[2] + up]);
    }
    t.tube(K.iron, pts, 0.008);
  }
}

function lantern(at) {
  const l = new Piece('lantern', 42);
  l.origin = at;
  l.pivot = true;
  l.cyl(K.brass, [0, 0, -0.01], 0.012, 0.012, 0.02, { seg: 6 });
  l.cyl(K.brass, [0, 0, -0.0325], 0.044, 0.016, 0.025, { seg: 6 });
  l.cyl(K.brass, [0, 0, -0.1165], 0.038, 0.038, 0.017, { seg: 6 });
  l.cyl(K.lamp, [0, 0, -0.0765], 0.03, 0.03, 0.063, { seg: 6, mat: 'glow', jit: 0 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    l.box(K.brass, [Math.cos(a) * 0.032, Math.sin(a) * 0.032, -0.077], [0.008, 0.008, 0.066]);
  }
  return l;
}

// ---- A: the harbour boat (closest to the painting) ----------------------------------------------
function harbour() {
  const h = hullKit({
    stern: -0.94,
    bow: 1.06,
    beam: 0.45,
    sternAt: -0.52,
    bowAt: 0.32,
    rail: (x) => 0.27 + 0.28 * smooth(0.15, 1.06, x) ** 1.4 + 0.05 * smooth(-0.5, -0.94, x),
    keel: (x) =>
      -0.13 +
      (x > 0.42 ? 0.52 * ((x - 0.42) / 0.64) ** 2.1 : 0) +
      (x < -0.5 ? 0.17 * ((-0.5 - x) / 0.44) ** 1.5 : 0),
    deck: (x) => 0.19 + 0.13 * smooth(0.3, 1.0, x),
  });
  const t = new Piece('trawler', 1907);
  hullPiece(t, h);

  wheelhouse(t, { x0: 0.24, x1: 0.68, hw: 0.23, z0: 0.18, z1: 0.62 });
  // barrel roof
  const arc = (hw) => {
    const p = [[-hw, 0.615]];
    for (let i = 0; i <= 8; i++)
      p.push([-Math.cos((Math.PI * i) / 8) * hw, 0.64 + Math.sin((Math.PI * i) / 8) * 0.12]);
    p.push([hw, 0.615]);
    return p.reverse();
  };
  t.loftX(
    0,
    [
      { x: 0.18, poly: arc(0.29) },
      { x: 0.74, poly: arc(0.255) },
    ],
    { field: 'roof' },
  );
  t.box(K.timber_dk, [0.6, 0, 0.775], [0.12, 0.12, 0.07]);
  glass(t, [0.664, 0, 0.775], [0.006, 0.07, 0.035]);
  // engine casing behind, funnel on it
  block(t, [0.11, 0, 0.32], [0.28, 0.36, 0.3], 'cabin');
  block(t, [0.1, 0, 0.485], [0.32, 0.41, 0.035], 'roof');
  chimney(t, { x: 0.12, z0: 0.48, z1: 0.96, r: 0.08 });
  for (const [x, y] of [
    [0.02, 0.13],
    [0.02, -0.13],
  ]) {
    t.cyl(K.copper, [x, y, 0.56], 0.022, 0.022, 0.14, { seg: 7 });
    t.sphere(K.copper, [x, y, 0.64], 0.04, { scale: [1, 1, 0.7] });
  }

  mast(t, -0.13, h.floorZ(-0.13), 1.36, { yard: 0.14 });
  stay(t, [-0.27, 0, 1.18], [-0.36, 0, h.floorZ(-0.36)]);
  stay(t, [0.01, 0, 1.18], [0.02, 0, 0.5]);
  for (const s of [-1, 1]) stay(t, [-0.13, 0, 1.1], [-0.13, s * 0.43, h.railZ(-0.13) + 0.03]);
  t.anchor('pennant', [-0.13, 0, 1.44]);

  // derrick
  const dz = h.floorZ(-0.42);
  t.box(K.timber_dk, [-0.42, 0, (dz + 0.74) / 2], [0.065, 0.065, 0.74 - dz]);
  t.box(K.timber_dk, [-0.62, 0, 0.765], [0.44, 0.05, 0.05]);
  t.cylBetween(K.timber_dk, [-0.42, 0, 0.45], [-0.66, 0, 0.75], 0.022, 0.022, { seg: 5 });
  t.cylBetween(K.copper, [-0.82, -0.03, 0.74], [-0.82, 0.03, 0.74], 0.034, 0.034, { seg: 8 });
  stay(t, [-0.82, 0, 0.72], [-0.82, 0, 0.52], 0.007);
  t.sphere(K.net, [-0.82, 0, 0.46], 0.085, { scale: [1, 1, 1.25], jit: 0.14 });
  t.anchor('line_tip', [-0.82, 0, 0.72]);

  winch(t, -0.23, h.floorZ(-0.23));
  pots(t, -0.63, 0, h.floorZ(-0.63));
  bollards(
    t,
    [
      [-0.84, -0.14],
      [-0.84, 0.14],
      [0.84, 0],
    ],
    h,
  );
  fenders(t, h, [0.02, 0.34]);
  for (const s of [-1, 1]) {
    const g = [];
    for (let i = 0; i <= 8; i++) {
      const u = i / 8;
      const p = h.point(0.5 + 0.44 * u, 0.93, s);
      g.push([p[0], p[1] + s * 0.028, p[2] - 0.1 * Math.sin(Math.PI * u)]);
    }
    t.tube(K.rope, g, 0.016);
  }

  const lz = h.floorZ(0.88);
  t.tube(
    K.copper,
    [
      [0.88, 0, lz],
      [0.88, 0, 0.74],
      [0.91, 0, 0.82],
      [0.97, 0, 0.84],
      [1.0, 0, 0.81],
    ],
    0.016,
    { seg: 6 },
  );

  return {
    pieces: [t, lantern([1.0, 0, 0.8])],
    fields: {
      hull: hullField(h, { topsides: 0x4a5964, bottom: 0x333f45, inner: 0x6d5135, cap: K.cap }),
      cabin: planks(0x678069),
      roof: planks(0x67978a),
      funnel: sootField(0xab4a34, null, 0.48, 0.96),
    },
  };
}

// ---- B: steam drifter: long and low, tarred, funnel and wheelhouse aft, brown sail --------------
function drifter() {
  const h = hullKit({
    stern: -0.99,
    bow: 1.05,
    beam: 0.425,
    sternAt: -0.55,
    bowAt: 0.3,
    bowPow: 0.7,
    sternPow: 0.75,
    flare: 0.02,
    rail: (x) => 0.25 + 0.17 * smooth(0.1, 1.05, x) ** 1.3 + 0.04 * smooth(-0.55, -0.99, x),
    keel: (x) =>
      -0.14 +
      (x > 0.8 ? 0.2 * ((x - 0.8) / 0.25) ** 2 : 0) +
      (x < -0.58 ? 0.24 * ((-0.58 - x) / 0.41) ** 1.3 : 0),
    deck: (x) => 0.18 + 0.08 * smooth(0.3, 1.0, x),
  });
  const t = new Piece('trawler', 1931);
  hullPiece(t, h);

  wheelhouse(t, { x0: -0.47, x1: -0.19, hw: 0.17, z0: 0.18, z1: 0.64, n: 2, frame: K.cream });
  t.box(K.iron, [-0.33, 0, 0.66], [0.34, 0.39, 0.04]);
  block(t, [-0.62, 0, 0.29], [0.34, 0.34, 0.24], 'cabin');
  chimney(t, { x: -0.62, z0: 0.4, z1: 1.12, r: 0.066, rake: 0.09 });
  stay(t, [-0.68, 0, 0.95], [-0.66, 0.36, h.railZ(-0.66) + 0.03]);
  stay(t, [-0.68, 0, 0.95], [-0.66, -0.36, h.railZ(-0.66) + 0.03]);

  // tall foremast with a furled brown sail on its boom; small mizzen sail set over the stern
  mast(t, 0.48, h.floorZ(0.48), 1.55, { r: 0.031 });
  t.cylBetween(K.timber, [0.47, 0, 0.56], [-0.08, 0, 0.74], 0.018, 0.018, { seg: 6 });
  t.cylBetween(0x7a4630, [0.47, 0, 0.6], [-0.05, 0, 0.77], 0.05, 0.035, { seg: 8, jit: 0.12 });
  for (let i = 1; i < 5; i++) {
    const u = i / 5;
    t.ring(K.rope, [0.47 - 0.52 * u, 0, 0.6 + 0.17 * u], 0.05 - 0.012 * u, 0.008, {
      seg: 10,
      tseg: 3,
      rot: [0, Math.PI / 2 - 0.31, 0],
    });
  }
  stay(t, [0.48, 0, 1.52], [1.04, 0, h.railZ(1.04) + 0.04]);
  stay(t, [0.48, 0, 1.52], [-0.08, 0, 0.75]);
  for (const s of [-1, 1]) stay(t, [0.48, 0, 1.25], [0.45, s * 0.4, h.railZ(0.45) + 0.03]);
  t.anchor('pennant', [0.48, 0, 1.62]);
  t.anchor('line_tip', [-0.08, 0, 0.74]);
  mast(t, -0.83, h.floorZ(-0.83), 1.0, { r: 0.018 });
  const cloth = (top) => [
    [-0.007, 0.52],
    [0.007, 0.52],
    [0.007, top],
    [-0.007, top],
  ];
  t.loftX(
    0x7a4630,
    [
      { x: -1.09, poly: cloth(0.56) },
      { x: -0.84, poly: cloth(0.96) },
    ],
    { jit: 0.14 },
  );
  t.cylBetween(K.timber, [-0.83, 0, 0.52], [-1.1, 0, 0.52], 0.012, 0.012, { seg: 5 });

  // long working foredeck: hatch, capstan, heaped drift net with cork floats, herring barrels
  t.box(K.timber_dk, [0.17, 0, 0.215], [0.28, 0.3, 0.08]);
  t.box(K.iron, [0.17, 0, 0.26], [0.3, 0.05, 0.015]);
  winch(t, 0.66, h.floorZ(0.66), 0.07);
  for (const [x, y, r] of [
    [-0.03, 0.22, 0.11],
    [0.12, 0.25, 0.085],
    [0.3, 0.23, 0.075],
  ]) {
    t.sphere(K.net, [x, y, h.floorZ(x) + r * 0.35], r, { scale: [1.2, 0.9, 0.65], jit: 0.2 });
    t.sphere(K.float, [x + 0.03, y, h.floorZ(x) + r * 0.9], 0.028, { subdiv: 0 });
  }
  for (const [x, y] of [
    [-0.04, -0.27],
    [0.08, -0.27],
    [0.2, -0.27],
    [0.02, -0.16],
  ])
    barrel(t, x, y, h.floorZ(x));
  bollards(
    t,
    [
      [-0.9, -0.1],
      [-0.9, 0.1],
      [0.9, 0],
    ],
    h,
  );
  fenders(t, h, [-0.42]);
  // registry patches on the bow
  for (const s of [-1, 1]) {
    const p = h.point(0.68, 0.84, s);
    t.box(K.cream, [0.68, p[1], p[2]], [0.2, 0.02, 0.055], { rot: [0, 0, -s * 0.26] });
  }

  // lamp hung off the foremast
  t.tube(
    K.iron,
    [
      [0.48, 0, 1.0],
      [0.62, 0, 1.04],
      [0.66, 0, 1.0],
    ],
    0.012,
  );

  return {
    pieces: [t, lantern([0.66, 0, 0.99])],
    fields: {
      hull: hullField(h, {
        topsides: 0x40423f,
        bottom: 0x8a3a2b,
        inner: 0x5a4a38,
        cap: 0x7d6a4a,
        boot: 0.06,
      }),
      cabin: planks(0x94704b),
      funnel: sootField(0x454140, [0.78, 0.92, 0xa84534], 0.4, 1.12),
    },
  };
}

// ---- C: deep-water trawler (the dusk painting): red hull, pale wheelhouse, gallows ---------------
function sidewinder() {
  const h = hullKit({
    stern: -0.95,
    bow: 1.07,
    beam: 0.445,
    sternAt: -0.55,
    bowAt: 0.36,
    bowPow: 0.5,
    sternPow: 0.6,
    flare: 0.09,
    rail: (x) => 0.28 + 0.3 * smooth(0.05, 1.07, x) ** 1.2,
    keel: (x) =>
      -0.14 +
      (x > 0.5 ? 0.46 * ((x - 0.5) / 0.57) ** 2 : 0) +
      (x < -0.6 ? 0.2 * ((-0.6 - x) / 0.35) ** 1.4 : 0),
    deck: (x) => 0.19 + 0.19 * smooth(0.3, 0.95, x),
  });
  const t = new Piece('trawler', 1954);
  hullPiece(t, h);
  rails(t, h, 0.5, 0.96, 4);

  block(t, [0.16, 0, 0.32], [0.58, 0.4, 0.3], 'casing');
  wheelhouse(t, {
    x0: 0.18,
    x1: 0.46,
    hw: 0.19,
    z0: 0.46,
    z1: 0.76,
    n: 2,
    field: 'cabin',
    frame: K.timber_dk,
  });
  block(t, [0.32, 0, 0.785], [0.36, 0.45, 0.05], 'roof');
  for (const s of [-1, 1]) for (const x of [0.0, 0.14]) glass(t, [x, s * 0.202, 0.36], [0.055, 0.008, 0.055]);
  chimney(t, { x: -0.01, z0: 0.46, z1: 0.98, r: 0.085, rake: 0.05 });

  mast(t, 0.62, h.floorZ(0.62), 1.3, { yard: 0.1, r: 0.024 });
  stay(t, [0.62, 0, 1.27], [1.05, 0, h.railZ(1.05) + 0.04]);
  stay(t, [0.62, 0, 1.27], [0.34, 0, 0.8]);
  t.anchor('pennant', [0.62, 0, 1.37]);
  t.tube(
    K.iron,
    [
      [0.62, 0, 1.02],
      [0.78, 0, 1.05],
      [0.82, 0, 1.01],
    ],
    0.012,
  );

  // gallows: the two iron arches a side trawler hangs its net doors from
  for (const s of [-1, 1])
    for (const x of [-0.56, 0.6]) {
      const y = s * (h.halfBeam(x) * 0.8);
      const z = h.floorZ(x);
      t.tube(
        K.rust,
        [
          [x - 0.11, y, z],
          [x - 0.1, y, z + 0.34],
          [x - 0.04, y, z + 0.43],
          [x + 0.04, y, z + 0.43],
          [x + 0.1, y, z + 0.34],
          [x + 0.11, y, z],
        ],
        0.022,
        { seg: 6 },
      );
      t.ring(K.iron, [x, y, z + 0.37], 0.035, 0.012, { seg: 8, tseg: 3, rot: [Math.PI / 2, 0, 0] });
      stay(t, [x, y, z + 0.43], [x, y, z + 0.39]);
    }
  // otter boards leaning inside the gallows
  for (const s of [-1, 1]) t.box(K.timber_dk, [-0.56, s * 0.3, h.floorZ(-0.56) + 0.085], [0.22, 0.035, 0.18]);

  // net drum and boom aft, wet net slung over the stern quarter with floats
  winch(t, -0.32, h.floorZ(-0.32), 0.11);
  mast(t, -0.73, h.floorZ(-0.73), 0.82, { r: 0.028 });
  t.cylBetween(K.timber_dk, [-0.73, 0, 0.72], [-0.99, 0, 0.9], 0.022, 0.022, { seg: 6 });
  stay(t, [-0.99, 0, 0.9], [-0.73, 0, 0.82]);
  t.anchor('line_tip', [-0.99, 0, 0.9]);
  for (const s of [-1, 1])
    for (let i = 0; i < 4; i++) {
      const x = -0.84 + i * 0.075;
      const p = h.point(x, 0.93, s);
      t.sphere(K.net, [x, p[1] + s * 0.01, p[2] - 0.02 - 0.03 * (i % 2)], 0.07, {
        scale: [0.9, 0.5, 1.2],
        subdiv: 0,
        jit: 0.2,
      });
      t.sphere(K.float, [x, p[1] + s * 0.045, p[2] - 0.07 - 0.03 * (i % 2)], 0.028, { subdiv: 0 });
    }
  bollards(
    t,
    [
      [-0.84, -0.13],
      [-0.84, 0.13],
      [0.88, 0],
    ],
    h,
  );
  barrel(t, 0.74, 0.13, h.floorZ(0.74), 0.042);

  return {
    pieces: [t, lantern([0.82, 0, 1.0])],
    fields: {
      hull: hullField(h, {
        topsides: 0x93382d,
        bottom: 0x303236,
        inner: 0x5d4532,
        cap: K.cap,
        stripe: K.cream,
        boot: 0.07,
      }),
      casing: planks(0x7a604a),
      cabin: planks(0xc4bda4),
      roof: planks(0x67917f),
      funnel: sootField(0xa84534, [0.66, 0.74, 0xa89a7c], 0.46, 0.98),
    },
  };
}

export const designs = { harbour, drifter, sidewinder };

export function design(id) {
  const d = designs[id]();
  return { pieces: d.pieces, fields: d.fields };
}
