// WaterLine Wheelhouse sea-level dock wharf (`wheelhouse-dock`), studio path
// (Sculta -> contact check -> Hullyeah -> finish.mjs -> glTF Transform -> manifest -> sync -> verify).
//
// Source axes: Z up, +X right, +Y north toward Bellwatch/Millhaven & bay (finish.mjs maps Z-up -> glTF Y-up).
// Units: game units (1 unit ~ 3.5 m). Waterline at z = 0; deck top at z = 0.56.
// Dec 24 look override: cozy and strange like Dredge, strong bright colors, bold simple shapes,
// slightly crooked timber (`lean`), detail only where needed, flat shading, zero bevels.

import { PAL, Piece } from '../../studio/kit.mjs';

const hx = (s) => Number.parseInt(s, 16);
const C = {
  // Warm bright Dredge-style timber ground & framing (reads clearly at a glance on iPhone!)
  plank_a: hx('6e4e35'),
  plank_b: hx('7e5b3e'),
  plank_c: hx('5c402b'),
  timber_dark: hx('4a3324'),
  iron_navy: hx('263847'),
  // Clearly saturated sea-teal / verdigris shelter walls + warm oxblood-red roof
  teal_a: hx('34b0ad'),
  teal_b: hx('278f8e'),
  teal_c: hx('50c4bc'),
  roof_rust: hx('b03c2a'),
  // Bright driftwood crates & bold focal pops (balanced midtones so amber light never clips white)
  oak_slat: hx('9c683a'),
  oak_core: hx('7d522f'),
  oak_trim: hx('5c3b23'),
  brass: hx('e8ae3f'),
  cream: hx('e4cf9f'),
  parchment: hx('d4b47e'),
  leather: hx('592c1f'),
  crimson: hx('dc4132'),
  mustard: hx('f5ae28'),
  mustard_dark: hx('cf8a1d'),
  slate: hx('20343d'),
  ice: hx('295666'),
  ice_dark: hx('1c3d4a'),
  ice_pale: hx('4a8191'),
  fish_a: hx('2c728f'),
  fish_b: hx('b84c35'),
  fish_c: hx('338b96'),
  fish_d: hx('b88b3a'),
  belly_silver: hx('cfd9d6'),
  belly_cream: hx('e0cfa8'),
  fin_navy: hx('1a3847'),
  fin_rust: hx('702c1e'),
  mat_red: hx('7a3128'),
  mat_teal: hx('1d595c'),
  net: hx('24544c'),
  net_dark: hx('1b403a'),
  cork: hx('d9a968'),
  float_teal: hx('48bdb2'),
  float_amber: hx('c4722b'),
  ring_cream: hx('eee0c2'),
  chalk: hx('f5efe0'),
  ink: hx('3d2e1e'),
  rope: hx('4a3c28'), // wet, darkened salt-soaked hemp
  stain: hx('1c1b18'),
  claw: hx('100906'),
  weird_rose: hx('b83a5e'),
  weird_belly: hx('d9e048'),
  weird_eye: hx('f7f56c'),
  tentacle: hx('635068'),
  tentacle_cup: hx('c4b0a8'),
  bone: hx('e6dcc0'),
  // Palette for approved Concept A/B/C strange fish
  angler_teal: hx('2c6c80'),
  angler_deep: hx('1d4b5c'),
  eel_violet: hx('5c4e75'),
  eel_seafoam: hx('8ab096'),
  eel_fin: hx('c4d4c6'),
  cod_coral: hx('cf6342'),
  cod_deep: hx('9e4028'),
  crab_bone: hx('dfd0b0'),
  glow: PAL.glow,
};

const DECK_Z = 0.56;
const FRONT_Y = 3.85; // Three.js z = -3.85 -> Sculta y = +3.85

// Convert Three.js world (tx, ty, tz) -> Sculta Z-up (tx, -tz, ty)
const w = (tx, ty, tz) => [tx, -tz, ty];

// Rotate local offset (lx, ly, lz) in Three.js horizontal yaw -> Sculta Z-up (x, y, z)
function localW(originT, yaw, [lx, ly, lz]) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return w(originT[0] + lx * c + lz * s, originT[1] + ly, originT[2] - lx * s + lz * c);
}

function shift(pt, origin) {
  return [pt[0] - origin[0], pt[1] - origin[1], pt[2] - origin[2]];
}

function addCrate(p, width, height, depth, baseT, yaw = 0, origin = [0, 0, 0]) {
  const lp = (lx, ly, lz) => shift(localW(baseT, yaw, [lx, ly, lz]), origin);
  p.box(C.oak_core, lp(0, height * 0.5, 0), [width - 0.03, depth - 0.03, height - 0.03], {
    rot: [0, 0, yaw],
    jit: 0.04,
  });
  const slats = Math.max(2, Math.round(height / 0.17));
  const slatH = (height - 0.09) / slats - 0.016;
  for (let i = 0; i < slats; i++) {
    const sy = 0.065 + i * ((height - 0.1) / slats) + slatH * 0.35;
    p.box(C.oak_slat, lp(0, sy, depth * 0.5 - 0.01), [width - 0.06, 0.03, slatH], {
      rot: [0, 0, yaw],
      jit: 0.06,
    });
    p.box(C.oak_slat, lp(0, sy, -(depth * 0.5 - 0.01)), [width - 0.06, 0.03, slatH], {
      rot: [0, 0, yaw],
      jit: 0.06,
    });
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      p.box(
        C.oak_trim,
        lp(sx * (width * 0.5 - 0.025), height * 0.5, sz * (depth * 0.5 - 0.025)),
        [0.056, 0.056, height],
        { rot: [0, 0, yaw], jit: 0.04 },
      );
    }
  }
  for (const sy of [0.028, height - 0.028]) {
    p.box(C.oak_trim, lp(0, sy, depth * 0.5 - 0.016), [width, 0.05, 0.054], { rot: [0, 0, yaw], jit: 0.04 });
    p.box(C.oak_trim, lp(0, sy, -(depth * 0.5 - 0.016)), [width, 0.05, 0.054], {
      rot: [0, 0, yaw],
      jit: 0.04,
    });
  }
  const dLen = Math.hypot(width - 0.12, height - 0.12);
  const dAng = Math.atan2(height - 0.12, width - 0.12);
  p.box(C.oak_trim, lp(0, height * 0.5, depth * 0.5 - 0.004), [dLen, 0.038, 0.046], {
    rot: [0, -dAng, yaw],
    jit: 0.04,
  });
}

function addGasLamp(p, baseT, scale = 1.0, { bail = true, origin = [0, 0, 0] } = {}) {
  const lp = (lx, ly, lz) =>
    shift(w(baseT[0] + lx * scale, baseT[1] + ly * scale, baseT[2] + lz * scale), origin);
  p.cyl(C.brass, lp(0, 0.035, 0), 0.115 * scale, 0.085 * scale, 0.075 * scale, { seg: 8, jit: 0.04 });
  p.cyl(C.brass, lp(0, 0.095, 0), 0.082 * scale, 0.062 * scale, 0.06 * scale, { seg: 8, jit: 0.04 });
  p.cyl(C.glow, lp(0, 0.2, 0), 0.052 * scale, 0.056 * scale, 0.18 * scale, {
    seg: 8,
    mat: 'glow',
    jit: 0,
  });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    p.cyl(
      C.iron_navy,
      lp(Math.cos(a) * 0.072, 0.2, Math.sin(a) * 0.072),
      0.009 * scale,
      0.009 * scale,
      0.22 * scale,
      { seg: 5, jit: 0 },
    );
  }
  p.ring(C.iron_navy, lp(0, 0.2, 0), 0.075 * scale, 0.011 * scale, { seg: 10, tseg: 4, jit: 0 });
  p.cyl(C.brass, lp(0, 0.315, 0), 0.11 * scale, 0.042 * scale, 0.07 * scale, { seg: 8, jit: 0.04 });
  p.cyl(C.iron_navy, lp(0, 0.37, 0), 0.04 * scale, 0.032 * scale, 0.058 * scale, { seg: 7, jit: 0.03 });
  if (bail) {
    for (const s of [-1, 1]) {
      p.cyl(C.iron_navy, lp(s * 0.082, 0.345, 0), 0.008 * scale, 0.008 * scale, 0.1 * scale, {
        seg: 4,
        rot: [0, s * 0.2, 0],
        jit: 0,
      });
    }
    p.cyl(C.iron_navy, lp(0, 0.398, 0), 0.008 * scale, 0.008 * scale, 0.155 * scale, {
      seg: 4,
      rot: [0, Math.PI / 2, 0],
      jit: 0,
    });
  }
  return w(baseT[0], baseT[1] + 0.21 * scale, baseT[2]);
}

function addTrap(p, baseT, yaw = 0, width = 0.72, height = 0.34, depth = 0.48) {
  const lp = (lx, ly, lz) => localW(baseT, yaw, [lx, ly, lz]);
  p.box(C.net, lp(0, height * 0.5, 0), [width - 0.08, depth - 0.08, height - 0.06], {
    rot: [0, 0, yaw],
    jit: 0.05,
  });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      p.box(
        C.oak_trim,
        lp(sx * (width * 0.5 - 0.018), height * 0.5, sz * (depth * 0.5 - 0.018)),
        [0.04, 0.04, height],
        { rot: [0, 0, yaw], jit: 0.04 },
      );
    }
  }
  for (let i = 0; i < 3; i++) {
    const sy = 0.08 + i * ((height - 0.14) / 2);
    p.box(C.oak_slat, lp(0, sy, depth * 0.5 - 0.01), [width, 0.028, 0.036], { rot: [0, 0, yaw], jit: 0.06 });
    p.box(C.oak_slat, lp(0, sy, -(depth * 0.5 - 0.01)), [width, 0.028, 0.036], {
      rot: [0, 0, yaw],
      jit: 0.06,
    });
  }
  p.archRoof('timber', lp(0, height * 0.58, 0), depth * 0.44, width, {
    seg: 5,
    thick: 0.03,
    overhang: 0.02,
    sag: 0.01,
  });
  p.ring(C.oak_trim, lp(width * 0.5 - 0.01, height * 0.46, 0), 0.084, 0.016, {
    seg: 8,
    tseg: 4,
    rot: [0, Math.PI / 2, yaw],
    jit: 0.04,
  });
}

function addCurvedTentacleArm(p, color, cupColor, spine, radii, { n = 10, cups = false, sp }) {
  // Smooth continuous tapering Z-lofted trunk (zero cylinder stepping!) for the rising arch
  const fmt = (v) => (Math.abs(v) < 1e-9 ? '0' : Number(v.toFixed(5)).toString());
  const rings = spine
    .map((pt, idx) => {
      const s = sp(pt);
      const r = radii[idx];
      const poly = Array.from({ length: n }, (_, k) => {
        const a = (2 * Math.PI * k) / n;
        // Slight organic oval taper facing the camera
        return `(${fmt(s[0] + r * Math.cos(a))},${fmt(s[1] + r * 0.86 * Math.sin(a))})`;
      }).join(',');
      return `(${fmt(s[2])},[${poly}])`;
    })
    .join(',');
  p._add(`loft([${rings}])`, { color, jit: 0.025 });
  if (cups) {
    // Clear row of paler oval sucker cups with subtle recessed dark dimples along the camera-facing inner curve
    for (let i = 1; i < spine.length - 1; i++) {
      const s = sp(spine[i]);
      const r = radii[i];
      const cx = s[0] - r * 0.16;
      const cy = s[1] - r * 0.8;
      p.sphere(cupColor, [cx, cy, s[2]], r * 0.36, {
        scale: [1.0, 0.44, 0.92],
        subdiv: 1,
        jit: 0.01,
      });
      p.sphere(color, [cx, cy - r * 0.12, s[2]], r * 0.16, {
        scale: [0.95, 0.3, 0.9],
        subdiv: 1,
        jit: 0,
      });
    }
  }
}

function addTentacle(p, baseT, origin = [0, 0, 0]) {
  // Single unmistakable living tentacle: thick base tapering smoothly to ONE curled tip, clear of rope & bollard!
  const sp = (pt) => shift(pt, origin);
  const bx = baseT[0];
  const by = -baseT[2] - 0.04;
  // Base anchored behind the knee-wall rail (0.98), full thick tentacle + suckers + curl rising cleanly into window (1.10..1.90)!
  const trunk = [
    [bx, by, 0.96],
    [bx + 0.02, by - 0.02, 1.14],
    [bx + 0.02, by - 0.06, 1.32],
    [bx - 0.02, by - 0.1, 1.5],
    [bx - 0.09, by - 0.13, 1.65],
    [bx - 0.18, by - 0.14, 1.77],
    [bx - 0.28, by - 0.13, 1.85],
    [bx - 0.36, by - 0.11, 1.88],
  ];
  const tRadii = [0.105, 0.092, 0.08, 0.068, 0.056, 0.045, 0.036, 0.028];
  addCurvedTentacleArm(p, C.tentacle, C.tentacle_cup, trunk, tRadii, { n: 12, cups: true, sp });
  // Smooth continuous rounded spiral hook tip continuing exact trunk tangent (zero facets, zero second root!)
  const tipArc = [
    [bx - 0.36, by - 0.11, 1.88],
    [bx - 0.425, by - 0.094, 1.886],
    [bx - 0.48, by - 0.076, 1.864],
    [bx - 0.514, by - 0.062, 1.82],
    [bx - 0.522, by - 0.056, 1.765],
    [bx - 0.502, by - 0.056, 1.71],
    [bx - 0.46, by - 0.062, 1.676],
    [bx - 0.408, by - 0.072, 1.67],
    [bx - 0.368, by - 0.082, 1.692],
  ];
  const tipR = [0.028, 0.024, 0.0205, 0.017, 0.014, 0.0115, 0.0092, 0.0072, 0.005];
  for (let i = 0; i < tipArc.length - 1; i++) {
    p.sphere(C.tentacle, sp(tipArc[i]), tipR[i], { subdiv: 1, jit: 0 });
    p.cylBetween(C.tentacle, sp(tipArc[i]), sp(tipArc[i + 1]), tipR[i], tipR[i + 1], { seg: 12, jit: 0 });
  }
  p.sphere(C.tentacle, sp(tipArc[tipArc.length - 1]), tipR[tipR.length - 1], { subdiv: 1, jit: 0 });
  // Two subtle smaller suckers along the outer curl underside
  for (const idx of [1, 3]) {
    const s = sp(tipArc[idx]);
    const r = tipR[idx];
    p.sphere(C.tentacle_cup, [s[0] + r * 0.14, s[1] - r * 0.72, s[2] - r * 0.25], r * 0.38, {
      scale: [0.95, 0.48, 0.95],
      subdiv: 1,
      jit: 0,
    });
  }
}

function addBarrel(p, tx, tz, scale = 1.0) {
  p.cyl(C.oak_core, w(tx, DECK_Z + 0.17 * scale, tz), 0.215 * scale, 0.255 * scale, 0.34 * scale, {
    seg: 9,
    jit: 0.05,
  });
  p.cyl(C.oak_core, w(tx, DECK_Z + 0.51 * scale, tz), 0.255 * scale, 0.215 * scale, 0.34 * scale, {
    seg: 9,
    jit: 0.05,
  });
  for (const [hy, hr] of [
    [0.14, 0.242],
    [0.34, 0.258],
    [0.56, 0.236],
  ]) {
    p.ring(C.iron_navy, w(tx, DECK_Z + hy * scale, tz), hr * scale, 0.014 * scale, {
      seg: 10,
      tseg: 4,
      jit: 0.02,
    });
  }
}

function buildShell() {
  const p = new Piece('dock_shell', 101);
  const planks = [C.plank_a, C.plank_b, C.plank_c];

  // 1. Timber Deck, Stringers, Bull-Rail Curb & Pilings
  const dockL = -3.7;
  const dockR = 3.6;
  const dockW = dockR - dockL;
  const dockCx = (dockL + dockR) * 0.5;
  const backZ = 1.65;
  const frontZ = -FRONT_Y;
  const dockD = backZ - frontZ;
  const nPlanks = 20;
  const gap = 0.024;
  const pD = (dockD - gap * (nPlanks - 1)) / nPlanks;
  const pT = 0.095;

  for (const sx of [-3.2, -1.6, 0, 1.6, 3.1]) {
    p.box(C.timber_dark, w(sx, DECK_Z - pT - 0.11, (frontZ + backZ) * 0.5), [0.22, dockD - 0.08, 0.24], {
      jit: 0.04,
    });
  }
  for (let i = 0; i < nPlanks; i++) {
    const pz = frontZ + pD * 0.5 + i * (pD + gap);
    p.box(
      planks[i % planks.length],
      w(dockCx + p.uniform(-0.04, 0.04), DECK_Z - pT * 0.5 + p.uniform(-0.015, 0.015), pz),
      [dockW + p.uniform(-0.1, 0.12), pD, pT],
      { rot: [p.uniform(-0.01, 0.01), p.uniform(-0.008, 0.008), p.uniform(-0.012, 0.012)], jit: 0.08 },
    );
  }
  p.box(C.timber_dark, w(dockCx, DECK_Z + 0.05, frontZ + 0.11), [dockW - 0.18, 0.18, 0.11], { jit: 0.05 });

  for (const pz of [frontZ + 0.22, -1.35, 0.95]) {
    for (const px of [-3.4, -1.72, 0, 1.72, 3.35]) {
      p.piling(px, -pz, DECK_Z - 0.14, 0.155);
    }
  }

  // 2. Open-Fronted Sea-Teal Foreman's Hut (slightly crooked timber!)
  const lx = -1.58;
  const rx = 2.62;
  const fz = -3.48;
  const bz = 0.35;
  const eaveY = 3.14;
  const postH = eaveY - DECK_Z + 0.3;
  for (const [px, pz] of [
    [lx, fz],
    [rx, fz],
    [lx, bz],
    [rx, bz],
  ]) {
    p.box(C.timber_dark, w(px, DECK_Z + postH * 0.5 - 0.02, pz), [0.185, 0.185, postH], {
      lean: 0.032,
      jit: 0.07,
    });
  }
  p.box(C.timber_dark, w((lx + rx) * 0.5, eaveY + 0.06, fz), [rx - lx + 0.58, 0.19, 0.2], {
    rot: [0, 0.006, 0],
    jit: 0.05,
  });
  p.box(C.timber_dark, w(rx, eaveY + 0.12, (fz + bz) * 0.5), [0.17, bz - fz + 0.26, 0.19], { jit: 0.05 });
  p.box(C.timber_dark, w(lx, eaveY + 0.12, (fz + bz) * 0.5), [0.17, bz - fz + 0.26, 0.19], { jit: 0.05 });
  p.box(C.timber_dark, w(lx + 0.32, eaveY - 0.26, fz), [0.76, 0.1, 0.1], {
    rot: [0, -Math.PI * 0.25, 0],
    jit: 0.04,
  });
  p.box(C.timber_dark, w(rx - 0.32, eaveY - 0.26, fz), [0.76, 0.1, 0.1], {
    rot: [0, Math.PI * 0.25, 0],
    jit: 0.04,
  });

  // Pitched overhanging oxblood-rust roof + warm timber underside + exposed rafters
  const roofPitch = 0.22;
  const roofCz = (fz + bz) * 0.5 - 0.28;
  const roofCy = eaveY + 0.54;
  const roofD = bz - fz + 1.48;
  const roofW = rx - lx + 1.16;
  p.box(C.oak_core, w((lx + rx) * 0.5, roofCy - 0.07, roofCz), [roofW - 0.06, roofD - 0.06, 0.07], {
    rot: [-roofPitch, 0, 0],
    jit: 0.05,
  });
  p.box(C.roof_rust, w((lx + rx) * 0.5, roofCy + 0.01, roofCz), [roofW, roofD, 0.08], {
    rot: [-roofPitch, 0, 0],
    jit: 0.08,
  });
  for (let i = 0; i < 6; i++) {
    const rpx = lx - 0.1 + i * ((rx - lx + 0.2) / 5);
    p.box(C.oak_slat, w(rpx, roofCy - 0.15 + p.uniform(-0.015, 0.015), roofCz), [0.09, roofD - 0.1, 0.13], {
      rot: [-roofPitch + p.uniform(-0.018, 0.018), p.uniform(-0.02, 0.02), 0],
      jit: 0.07,
    });
  }
  p.box(C.iron_navy, w((lx + rx) * 0.5, eaveY - 0.07, fz - 0.72), [roofW + 0.06, 0.06, 0.15], { jit: 0.03 });

  // Muted sea-teal painted right wall, front-right return wing & low front wainscot knee-wall
  const teals = [C.teal_a, C.teal_b, C.teal_c];
  const wBoards = 16;
  const wLen = bz - fz - 0.12;
  const bD = wLen / wBoards;
  for (let i = 0; i < wBoards; i++) {
    const wz = fz + 0.06 + bD * 0.5 + i * bD;
    p.box(
      teals[i % teals.length],
      w(rx + 0.06 + p.uniform(-0.008, 0.008), DECK_Z + (eaveY - DECK_Z + 0.08) * 0.5, wz),
      [0.075, bD - 0.012, eaveY - DECK_Z + 0.08],
      { rot: [p.uniform(-0.016, 0.016), p.uniform(-0.018, 0.018), 0], jit: 0.09 },
    );
  }
  const wingW = 1.48;
  const wingBoards = 9;
  const wbW = wingW / wingBoards;
  for (let i = 0; i < wingBoards; i++) {
    const wx = rx - 0.06 - wbW * 0.5 - i * wbW;
    p.box(
      teals[(i + 1) % teals.length],
      w(wx, DECK_Z + (eaveY - DECK_Z + 0.02) * 0.5, fz - 0.04 + p.uniform(-0.008, 0.008)),
      [wbW - 0.012, 0.075, eaveY - DECK_Z + 0.02],
      { rot: [0, p.uniform(-0.022, 0.022), 0], jit: 0.09 },
    );
  }
  // Subtle damp rot base stays on old wharf wall
  p.box(C.stain, w(rx + 0.022, DECK_Z + 0.16, -2.05), [0.02, 1.9, 0.34], { jit: 0.06 });
  p.box(C.stain, w(1.86, DECK_Z + 0.14, fz - 0.01), [1.32, 0.02, 0.3], { jit: 0.06 });
  const knW = 3.12;
  const knBoards = 14;
  const kbW = knW / knBoards;
  for (let i = 0; i < knBoards; i++) {
    const wx = lx + 0.06 + kbW * 0.5 + i * kbW;
    p.box(teals[i % teals.length], w(wx, DECK_Z + 0.26, fz - 0.02), [kbW - 0.012, 0.07, 0.54], {
      rot: [0, p.uniform(-0.028, 0.028), 0],
      jit: 0.09,
    });
  }
  p.box(C.timber_dark, w(lx + 0.06 + knW * 0.5, DECK_Z + 0.54, fz - 0.02), [knW + 0.16, 0.13, 0.06], {
    jit: 0.04,
  });

  // Iron coat peg bolted cleanly INTO the front-right return wing right beside the notice board
  const hookT = [2.42, 2.16, -3.38];
  p.box(C.iron_navy, w(hookT[0], hookT[1], fz - 0.01), [0.11, 0.08, 0.13], { jit: 0.02 });
  p.cyl(C.iron_navy, w(hookT[0], hookT[1] + 0.015, hookT[2] - 0.04), 0.015, 0.015, 0.14, {
    seg: 5,
    rot: [Math.PI / 2, 0, 0],
    jit: 0,
  });

  // Red/cream life-preserver ring bolted to outer left face of left hut post
  const lrT = [lx - 0.28, DECK_Z + 1.24, fz - 0.06];
  p.ring(C.ring_cream, w(...lrT), 0.23, 0.068, { seg: 12, tseg: 5, rot: [Math.PI / 2, 0, 0], jit: 0.03 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    p.box(
      C.crimson,
      w(lrT[0] + Math.cos(a) * 0.23, lrT[1] + Math.sin(a) * 0.23, lrT[2]),
      [0.145, 0.145, 0.11],
      {
        rot: [0, a, 0],
        jit: 0.04,
      },
    );
  }
  p.box(C.iron_navy, w(lx - 0.12, lrT[1] + 0.2, lrT[2]), [0.18, 0.05, 0.05], { jit: 0 });

  // 3. Left Wharf Outside Hut: Bollard, Wharf Lamp, Traps, Barrel, Oar, Bucket, Stool
  const bT = [-2.08, DECK_Z, -3.56];
  p.cyl(C.timber_dark, w(bT[0], DECK_Z + 0.22, bT[2]), 0.135, 0.115, 0.45, { seg: 8, jit: 0.04 });
  p.cyl(C.iron_navy, w(bT[0], DECK_Z + 0.45, bT[2]), 0.125, 0.15, 0.08, { seg: 8, jit: 0.03 });
  p.cyl(C.iron_navy, w(bT[0], DECK_Z + 0.34, bT[2]), 0.022, 0.022, 0.35, {
    seg: 5,
    rot: [0, Math.PI / 2, 0],
    jit: 0,
  });
  p.ring(C.rope, w(bT[0], DECK_Z + 0.3, bT[2]), 0.132, 0.028, { seg: 10, tseg: 4, jit: 0.05 });

  for (let i = 0; i < 3; i++) {
    p.ring(C.rope, w(-2.42, DECK_Z + 0.026 + i * 0.02, -3.14), 0.17 - i * 0.032, 0.025, {
      seg: 12,
      tseg: 4,
      jit: 0.05,
    });
  }
  p.cyl(C.crimson, w(-1.94, DECK_Z + 0.1, -3.12), 0.094, 0.094, 0.21, { seg: 8, jit: 0.04 });
  p.ring(C.iron_navy, w(-1.94, DECK_Z + 0.205, -3.12), 0.094, 0.01, { seg: 10, tseg: 4, jit: 0 });

  const wpX = -3.02;
  const wpZ = -3.48;
  p.box(C.timber_dark, w(wpX, DECK_Z + 1.04, wpZ), [0.135, 0.135, 2.1], { lean: 0.012, jit: 0.05 });
  p.box(C.iron_navy, w(wpX + 0.25, DECK_Z + 2.0, wpZ), [0.58, 0.075, 0.075], { jit: 0.03 });
  p.box(C.iron_navy, w(wpX + 0.16, DECK_Z + 1.82, wpZ), [0.42, 0.05, 0.05], {
    rot: [0, -Math.PI * 0.26, 0],
    jit: 0.03,
  });
  const lampWharf = addGasLamp(p, [wpX + 0.5, DECK_Z + 1.62, wpZ], 1.08, { bail: false });

  addTrap(p, [-2.88, DECK_Z, -2.68], 0.28, 0.72, 0.34, 0.48);
  addTrap(p, [-2.9, DECK_Z + 0.34, -2.66], -0.18, 0.64, 0.3, 0.42);
  addBarrel(p, -3.28, -1.96, 1.0);
  // Leaning oar tucked beside the left crab traps/barrel so the life ring & canister read clean!
  p.cyl(C.oak_slat, w(-2.62, DECK_Z + 0.68, -2.42), 0.028, 0.024, 1.44, {
    seg: 6,
    rot: [0.1, 0.22, 0.16],
    jit: 0.04,
  });
  p.box(C.crimson, w(-2.72, DECK_Z + 0.22, -2.38), [0.145, 0.028, 0.48], {
    rot: [0.1, 0.22, 0.16],
    jit: 0.04,
  });

  // Tuck bucket & stool to the LEFT of the desk (clean separation on desktop too!)
  const bkT = [-1.34, DECK_Z, -3.04];
  p.cyl(C.oak_core, w(bkT[0], DECK_Z + 0.13, bkT[2]), 0.115, 0.145, 0.26, { seg: 8, jit: 0.04 });
  p.ring(C.iron_navy, w(bkT[0], DECK_Z + 0.22, bkT[2]), 0.14, 0.011, { seg: 10, tseg: 4, jit: 0 });
  const stT = [-0.94, DECK_Z, -2.38];
  p.cyl(C.oak_slat, w(stT[0], DECK_Z + 0.43, stT[2]), 0.175, 0.175, 0.046, { seg: 8, jit: 0.04 });
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 + 0.4;
    p.cyl(
      C.oak_trim,
      w(stT[0] + Math.cos(a) * 0.105, DECK_Z + 0.215, stT[2] + Math.sin(a) * 0.105),
      0.018,
      0.024,
      0.44,
      { seg: 5, rot: [-Math.sin(a) * 0.12, Math.cos(a) * 0.12, 0], jit: 0.04 },
    );
  }
  // Small woven oxblood-and-teal deck mat grounding the compact rearranged desk + haul box
  p.box(C.mat_red, w(-0.08, DECK_Z + 0.008, -2.06), [1.28, 0.56, 0.022], { rot: [0, 0, 0.02], jit: 0.04 });
  p.box(C.mat_teal, w(-0.08, DECK_Z + 0.012, -2.06), [1.04, 0.36, 0.022], { rot: [0, 0, 0.02], jit: 0.04 });

  addCrate(p, 0.44, 0.34, 0.38, [2.22, DECK_Z, -2.02], -0.42);
  p.sphere(C.float_teal, w(2.18, DECK_Z + 0.43, -2.04), 0.105, { subdiv: 1, jit: 0.03 });
  p.ring(C.rope, w(2.18, DECK_Z + 0.43, -2.04), 0.108, 0.011, {
    seg: 10,
    tseg: 4,
    rot: [Math.PI / 2, 0, 0],
    jit: 0.04,
  });
  addBarrel(p, 2.34, -1.32, 0.88);
  // Tentacle & ichor stain live on separate hidden-by-default pieces (`dock_tentacle`, `dock_ichor`).

  p.anchor('bollard_tie', w(-2.08, DECK_Z + 0.34, -3.56));
  p.anchor('lamp_wharf', lampWharf);
  p.anchor('coat_hook', w(...hookT));
  return p;
}

function buildDesk() {
  // Compact foreman's desk tucked left so desk + haul box + wrong fish + glass jar ALL fit on 390x844!
  const origin = w(0, DECK_Z, 0);
  const p = new Piece('dock_station_desk', 202);
  p.origin = origin;
  const deskT = [-0.36, DECK_Z, -2.74];
  const yaw = 0.04;
  const dp = (lx, ly, lz) => shift(localW(deskT, yaw, [lx, ly, lz]), origin);

  addCrate(p, 0.42, 0.66, 0.58, [-0.62, DECK_Z, -2.72], yaw + 0.04, origin);
  addCrate(p, 0.42, 0.66, 0.58, [-0.08, DECK_Z, -2.76], yaw - 0.05, origin);
  p.box(C.oak_trim, dp(0, 0.58, -0.02), [0.62, 0.14, 0.08], { rot: [0, 0, yaw], jit: 0.03 });

  const slabY = 0.69;
  for (let i = 0; i < 3; i++) {
    p.box(i === 1 ? C.oak_slat : C.oak_core, dp(0, slabY, -0.22 + i * 0.22), [1.14, 0.22, 0.06], {
      rot: [0, 0, yaw],
      jit: 0.06,
    });
  }
  const bRot = [0.22, 0, yaw - 0.04];
  p.box(C.leather, dp(0.02, slabY + 0.05, 0.04), [0.54, 0.39, 0.03], { rot: bRot, jit: 0.04 });
  for (const s of [-1, 1]) {
    const pRot = [0.22, -s * 0.06, yaw - 0.04];
    const px = 0.02 + s * 0.128;
    p.box(C.cream, dp(px, slabY + 0.072, 0.04), [0.24, 0.35, 0.028], {
      rot: pRot,
      jit: 0.02,
    });
    const lineSpecs = [
      [-0.088, 0.16],
      [-0.022, 0.18],
      [0.044, 0.15],
      [0.108, 0.11],
    ];
    for (const [lz, lw] of lineSpecs) {
      const ly = slabY + 0.082 - lz * Math.sin(0.22);
      const lxOff = -(0.18 - lw) * 0.5 * 0.3;
      p.box(C.ink, dp(px + lxOff, ly, 0.04 + lz), [lw, 0.011, 0.016], {
        rot: pRot,
        jit: 0,
      });
    }
  }

  // Crimson coffee mug clearly separated forward-left of the glass specimen jar
  const mugT = [deskT[0] + 0.34, DECK_Z + slabY + 0.08, deskT[2] + 0.21];
  p.cyl(C.crimson, shift(w(...mugT), origin), 0.044, 0.05, 0.098, { seg: 8, jit: 0.04 });
  p.cyl(C.timber_dark, shift(w(mugT[0], mugT[1] + 0.046, mugT[2]), origin), 0.04, 0.04, 0.012, {
    seg: 8,
    jit: 0,
  });
  p.ring(C.crimson, shift(w(mugT[0] + 0.044, mugT[1], mugT[2]), origin), 0.028, 0.01, {
    seg: 7,
    tseg: 4,
    rot: [Math.PI / 2, 0, 0],
    jit: 0.02,
  });

  // Brass plinth, lid, and 2 slender antique frame rods holding the transparent glass jar rendered live
  // in `dockWharf.ts` (glass shell + staring floating eyeball + coiled tentacles inside — never a mug!)
  const jarT = [deskT[0] + 0.38, DECK_Z + slabY + 0.032, deskT[2] - 0.11];
  const jarC = shift(w(...jarT), origin);
  p.cyl(C.brass, [jarC[0], jarC[1], jarC[2] + 0.012], 0.082, 0.082, 0.026, { seg: 10, jit: 0.02 });
  for (const s of [-1, 1]) {
    p.cyl(C.brass, [jarC[0] + s * 0.073, jarC[1], jarC[2] + 0.148], 0.007, 0.007, 0.28, {
      seg: 5,
      jit: 0,
    });
  }
  p.cyl(C.brass, [jarC[0], jarC[1], jarC[2] + 0.285], 0.068, 0.072, 0.03, { seg: 10, jit: 0.02 });
  p.cyl(C.timber_dark, [jarC[0], jarC[1], jarC[2] + 0.312], 0.058, 0.058, 0.026, { seg: 8, jit: 0.02 });

  p.cyl(C.parchment, dp(-0.28, slabY + 0.06, 0.22), 0.032, 0.032, 0.3, {
    seg: 8,
    rot: [0, Math.PI / 2, yaw + 0.36],
    jit: 0.03,
  });
  p.ring(C.rope, dp(-0.28, slabY + 0.06, 0.22), 0.034, 0.009, {
    seg: 8,
    tseg: 4,
    rot: [Math.PI / 2, 0, yaw + 0.36],
    jit: 0.03,
  });
  p.cyl(C.brass, dp(-0.26, slabY + 0.042, -0.18), 0.042, 0.04, 0.028, { seg: 8, jit: 0.03 });

  const lampDesk = addGasLamp(p, [deskT[0] - 0.38, DECK_Z + slabY + 0.026, deskT[2] - 0.02], 1.15, {
    bail: true,
    origin,
  });
  p.anchor('lamp_desk', shift(lampDesk, origin));
  p.anchor('mug_steam', shift(w(mugT[0], mugT[1] + 0.058, mugT[2]), origin));
  p.anchor('specimen_jar', shift(w(jarT[0], jarT[1] + 0.145, jarT[2]), origin));
  return p;
}

function buildHaul() {
  // Tucked right beside the compact desk & angled inward so the WHOLE box & wrong fish fit on 390x844!
  const origin = w(0, DECK_Z, 0);
  const p = new Piece('dock_station_haul', 303);
  p.origin = origin;
  const hT = [0.62, DECK_Z, -2.44];
  const yaw = -0.34;
  addCrate(p, 0.62, 0.36, 0.48, hT, yaw + 0.04, origin);

  const hp = (lx, ly, lz) => {
    const cx = Math.cos(0.3);
    const sx = Math.sin(0.3);
    return shift(
      localW([hT[0], DECK_Z + 0.37, hT[2]], yaw, [lx, ly * cx - lz * sx, ly * sx + lz * cx]),
      origin,
    );
  };
  const rot = [0.3, 0, yaw];
  const bw = 0.72;
  const bd = 0.54;
  const bh = 0.135;
  const wt = 0.036;
  p.box(C.ice_dark, hp(0, 0.048, 0), [bw - 0.04, bd - 0.04, 0.088], { rot, jit: 0.03 });
  // Chunky low-poly crushed-ice bed so the fish nestle into ice rather than flat blue cardboard
  const iceCols = [C.ice_dark, C.ice, C.ice_pale];
  const iceSpots = [
    [-0.24, -0.14, 0.13, 0.11, 0.068],
    [-0.08, -0.16, 0.14, 0.12, 0.064],
    [0.09, -0.14, 0.14, 0.11, 0.072],
    [0.24, -0.12, 0.12, 0.11, 0.062],
    [-0.26, 0.02, 0.12, 0.12, 0.066],
    [-0.1, 0.0, 0.15, 0.13, 0.056],
    [0.08, 0.01, 0.14, 0.12, 0.058],
    [0.24, 0.04, 0.12, 0.11, 0.068],
    [-0.22, 0.16, 0.12, 0.1, 0.058],
    [-0.04, 0.15, 0.14, 0.11, 0.054],
    [0.14, 0.16, 0.13, 0.11, 0.062],
    [0.26, 0.16, 0.1, 0.09, 0.058],
    [-0.02, -0.08, 0.1, 0.09, 0.064],
    [0.18, -0.05, 0.11, 0.09, 0.062],
  ];
  for (let i = 0; i < iceSpots.length; i++) {
    const [ix, iz, sw, sd, sh] = iceSpots[i];
    p.box(iceCols[i % iceCols.length], hp(ix, 0.072 + sh * 0.28, iz), [sw * 0.96, sd * 0.94, sh], {
      rot: [0.3 + p.uniform(-0.34, 0.34), p.uniform(-0.36, 0.36), yaw + p.uniform(-1.1, 1.1)],
      taper: 0.46,
      jit: 0.14,
    });
  }
  p.box(C.oak_slat, hp(0, (bh - 0.025) * 0.5, bd * 0.5 - wt * 0.5), [bw, wt, bh - 0.025], { rot, jit: 0.05 });
  p.box(C.oak_core, hp(0, (bh + 0.02) * 0.5, -(bd * 0.5 - wt * 0.5)), [bw, wt, bh + 0.02], {
    rot,
    jit: 0.05,
  });
  p.box(C.oak_slat, hp(-(bw * 0.5 - wt * 0.5), bh * 0.5, 0), [wt, bd - wt * 2, bh], { rot, jit: 0.05 });
  p.box(C.oak_slat, hp(bw * 0.5 - wt * 0.5, bh * 0.5, 0), [wt, bd - wt * 2, bh], { rot, jit: 0.05 });
  p.box(C.parchment, hp(-0.22, bh + 0.004, 0.14), [0.14, 0.18, 0.014], {
    rot: [0.34, 0, yaw - 0.28],
    jit: 0.02,
  });

  p.anchor('drip_origin', hp(0.22, 0.02, 0.28));
  return p;
}

function buildBoard() {
  const bo = [1.72, DECK_Z, -3.38];
  const origin = w(bo[0], DECK_Z + 0.98, bo[2]);
  const p = new Piece('dock_station_board', 404);
  p.origin = origin;
  const yaw = -0.12;
  const bp = (lx, ly, lz) => shift(localW(bo, yaw, [lx, ly, lz]), origin);

  p.box(C.oak_trim, bp(0, 1.38, 0.03), [0.88, 0.085, 0.8], { rot: [0, 0, yaw], jit: 0.05 });
  p.box(C.slate, bp(0, 1.38, 0.068), [0.76, 0.044, 0.66], { rot: [0, 0, yaw], jit: 0.03 });
  p.box(C.oak_trim, bp(0, 0.99, 0.095), [0.84, 0.09, 0.038], { rot: [0, 0, yaw], jit: 0.04 });
  p.cyl(C.chalk, bp(0.22, 1.018, 0.105), 0.012, 0.012, 0.084, {
    seg: 6,
    rot: [0, Math.PI / 2, yaw + 0.22],
    jit: 0,
  });
  p.box(C.iron_navy, bp(-0.47, 1.66, 0.04), [0.14, 0.036, 0.036], { rot: [0, 0, yaw], jit: 0.02 });
  p.bell(bp(-0.5, 1.66, 0.04), 0.072, 0.105);
  return p;
}

function buildCoat() {
  const hookT = [2.42, 2.16, -3.38];
  const p = new Piece('dock_coat', 505);
  p.origin = w(...hookT);
  p.cyl(C.mustard, [0, 0, -0.34], 0.15, 0.09, 0.64, { seg: 8, jit: 0.05 });
  p.sphere(C.mustard_dark, [0, 0, -0.04], 0.095, { scale: [1.0, 0.9, 0.85], jit: 0.04 });
  p.cyl(C.mustard_dark, [-0.08, -0.1, -0.28], 0.048, 0.038, 0.42, {
    seg: 6,
    rot: [0.18, -0.14, 0],
    jit: 0.04,
  });
  p.cyl(C.mustard_dark, [0.08, 0.1, -0.28], 0.048, 0.038, 0.42, { seg: 6, rot: [-0.18, 0.14, 0], jit: 0.04 });
  return p;
}

// Elliptical ring [y, z] CCW when viewed from +X (nose -> tail), with optional top/bottom asymmetry.
function fishRing(hTop, hBot, wHalf, cy = 0, cz = 0, n = 8) {
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    const sa = Math.sin(a);
    return [cy + (sa >= 0 ? hTop : hBot) * sa, cz + wHalf * Math.cos(a)];
  });
}

// Exact Sculta transform helper matching `| rot(deg(rx),0,0) | rot(0,0,deg(rz))`.
function fishXform(rx, rz, scale = 1) {
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const ca = Math.cos(rz);
  const sa = Math.sin(rz);
  return (x, y, z = 0) => {
    const x1 = x * scale;
    const y1 = (y * cx - z * sx) * scale;
    const z1 = (y * sx + z * cx) * scale;
    return [x1 * ca - y1 * sa, x1 * sa + y1 * ca, z1];
  };
}

// Lofted 3D solid along fish local +X axis, rotated by [rx, 0, rz] (matching p.extrude + fishXform!).
function addFishLoft(p, color, sections, { rx = 0.3, rz = 0, scale = 1, jit = 0.04 } = {}) {
  const fmt = (n) => (Math.abs(n) < 1e-9 ? '0' : Number(n.toFixed(5)).toString());
  const rings = sections
    .map(
      (s) =>
        `(${fmt(s.x * scale)},[${s.poly.map(([y, z]) => `(${fmt(y * scale)},${fmt(z * scale)})`).join(',')}])`,
    )
    .join(',');
  p._add(`loft([${rings}]) | rot(90,0,0) | rot(0,0,90)`, {
    color,
    jit,
    rot: [rx, 0, rz],
    center: [0, 0, 0],
  });
}

function buildFish(idx, lx, lz, ry, scale, bodyCol, bellyCol, finCol, dir = 1) {
  const hT = [0.62, DECK_Z, -2.44];
  const yaw = -0.34;
  const cx = Math.cos(0.3);
  const sx = Math.sin(0.3);
  const origin = localW([hT[0], DECK_Z + 0.37, hT[2]], yaw, [lx, 0.132 * cx - lz * sx, 0.132 * sx + lz * cx]);
  const p = new Piece(`dock_fish_${idx + 1}`, 600 + idx);
  p.origin = origin;
  const ang = yaw + ry;
  const rx = 0.3;
  const fRot = [rx, 0, ang];
  const fp = fishXform(rx, ang, scale);
  const dScale = (pts) => pts.map(([x, y]) => [x * dir * scale, y * scale]);
  const mapPts = (pts) => {
    const out = dScale(pts);
    return dir < 0 ? out.reverse() : out;
  };
  // Order loft sections strictly increasing along local X so normals point outward regardless of dir!
  const xs = [
    { x: 0.155, ht: 0.008, hb: 0.006, w: 0.007, cy: 0.002 },
    { x: 0.118, ht: 0.036, hb: 0.026, w: 0.025, cy: 0.004 },
    { x: 0.055, ht: 0.058, hb: 0.044, w: 0.036, cy: 0.004 },
    { x: -0.02, ht: 0.054, hb: 0.042, w: 0.032, cy: 0.002 },
    { x: -0.088, ht: 0.032, hb: 0.024, w: 0.019, cy: 0.0 },
    { x: -0.135, ht: 0.014, hb: 0.012, w: 0.009, cy: 0.0 },
  ];
  const bodySecs = (dir > 0 ? xs : [...xs].reverse().map((s) => ({ ...s, x: -s.x }))).map((s) => ({
    x: s.x,
    poly: fishRing(s.ht, s.hb, s.w, s.cy, 0, 8),
  }));
  addFishLoft(p, bodyCol, bodySecs, { rx, rz: ang, scale, jit: 0.04 });

  // Lighter rounded lower belly volume so the fish reads two-toned and sculptural, never a flat slab!
  const bxs = [
    { x: 0.11, ht: 0.006, hb: 0.024, w: 0.021, cy: -0.008 },
    { x: 0.045, ht: 0.008, hb: 0.043, w: 0.033, cy: -0.008 },
    { x: -0.035, ht: 0.006, hb: 0.038, w: 0.027, cy: -0.006 },
    { x: -0.09, ht: 0.004, hb: 0.021, w: 0.015, cy: -0.004 },
  ];
  const bellySecs = (dir > 0 ? bxs : [...bxs].reverse().map((s) => ({ ...s, x: -s.x }))).map((s) => ({
    x: s.x,
    poly: fishRing(s.ht, s.hb, s.w, s.cy, 0.005, 6),
  }));
  addFishLoft(p, bellyCol, bellySecs, { rx, rz: ang, scale, jit: 0.03 });

  // Forked tail fin rooted cleanly inside the pinched peduncle
  p.extrude(
    finCol,
    mapPts([
      [-0.115, 0.012],
      [-0.195, 0.058],
      [-0.162, 0.0],
      [-0.195, -0.056],
      [-0.115, -0.012],
    ]),
    -0.005 * scale,
    0.005 * scale,
    { rot: fRot, jit: 0.04 },
  );
  // Swept dorsal crest & tiny pelvic/pectoral fin flaring off the camera-facing flank
  p.extrude(
    finCol,
    mapPts([
      [0.055, 0.042],
      [0.012, 0.094],
      [-0.032, 0.08],
      [-0.068, 0.032],
    ]),
    -0.005 * scale,
    0.005 * scale,
    { rot: fRot, jit: 0.04 },
  );
  p.extrude(
    finCol,
    mapPts([
      [0.052, -0.004],
      [0.004, -0.046],
      [-0.028, -0.02],
      [0.014, 0.008],
    ]),
    0.028 * scale,
    0.035 * scale,
    { rot: fRot, jit: 0.03 },
  );
  // Subtle dark gill-cover curve behind head
  p.cylBetween(
    finCol,
    fp(0.062 * dir, 0.028, 0.031),
    fp(0.056 * dir, -0.02, 0.031),
    0.006 * scale,
    0.005 * scale,
    {
      seg: 5,
      jit: 0,
    },
  );
  // Glossy dark eye with pale rim perched on upper head flank
  p.sphere(C.belly_cream, fp(0.098 * dir, 0.016, 0.021), 0.014 * scale, { subdiv: 1, jit: 0 });
  p.sphere(C.slate, fp(0.098 * dir, 0.016, 0.029), 0.009 * scale, { subdiv: 1, jit: 0 });
  return p;
}

function buildSlip(idx, nx, ny, nw, nh, rz, color) {
  const bo = [1.72, DECK_Z, -3.38];
  const yaw = -0.12;
  const origin = localW(bo, yaw, [nx, ny, 0.092]);
  const p = new Piece(`dock_slip_${idx + 1}`, 700 + idx);
  p.origin = origin;
  p.box(color, [0, 0, 0], [nw, 0.012, nh], { rot: [0, rz, yaw], jit: 0.02 });
  p.cyl(C.brass, shift(localW(bo, yaw, [nx, ny + nh * 0.4, 0.098]), origin), 0.013, 0.013, 0.022, {
    seg: 6,
    rot: [Math.PI / 2, 0, yaw],
    jit: 0.02,
  });
  return p;
}

function buildStack(idx) {
  const deskT = [-0.36, DECK_Z, -2.74];
  const yaw = 0.04;
  const sy = 0.69 + 0.038 + idx * 0.014;
  const p = new Piece(`dock_stack_${idx + 1}`, 800 + idx);
  p.origin = localW(deskT, yaw, [0.46, sy, 0.08]);
  p.box(idx % 2 ? C.parchment : C.cream, [0, 0, 0], [0.18, 0.23, 0.013], {
    rot: [0, 0, yaw - 0.18 + idx * 0.12],
    jit: 0.03,
  });
  return p;
}

function buildStrangeTentacle() {
  // Positioned right behind the front knee-wall rail in the open bay water gap (visible on 390x844 center & 1440!)
  const origin = w(0.62, 0.96, -3.62);
  const p = new Piece('dock_tentacle', 903);
  p.origin = origin;
  addTentacle(p, [0.62, 0.96, -3.62], origin);
  return p;
}

function buildStrangeIchor() {
  const origin = w(0.72, DECK_Z, -2.38);
  const p = new Piece('dock_ichor', 904);
  p.origin = origin;
  p.box(C.stain, [0, 0, 0.008], [0.82, 0.64, 0.016], { rot: [0, 0, -0.34], jit: 0.05 });
  return p;
}

function buildStrangeFishA(lx, lz, ry, scale) {
  // Concept A — Lantern-Jaw Angler: plump 3D lofted ocean-teal body & bulbous brow tapering to forked tail,
  // pale cream belly & flaring gill cheek, gaping dark cavernous maw with sharp inward ivory fangs,
  // mismatched glowing slit eyes in brow sockets, spiky pale fin, and high-arcing crooked lure!
  const hT = [0.62, DECK_Z, -2.44];
  const yaw = -0.34;
  const cx = Math.cos(0.3);
  const sx = Math.sin(0.3);
  const origin = localW([hT[0], DECK_Z + 0.37, hT[2]], yaw, [lx, 0.148 * cx - lz * sx, 0.148 * sx + lz * cx]);
  const p = new Piece('dock_fish_strange_a', 611);
  p.origin = origin;
  const ang = yaw + ry;
  const rx = 0.3;
  const fRot = [rx, 0, ang];
  const fp = fishXform(rx, ang, scale);
  const sc = (pts) => pts.map(([x, y]) => [x * scale, y * scale]);

  // Plump bulbous head & cranium lofted along X tapering down to a narrow tail peduncle
  addFishLoft(
    p,
    C.angler_teal,
    [
      { x: 0.135, poly: fishRing(0.022, 0.008, 0.032, 0.018, 0, 8) },
      { x: 0.095, poly: fishRing(0.056, 0.022, 0.052, 0.016, 0, 8) },
      { x: 0.03, poly: fishRing(0.074, 0.048, 0.056, 0.01, 0, 8) },
      { x: -0.04, poly: fishRing(0.058, 0.044, 0.042, 0.004, 0, 8) },
      { x: -0.1, poly: fishRing(0.032, 0.026, 0.022, 0.0, 0, 8) },
      { x: -0.148, poly: fishRing(0.014, 0.012, 0.01, 0.0, 0, 8) },
    ],
    { rx, rz: ang, scale, jit: 0.04 },
  );
  // Sculpted curved upturned angler mandible colored to match the fish body (hinged out of cheek, zero beige brick!)
  addFishLoft(
    p,
    C.angler_teal,
    [
      { x: 0.17, poly: fishRing(0.011, 0.012, 0.018, -0.026, 0, 8) },
      { x: 0.132, poly: fishRing(0.012, 0.015, 0.028, -0.048, 0, 8) },
      { x: 0.078, poly: fishRing(0.013, 0.018, 0.038, -0.056, 0, 8) },
      { x: 0.022, poly: fishRing(0.017, 0.022, 0.042, -0.044, 0, 8) },
      { x: -0.032, poly: fishRing(0.019, 0.022, 0.036, -0.028, 0, 8) },
    ],
    { rx, rz: ang, scale, jit: 0.03 },
  );
  // Subtle dark-teal jaw shadow rim along underside chin
  addFishLoft(
    p,
    C.angler_deep,
    [
      { x: 0.156, poly: fishRing(0.005, 0.009, 0.016, -0.039, 0.003, 6) },
      { x: 0.092, poly: fishRing(0.006, 0.013, 0.032, -0.062, 0.004, 6) },
      { x: 0.025, poly: fishRing(0.008, 0.015, 0.034, -0.052, 0.004, 6) },
    ],
    { rx, rz: ang, scale, jit: 0.02 },
  );
  // Dark cavernous open throat tucked strictly inside upper snout and curved teal jaw
  addFishLoft(
    p,
    C.claw,
    [
      { x: 0.142, poly: fishRing(0.014, 0.016, 0.02, -0.016, 0, 6) },
      { x: 0.088, poly: fishRing(0.02, 0.024, 0.032, -0.02, 0, 6) },
      { x: 0.034, poly: fishRing(0.016, 0.018, 0.028, -0.016, 0, 6) },
    ],
    { rx, rz: ang, scale, jit: 0 },
  );
  // Spiky pale-seafoam dorsal crest, fanned pectoral fin & forked tail
  p.extrude(
    C.eel_fin,
    sc([
      [0.052, 0.068],
      [0.026, 0.128],
      [0.002, 0.082],
      [-0.024, 0.12],
      [-0.048, 0.072],
      [-0.078, 0.095],
      [-0.095, 0.032],
    ]),
    -0.006 * scale,
    0.006 * scale,
    { rot: fRot, jit: 0.03 },
  );
  p.extrude(
    C.eel_fin,
    sc([
      [-0.125, 0.012],
      [-0.215, 0.062],
      [-0.175, 0.0],
      [-0.215, -0.058],
      [-0.125, -0.012],
    ]),
    -0.006 * scale,
    0.006 * scale,
    { rot: fRot, jit: 0.03 },
  );
  p.extrude(
    C.eel_fin,
    sc([
      [0.026, -0.008],
      [-0.016, -0.062],
      [-0.036, -0.034],
      [-0.006, 0.008],
    ]),
    0.042 * scale,
    0.052 * scale,
    { rot: fRot, jit: 0.02 },
  );
  // Sharp curved ivory needle-fangs firmly seated inside BOTH teal jaw rims, angled slightly backward!
  for (const [tx, y0, y1, tz] of [
    [0.15, -0.038, -0.006, 0.014],
    [0.126, -0.05, -0.012, 0.022],
    [0.098, -0.056, -0.016, 0.028],
    [0.07, -0.052, -0.018, 0.028],
    [0.134, 0.014, -0.018, 0.018],
    [0.106, 0.014, -0.02, 0.026],
    [0.078, 0.012, -0.018, 0.028],
  ]) {
    p.cylBetween(C.bone, fp(tx, y0, tz), fp(tx - 0.008, y1, tz * 0.88), 0.0062 * scale, 0.0015 * scale, {
      seg: 5,
      jit: 0,
    });
  }
  // Mismatched glowing yellow slit eyes nestled in raised brow sockets
  for (const [ex, ey, er, ez] of [
    [0.068, 0.048, 0.021, 0.038],
    [0.04, 0.014, 0.015, 0.048],
    [0.098, 0.032, 0.014, 0.034],
  ]) {
    p.sphere(C.angler_deep, fp(ex, ey, ez - 0.004), (er + 0.005) * scale, { subdiv: 1, jit: 0 });
    p.sphere(C.weird_eye, fp(ex, ey, ez + 0.003), er * scale, { subdiv: 1, jit: 0 });
    p.cylBetween(
      C.claw,
      fp(ex, ey - er * 0.45, ez + er * 0.85),
      fp(ex, ey + er * 0.45, ez + er * 0.85),
      0.0035 * scale,
      0.0035 * scale,
      { seg: 4, jit: 0 },
    );
  }
  // Signature crooked angler lure stalk arcing high above the snout to a glowing bulb!
  const l0 = fp(0.082, 0.066, 0.016);
  const l1 = fp(0.116, 0.132, 0.056);
  const l2 = fp(0.19, 0.092, 0.042);
  p.cylBetween(C.angler_deep, l0, l1, 0.009 * scale, 0.0065 * scale, { seg: 5, jit: 0 });
  p.cylBetween(C.angler_deep, l1, l2, 0.0065 * scale, 0.0045 * scale, { seg: 5, jit: 0 });
  p.sphere(C.weird_eye, l2, 0.024 * scale, { subdiv: 1, jit: 0 });
  return p;
}

function buildStrangeFishB(lx, lz, ry, scale) {
  // Concept B — Four-Eyed Sinuous Eel-Cod: bruised slate-violet 3D S-curved lofted body,
  // sickly seafoam belly, scalloped pale ribbon fin, and tidy arc of FOUR glowing yellow slit eyes!
  const hT = [0.62, DECK_Z, -2.44];
  const yaw = -0.34;
  const cx = Math.cos(0.3);
  const sx = Math.sin(0.3);
  const origin = localW([hT[0], DECK_Z + 0.37, hT[2]], yaw, [lx, 0.136 * cx - lz * sx, 0.136 * sx + lz * cx]);
  const p = new Piece('dock_fish_strange_b', 612);
  p.origin = origin;
  const ang = yaw + ry;
  const rx = 0.3;
  const fRot = [rx, 0, ang];
  const fp = fishXform(rx, ang, scale);
  const sc = (pts) => pts.map(([x, y]) => [x * scale, y * scale]);

  const sPts = [
    { x: 0.172, cy: -0.012, cz: 0.0, ht: 0.016, hb: 0.014, w: 0.016 },
    { x: 0.125, cy: 0.006, cz: 0.004, ht: 0.042, hb: 0.03, w: 0.03 },
    { x: 0.055, cy: 0.014, cz: 0.006, ht: 0.046, hb: 0.036, w: 0.032 },
    { x: -0.02, cy: -0.006, cz: 0.004, ht: 0.038, hb: 0.03, w: 0.026 },
    { x: -0.095, cy: 0.016, cz: 0.002, ht: 0.03, hb: 0.024, w: 0.02 },
    { x: -0.165, cy: 0.058, cz: 0.0, ht: 0.022, hb: 0.018, w: 0.014 },
    { x: -0.222, cy: 0.044, cz: 0.0, ht: 0.01, hb: 0.008, w: 0.007 },
  ];
  addFishLoft(
    p,
    C.eel_violet,
    sPts.map((s) => ({ x: s.x, poly: fishRing(s.ht, s.hb, s.w, s.cy, s.cz, 8) })),
    { rx, rz: ang, scale, jit: 0.04 },
  );
  // Sickly seafoam belly ridge hugging the S-curve underside
  addFishLoft(
    p,
    C.eel_seafoam,
    sPts
      .slice(1, 6)
      .map((s) => ({ x: s.x, poly: fishRing(0.005, s.hb * 0.96, s.w * 0.9, s.cy - 0.008, s.cz + 0.004, 6) })),
    { rx, rz: ang, scale, jit: 0.03 },
  );
  // Scalloped pale ribbon fin flowing continuously along the sinuous S-curved back
  p.extrude(
    C.eel_fin,
    sc([
      [0.075, 0.048],
      [0.022, 0.092],
      [-0.02, 0.056],
      [-0.068, 0.088],
      [-0.118, 0.084],
      [-0.17, 0.112],
      [-0.228, 0.068],
      [-0.195, 0.032],
      [-0.105, 0.024],
      [-0.025, 0.012],
      [0.052, 0.028],
    ]),
    -0.005 * scale,
    0.005 * scale,
    { rot: fRot, jit: 0.02 },
  );
  p.extrude(
    C.eel_fin,
    sc([
      [0.06, -0.008],
      [0.018, -0.052],
      [-0.014, -0.026],
      [0.022, 0.004],
    ]),
    0.028 * scale,
    0.035 * scale,
    { rot: fRot, jit: 0.02 },
  );
  // Dark grim mouth seam
  p.cylBetween(C.claw, fp(0.17, -0.02, 0.014), fp(0.118, -0.022, 0.026), 0.0045 * scale, 0.003 * scale, {
    seg: 4,
    jit: 0,
  });
  // Tidy eerie arc of FOUR glowing pale-yellow slit eyes along the curved flank
  for (const [ex, ey, ez] of [
    [0.118, 0.016, 0.028],
    [0.082, 0.026, 0.031],
    [0.044, 0.026, 0.031],
    [0.006, 0.014, 0.029],
  ]) {
    p.sphere(C.claw, fp(ex, ey, ez - 0.002), 0.016 * scale, { subdiv: 1, jit: 0 });
    p.sphere(C.weird_eye, fp(ex, ey, ez + 0.004), 0.013 * scale, { subdiv: 1, jit: 0 });
    p.cylBetween(
      C.claw,
      fp(ex, ey - 0.007, ez + 0.015),
      fp(ex, ey + 0.007, ez + 0.015),
      0.0028 * scale,
      0.0028 * scale,
      { seg: 4, jit: 0 },
    );
  }
  return p;
}

function buildStrangeFishC(lx, lz, ry, scale) {
  // Concept C — Crab-Leg Harbor Cod: plump sculpted 3D coral-red & bone-cream cod with staring yellow eye
  // and TWO articulated jointed pale-bone crab legs sprouting cleanly off its belly onto the crushed ice!
  const hT = [0.62, DECK_Z, -2.44];
  const yaw = -0.34;
  const cx = Math.cos(0.3);
  const sx = Math.sin(0.3);
  const origin = localW([hT[0], DECK_Z + 0.37, hT[2]], yaw, [lx, 0.136 * cx - lz * sx, 0.136 * sx + lz * cx]);
  const p = new Piece('dock_fish_strange_c', 613);
  p.origin = origin;
  const ang = yaw + ry;
  const rx = 0.3;
  const fRot = [rx, 0, ang];
  const fp = fishXform(rx, ang, scale);
  const sc = (pts) => pts.map(([x, y]) => [x * scale, y * scale]);

  addFishLoft(
    p,
    C.cod_coral,
    [
      { x: 0.158, poly: fishRing(0.012, 0.01, 0.01, 0.0, 0, 8) },
      { x: 0.118, poly: fishRing(0.04, 0.03, 0.028, 0.004, 0, 8) },
      { x: 0.052, poly: fishRing(0.062, 0.046, 0.039, 0.006, 0, 8) },
      { x: -0.022, poly: fishRing(0.056, 0.044, 0.034, 0.002, 0, 8) },
      { x: -0.09, poly: fishRing(0.034, 0.026, 0.02, 0.0, 0, 8) },
      { x: -0.14, poly: fishRing(0.014, 0.012, 0.009, 0.0, 0, 8) },
    ],
    { rx, rz: ang, scale, jit: 0.04 },
  );
  addFishLoft(
    p,
    C.bone,
    [
      { x: 0.115, poly: fishRing(0.006, 0.028, 0.024, -0.008, 0.004, 6) },
      { x: 0.045, poly: fishRing(0.008, 0.046, 0.036, -0.008, 0.005, 6) },
      { x: -0.038, poly: fishRing(0.006, 0.04, 0.029, -0.006, 0.004, 6) },
      { x: -0.092, poly: fishRing(0.004, 0.022, 0.016, -0.004, 0.002, 6) },
    ],
    { rx, rz: ang, scale, jit: 0.03 },
  );
  p.extrude(
    C.cod_deep,
    sc([
      [0.052, 0.048],
      [0.008, 0.102],
      [-0.036, 0.084],
      [-0.072, 0.032],
    ]),
    -0.005 * scale,
    0.005 * scale,
    { rot: fRot, jit: 0.03 },
  );
  p.extrude(
    C.cod_coral,
    sc([
      [-0.12, 0.012],
      [-0.202, 0.06],
      [-0.168, 0.0],
      [-0.202, -0.058],
      [-0.12, -0.012],
    ]),
    -0.005 * scale,
    0.005 * scale,
    { rot: fRot, jit: 0.03 },
  );
  p.extrude(
    C.cod_coral,
    sc([
      [0.052, -0.002],
      [0.004, -0.044],
      [-0.028, -0.018],
      [0.014, 0.01],
    ]),
    0.033 * scale,
    0.04 * scale,
    { rot: fRot, jit: 0.02 },
  );
  p.cylBetween(C.cod_deep, fp(0.068, 0.03, 0.033), fp(0.06, -0.024, 0.033), 0.006 * scale, 0.005 * scale, {
    seg: 5,
    jit: 0,
  });
  // Dark downturned mouth line + staring pale-yellow eye
  p.cylBetween(C.claw, fp(0.156, -0.012, 0.012), fp(0.116, -0.022, 0.024), 0.004 * scale, 0.003 * scale, {
    seg: 4,
    jit: 0,
  });
  p.sphere(C.weird_eye, fp(0.098, 0.018, 0.024), 0.021 * scale, { subdiv: 1, jit: 0 });
  p.sphere(C.claw, fp(0.098, 0.018, 0.04), 0.009 * scale, { subdiv: 1, jit: 0 });
  // Two articulated pale-bone crab legs sprouting visibly from the cream belly down onto the ice!
  for (const [bx, dx, dz] of [
    [0.048, 0.038, 0.012],
    [-0.024, -0.034, 0.01],
  ]) {
    const k0 = fp(bx, -0.038, dz);
    const k1 = fp(bx + dx, -0.092, dz + 0.022);
    const k2 = fp(bx + dx * 1.5, -0.142, -0.004);
    p.cylBetween(C.crab_bone, k0, k1, 0.013 * scale, 0.01 * scale, { seg: 5, jit: 0 });
    p.sphere(C.cod_deep, k1, 0.012 * scale, { subdiv: 1, jit: 0 });
    p.cylBetween(C.bone, k1, k2, 0.01 * scale, 0.0035 * scale, { seg: 5, jit: 0 });
  }
  return p;
}

export const finishOptions = { normals: false, levels: 48 };

export default function make() {
  return [
    buildShell(),
    buildDesk(),
    buildHaul(),
    buildBoard(),
    buildCoat(),
    buildStrangeTentacle(),
    buildStrangeIchor(),
    // Calm default ordinary catch (`dock_fish_1..4`, sculpted 3D lofted fish with lighter bellies & fins)
    buildFish(0, -0.14, -0.06, 0.2, 0.98, C.fish_b, C.belly_cream, C.fin_rust, 1),
    buildFish(1, 0.06, -0.11, -0.2, 0.84, C.fish_a, C.belly_silver, C.fin_navy, -1),
    buildFish(2, 0.03, 0.14, 0.16, 0.82, C.fish_c, C.belly_silver, C.fin_navy, 1),
    buildFish(3, -0.15, 0.16, -0.1, 0.78, C.fish_d, C.belly_cream, C.fin_rust, -1),
    // Separate hidden strange catch variety (Concepts A, B & C — all shown together on `&strange=1`!)
    buildStrangeFishA(-0.14, -0.04, 0.12, 1.06),
    buildStrangeFishB(0.085, -0.1, -0.16, 0.96),
    buildStrangeFishC(0.04, 0.15, 0.1, 0.94),
    buildSlip(0, -0.22, 1.49, 0.17, 0.25, 0.07, C.cream),
    buildSlip(1, 0.01, 1.48, 0.18, 0.26, -0.05, C.parchment),
    buildSlip(2, 0.23, 1.44, 0.16, 0.23, 0.09, C.cream),
    buildSlip(3, -0.1, 1.19, 0.2, 0.15, -0.04, C.parchment),
    buildSlip(4, 0.16, 1.17, 0.15, 0.16, 0.06, C.cream),
    buildStack(0),
    buildStack(1),
    buildStack(2),
    buildStack(3),
  ];
}
