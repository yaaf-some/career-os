// WaterLine sea props kit: buoys, nets, rocks and markers for the open water between the towns.
// Shapes only: Sculta builds them one part per paint region, then texture.py (Blender, through
// blender-cli) unwraps each region into the painted atlas and bakes the AO. See docs/design/sea-props.md.
//
// Every prop has its origin on the waterline (z = 0 here, y = 0 in the game); a floating prop's
// ballast hangs below it. Units are game units (the trawler is about 1.6 long).

import { mulberry32 } from '../../studio/kit.mjs';
import { RegionPiece } from '../../studio/regions.mjs';

/** Where the texture step lives, relative to this file (the build runs it). */
export const texture = 'texture.py';

const rotY = ([x, y, z], d) => {
  const a = (d * Math.PI) / 180;
  return [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
};

/** A column rock: a loft of jittered polygon rings, near-vertical sides and a tilted cap. */
function rock(p, radius, height, seed, { squash = 0.55, points = 7, at = [0, 0, 0] } = {}) {
  const r = mulberry32(seed);
  const u = (a, b) => a + (b - a) * r();
  const cols = Array.from({ length: points }, (_, k) => ({
    a: (2 * Math.PI * k) / points + u(-0.18, 0.18),
    r: u(0.82, 1.06),
    h: u(0.7, 1.08),
  }));
  const levels = [
    [-0.45, 1.12],
    [0, 1],
    [0.45, 0.93],
    [0.8, 0.8],
    [1, 0.55],
  ];
  const sections = levels.map(([h, shrink]) => {
    const z = h * height;
    const ring = cols.map((c) => {
      const rad = radius * c.r * shrink;
      return `(${(rad * Math.cos(c.a)).toFixed(4)},${(rad * Math.sin(c.a) * squash * 1.6).toFixed(4)})`;
    });
    return `(${z.toFixed(4)},[${ring.join(',')}])`;
  });
  p.add('basalt', `loft([${sections.join(',')}])`, { rot: [u(-9, 9), u(-9, 9), 0], move: at });
}

function canBuoy() {
  const p = new RegionPiece('can_buoy');
  // a rust-red channel marker with a cream band and a caged lantern
  const prof = [
    [0.02, -0.16],
    [0.16, -0.12],
    [0.19, 0.02],
    [0.19, 0.12],
    [0.17, 0.3],
    [0.12, 0.4],
    [0.05, 0.43],
  ];
  ['iron', 'weed', 'rust_paint', 'cream_paint', 'rust_paint', 'rust_paint'].forEach((r, i) => {
    p.band(r, prof[i], prof[i + 1], 9);
  });
  for (let i = 0; i < 3; i++) {
    const a = (2 * Math.PI * i) / 3 + 0.3;
    p.aim(
      'iron',
      [0.095 * Math.cos(a), 0.095 * Math.sin(a), 0.4],
      [0.072 * Math.cos(a), 0.072 * Math.sin(a), 0.62],
      0.012,
    );
  }
  p.add('lamp', 'cyl(0.075,0.06,segs=6)', { move: [0, 0, 0.65] });
  p.band('iron', [0.09, 0.68], [0.012, 0.76], 6);
  p.add('iron', 'cyl(0.11,0.025,segs=6)', { move: [0, 0, 0.6125] });
  return p;
}

function bellBuoy() {
  const p = new RegionPiece('bell_buoy');
  // a broad float with a tripod tower and a bronze bell, Bellwatch's sound at sea
  const prof = [
    [0.03, -0.14],
    [0.26, -0.09],
    [0.3, 0.03],
    [0.27, 0.11],
    [0.12, 0.15],
  ];
  ['iron', 'weed', 'rust_paint', 'rust_paint'].forEach((r, i) => {
    p.band(r, prof[i], prof[i + 1], 10);
  });
  for (let i = 0; i < 3; i++) {
    const a = (2 * Math.PI * i) / 3;
    p.aim(
      'iron',
      [0.2 * Math.cos(a), 0.2 * Math.sin(a), 0.12],
      [0.04 * Math.cos(a), 0.04 * Math.sin(a), 0.78],
      0.016,
      0.013,
    );
  }
  p.add('rust_paint', 'pipe(0.16,0.13,0.03,segs=12)', { move: [0, 0, 0.375] });
  p.add('rust_paint', 'pipe(0.088,0.062,0.03,segs=12)', { move: [0, 0, 0.635] });
  p.add('bronze', 'revolve([(0,0.44),(0.085,0.45),(0.075,0.5),(0.05,0.58),(0.02,0.6)],segs=8)');
  p.aim('iron', [0, 0, 0.6], [0.059, 0, 0.7], 0.012);
  p.add('lamp', 'cyl(0.05,0.05,segs=6)', { move: [0, 0, 0.805] });
  p.band('iron', [0.065, 0.83], [0.02, 0.88], 6);
  return p;
}

function sparMarker() {
  const p = new RegionPiece('spar_marker');
  // a leaning withy pole with a cork float and the red and cream pennant of the berth
  const lean = 8;
  p.add('cork', 'cyl(0.085,0.12,segs=7)', { rot: [0, lean, 0], move: [0, 0, 0] });
  p.add('wood_wet', 'cyl(0.018,1.12,segs=5)', { at: [0, 0, 0.36], rot: [0, lean, 0] });
  p.add('rope', 'pipe(0.026,0.018,0.04,segs=8)', { at: [0, 0, 0.32], rot: [0, lean, 0] });
  const top = Array.from({ length: 5 }, (_, i) =>
    rotY([i * 0.07, 0, 0.9 - i * 0.012 + 0.012 * Math.sin(i * 1.7)], lean),
  );
  const row = (pts) => `[${pts.map((q) => `(${q.map((v) => v.toFixed(4)).join(',')})`).join(',')}]`;
  p.add('flag', `sheet([${row(top)},${row(top.map((q) => [q[0], q[1], q[2] - 0.13]))}],t=0.012)`);
  return p;
}

function floatLine() {
  const p = new RegionPiece('float_line');
  // corks and two netted glass floats holding a drift net that sags into the water
  const n = 7;
  const line = [];
  for (let i = 0; i < n; i++) {
    const x = -0.75 + (1.5 * i) / (n - 1);
    const y = 0.08 * Math.sin(i * 0.9);
    line.push([x, y, 0.02]);
    p.add('cork', 'icosphere(0.05,subdiv=1) | scale(1,1,0.75)', { move: [x, y, 0] });
  }
  for (const [x, y] of [
    [-0.95, 0.05],
    [0.95, -0.04],
  ]) {
    p.add('glass_float', 'icosphere(0.085,subdiv=1)', { move: [x, y, 0.02] });
    p.add('rope', 'pipe(0.092,0.082,0.02,segs=8)', { move: [x, y, 0.02] });
  }
  const rope = [[-0.95, 0.05, 0.02], ...line, [0.95, -0.04, 0.02]];
  rope.slice(1).forEach((b, i) => {
    p.aim('rope', rope[i], b, 0.008);
  });
  const grid = [];
  for (let r = 0; r < 4; r++) {
    const row = [];
    for (let c = 0; c < 9; c++) {
      const t = c / 8;
      row.push([
        -0.78 + 1.56 * t,
        0.08 * Math.sin((c * 0.9 * 6) / 8) + 0.05 * r * Math.sin(t * Math.PI),
        0.03 - 0.12 * r - 0.06 * r * Math.sin(t * Math.PI),
      ]);
    }
    grid.push(row);
  }
  const fmt = (row) => `[${row.map((q) => `(${q.map((v) => v.toFixed(4)).join(',')})`).join(',')}]`;
  p.add('net', `sheet([${grid.map(fmt).join(',')}],t=0.012)`);
  return p;
}

function potFloats() {
  const p = new RegionPiece('pot_floats');
  // a pair of painted pot markers on sticks, the kind that mark a line of creels
  for (const [x, y, tilt, reg] of [
    [0, 0, 6, 'cream_paint'],
    [0.22, 0.12, -9, 'rust_paint'],
  ]) {
    const o = { rot: [tilt, 0, 0], move: [x, y, 0] };
    p.add('weed', 'cone(0.02,0.07,0.03,segs=7)', { ...o, at: [0, 0, -0.045] });
    p.add(reg, 'cone(0.07,0.075,0.06,segs=7)', { ...o, at: [0, 0, 0] });
    p.add(reg, 'cone(0.075,0.015,0.05,segs=7)', { ...o, at: [0, 0, 0.055] });
    p.add('wood', 'cone(0.011,0.008,0.28,segs=4)', { ...o, at: [0, 0, 0.2] });
    p.add('flag', 'box(0.05,0.006,0.035)', { ...o, at: [0.028, 0, 0.31] });
  }
  return p;
}

function rocks(i, [rad, h, sq]) {
  const p = new RegionPiece(`rock_${'abc'[i]}`);
  rock(p, rad, h, 11 + i * 7, { squash: sq });
  if (i === 2) rock(p, 0.26, 0.22, 99, { squash: 0.8, points: 6, at: [0.62, 0.25, 0] });
  return p;
}

function mooringDolphin() {
  const p = new RegionPiece('mooring_dolphin');
  // three piles lashed together, a lamp on a bracket, as on the plates' berths
  [
    [0, 0, 0.78],
    [0.13, 0.06, 0.68],
    [0.05, 0.14, 0.6],
  ].forEach(([x, y, top]) => {
    p.add('wood_wet', 'cyl(0.068,0.3,segs=6)', { move: [x, y, -0.1] });
    p.add('wood', `cyl(0.062,${(top - 0.05).toFixed(3)},segs=6)`, { move: [x, y, (0.05 + top) / 2] });
    p.band('wood_wet', [0.062, top], [0.035, top + 0.025], 6, { move: [x, y, 0] });
  });
  for (const z of [0.22, 0.48]) p.add('rope', 'pipe(0.15,0.12,0.04,segs=12)', { move: [0.06, 0.07, z] });
  p.add('iron', 'box(0.2,0.025,0.025)', { move: [-0.08, 0, 0.72] });
  p.add('lamp', 'cyl(0.035,0.07,segs=6)', { move: [-0.16, 0, 0.635] });
  p.band('iron', [0.05, 0.67], [0.012, 0.71], 6, { move: [-0.16, 0, 0] });
  return p;
}

function flotsam() {
  const p = new RegionPiece('flotsam');
  // a half-sunk crate and a barrel adrift, lost from a Millhaven lighter
  p.add('wood', 'box(0.24,0.2,0.18)', { rot: [9, 0, 14] });
  p.add('wood_wet', 'box(0.25,0.03,0.02)', { rot: [0, 0, 14], move: [0, 0, 0.09] });
  p.add('wood', 'cyl(0.09,0.2,segs=8)', { rot: [84, 0, 0], move: [0.28, 0.12, 0] });
  for (const z of [-0.06, 0.06]) {
    p.add('iron', 'pipe(0.095,0.083,0.02,segs=8)', {
      rot: [84, 0, 0],
      move: [0.28, 0.12 - 0.9945 * z, 0.1045 * z],
    });
  }
  return p;
}

export default function make() {
  return [
    canBuoy(),
    bellBuoy(),
    sparMarker(),
    floatLine(),
    potFloats(),
    ...[
      [0.55, 0.42, 0.62],
      [0.34, 0.62, 0.7],
      [0.8, 0.26, 0.5],
    ].map((c, i) => rocks(i, c)),
    mooringDolphin(),
    flotsam(),
  ];
}
