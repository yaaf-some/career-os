// WaterLine studio kit: the painted-model helpers (box, cylinder, house, piling, deck...) as a JS
// module that writes Sculta-Pipe source. Sculta builds the watertight geometry; finish.mjs then
// welds, bakes ambient occlusion with Hullyeah and paints COLOR_0 (see docs/studio/asset-pipeline.md).
//
// Units are game units (1 unit is about 3.5 m). Source space is Z up, as in Sculta and Blender; the
// finish step turns it into the glTF's Y up. Every primitive carries its palette colour and a jitter
// amount in its part name (p_<mat>_<rrggbb>_j<jit*100>_<n>), which finish.mjs reads back.

export const PAL = {
  timber: 0x5e3b2a,
  timber_dark: 0x3e2a22,
  timber_grey: 0x6e6458,
  trim: 0xb98652,
  copper: 0x3e7a72,
  copper_dark: 0x2c5752,
  copper_light: 0x6fa393,
  tar: 0x2c2530,
  rust: 0x9c4529,
  rust_dark: 0x6e2f20,
  brass: 0xc08a3a,
  bell: 0x8f6a2c,
  stone: 0x56585a,
  stone_dark: 0x3a3c40,
  brick: 0x7a3a2a,
  moss: 0x4f5a22,
  moss_light: 0x6c7a2c,
  wet: 0x1b1f22,
  plaster: 0xb8a889,
  red_cloth: 0x8e2a22,
  cream_cloth: 0xc9b48e,
  rope: 0xa88d5c,
  iron: 0x2a2b2e,
  glow: 0xf3a73c,
  red_wheel: 0x8a2e22,
};

const CHUNK = 400; // Sculta allows 512 meshes per part; stay well under

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n) => (Math.abs(n) < 1e-9 ? '0' : Number(n.toFixed(5)).toString());
const deg = (r) => (r * 180) / Math.PI;
const hex6 = (c) => c.toString(16).padStart(6, '0');

export class Piece {
  constructor(name, seed = 1) {
    this.name = name;
    this.seed = seed;
    this.rng = mulberry32(seed);
    this.parts = new Map(); // key -> string[] of shape expressions
    this.anchors = {};
    this.origin = null; // set for a piece built around its own origin and placed by the game
    this.pivot = false; // true: the node is an empty and the mesh sits on a child (a swinging lantern)
    this.tris = 0;
  }

  uniform(a, b) {
    return a + (b - a) * this.rng();
  }

  // ---- low level ------------------------------------------------------------------------
  /** Add one shape expression (no transform) with a euler rotation and a centre. */
  _add(expr, { color, field, mat = 'paint', jit = 0.05, rot = [0, 0, 0], center = [0, 0, 0] }) {
    // a primitive is painted by one palette colour, or by a named colour field that finish.mjs evaluates per face
    const key = `${mat}_${field ? `f${field}` : hex6(color)}_j${Math.round(jit * 100)}`;
    let s = expr;
    if (rot[0]) s += ` | rot(${f(deg(rot[0]))},0,0)`;
    if (rot[1]) s += ` | rot(0,${f(deg(rot[1]))},0)`;
    if (rot[2]) s += ` | rot(0,0,${f(deg(rot[2]))})`;
    s += ` | move(${f(center[0])},${f(center[1])},${f(center[2])})`;
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key).push(s);
  }

  box(color, center, size, { rot = [0, 0, 0], mat = 'paint', jit = 0.05, lean = 0, taper = 1 } = {}) {
    let r = rot;
    if (lean) r = [rot[0] + this.uniform(-lean, lean), rot[1] + this.uniform(-lean, lean), rot[2]];
    const [sx, sy, sz] = size;
    const sq = (w, d) =>
      `(${f(-w / 2)},${f(-d / 2)}),(${f(w / 2)},${f(-d / 2)}),(${f(w / 2)},${f(d / 2)}),(${f(-w / 2)},${f(d / 2)})`;
    // taper narrows the top: a loft from the full footprint to the scaled one
    const expr =
      taper === 1
        ? `box(${f(sx)},${f(sy)},${f(sz)})`
        : `loft([(${f(-sz / 2)},[${sq(sx, sy)}]),(${f(sz / 2)},[${sq(sx * taper, sy * taper)}])])`;
    this._add(expr, { color, mat, jit, rot: r, center });
  }

  cyl(color, center, r1, r2, h, { seg = 8, rot = [0, 0, 0], mat = 'paint', jit = 0.05, field } = {}) {
    const expr =
      Math.abs(r1 - r2) < 1e-6
        ? `cyl(${f(r1)},${f(h)},segs=${seg})`
        : `cone(${f(r1)},${f(r2)},${f(h)},segs=${seg})`;
    this._add(expr, { color, field, mat, jit, rot, center });
  }

  ring(color, center, radius, tube, { seg = 16, tseg = 4, rot = [0, 0, 0], mat = 'paint', jit = 0.04 } = {}) {
    this._add(`torus(${f(radius)},${f(tube)},segs=${seg},rings=${tseg})`, { color, mat, jit, rot, center });
  }

  /** Triangular gable end: base w along x, apex h up, depth d along y. */
  prism(color, center, w, h, d, { rot = [0, 0, 0], mat = 'paint', jit = 0.04 } = {}) {
    const hw = w / 2;
    // extrude along Z, then stand it up: Rx(90) maps (x, y, z) to (x, -z, y)
    this._add(`extrude2d([(${f(-hw)},0),(${f(hw)},0),(0,${f(h)})],${f(-d / 2)},${f(d / 2)}) | rot(90,0,0)`, {
      color,
      mat,
      jit,
      rot,
      center,
    });
  }

  /** Onion-ish faceted dome (copper caps over lantern rooms and turrets). */
  dome(color, center, r, h, { seg = 8, rings = 3, mat = 'paint', jit = 0.04 } = {}) {
    const pts = [['0', '0']];
    for (let k = 0; k < rings; k++) {
      const t = k / rings;
      const rr = r * (1 + 0.18 * Math.sin(t * Math.PI * 0.9)) * (1 - t) ** 0.85;
      pts.push([f(rr), f(h * t)]);
    }
    pts.push(['0', f(h)]);
    this._add(`revolve([${pts.map((p) => `(${p[0]},${p[1]})`).join(',')}],segs=${seg})`, {
      color,
      mat,
      jit,
      center,
    });
  }

  /** Upper half of a disc in the x-z plane, thick along y (arched gable ends). */
  halfDisc(color, center, r, thick, { seg = 10, rot = [0, 0, 0], mat = 'paint', jit = 0.04 } = {}) {
    const pts = [];
    for (let i = 0; i <= seg; i++) {
      const a = (Math.PI * i) / seg;
      pts.push(`(${f(r * Math.cos(a))},${f(r * Math.sin(a))})`);
    }
    this._add(`extrude2d([${pts.join(',')}],${f(-thick / 2)},${f(thick / 2)}) | rot(90,0,0)`, {
      color,
      mat,
      jit,
      rot,
      center,
    });
  }

  /** A cast bell, flared lip and crown, hung from co (its top). */
  bell([x, y, z], r = 0.24, h = 0.34) {
    const prof = [
      [0.36, 0],
      [0.42, 0.06],
      [0.9, 0.12],
      [1.0, 0.22],
      [0.92, 0.3],
      [0.62, 0.55],
      [0.55, 0.8],
      [0.4, 0.95],
    ];
    const pts = [['0', '0'], ...prof.map(([rr, t]) => [f(r * rr), f(t * h)]), ['0', f(h)]];
    this._add(`revolve([${pts.map((p) => `(${p[0]},${p[1]})`).join(',')}],segs=10)`, {
      color: PAL.bell,
      jit: 0.04,
      center: [x, y, z - h],
    });
    this.box(PAL.iron, [x, y, z - h * 0.55], [0.04, 0.04, h * 0.9], { jit: 0 });
  }

  archRoof(color, [x, y, z], r, depth, { seg = 7, thick = 0.07, overhang = 0.12, sag = 0.02 } = {}) {
    for (let i = 0; i < seg; i++) {
      const a0 = (Math.PI * i) / seg;
      const a1 = (Math.PI * (i + 1)) / seg;
      const am = (a0 + a1) / 2;
      const w = 2 * (r + thick / 2) * Math.sin((a1 - a0) / 2) * 1.04;
      const cx = x + (r + thick / 2) * Math.cos(am);
      const cz = z + (r + thick / 2) * Math.sin(am);
      this.box(PAL[color], [cx, y, cz], [w, depth + overhang * 2, thick], {
        rot: [this.uniform(-sag, sag), -(am - Math.PI / 2), 0],
        jit: 0.08,
      });
      for (const sy of [-1, 1]) {
        this.box(PAL.trim, [cx, y + sy * (depth / 2 + overhang), cz + 0.01], [w, 0.05, 0.07], {
          rot: [0, -(am - Math.PI / 2), 0],
          jit: 0.05,
        });
      }
    }
  }

  // ---- freeform shapes (the trawler's hull, ropes, stays, barrel roofs) ---------------------
  /** A pipe along a polyline (ropes, stays, rails, wales). */
  tube(color, points, r, { mat = 'paint', jit = 0.05, field } = {}) {
    const pts = points.map((p) => `(${f(p[0])},${f(p[1])},${f(p[2])})`).join(',');
    this._add(`tube([${pts}],r=${f(r)})`, { color, field, mat, jit });
  }

  /** A rope as short cylinders end to end: for loops tighter than Sculta's tube sweep allows. */
  chain(color, points, r, { seg = 5, jit = 0.06 } = {}) {
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [points[i], points[i + 1]];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const h = Math.hypot(...d) || 1;
      // overlap each link a little so the joints stay closed
      const a2 = a.map((v, k) => v - (d[k] / h) * r * 0.6);
      const b2 = b.map((v, k) => v + (d[k] / h) * r * 0.6);
      this.cylBetween(color, a2, b2, r, r, { seg, jit });
    }
  }

  /** A faceted ball, optionally squashed: scale is [sx, sy, sz]. */
  sphere(color, center, r, { scale = [1, 1, 1], subdiv = 1, mat = 'paint', jit = 0.05 } = {}) {
    const sc = scale.some((v) => v !== 1) ? ` | scale(${scale.map(f).join(',')})` : '';
    this._add(`icosphere(${f(r)},subdiv=${subdiv})${sc}`, { color, mat, jit, center });
  }

  /** A cylinder from point a to point b (radius r0 at a, r1 at b). */
  cylBetween(color, a, b, r0, r1, { seg = 8, mat = 'paint', jit = 0.05 } = {}) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const h = Math.hypot(...d);
    const theta = Math.acos(Math.max(-1, Math.min(1, d[2] / h)));
    const phi = Math.atan2(d[1], d[0]);
    this.cyl(color, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], r0, r1, h, {
      seg,
      mat,
      jit,
      rot: [0, theta, Math.abs(d[0]) + Math.abs(d[1]) < 1e-9 ? 0 : phi],
    });
  }

  /** A flat polygon (x, y) extruded between z0 and z1, then rotated and moved. */
  extrude(
    color,
    poly,
    z0,
    z1,
    { rot = [0, 0, 0], center = [0, 0, 0], mat = 'paint', jit = 0.05, field } = {},
  ) {
    const pts = poly.map((p) => `(${f(p[0])},${f(p[1])})`).join(',');
    this._add(`extrude2d([${pts}],${f(z0)},${f(z1)})`, { color, field, mat, jit, rot, center });
  }

  /**
   * A solid lofted along X: sections are [{x, poly: [[y, z], ...]}] with the same vertex count in each,
   * counter-clockwise seen from +X. Hulls, barrel roofs and tapered cabins.
   */
  loftX(color, sections, { mat = 'paint', jit = 0.05, field } = {}) {
    const rings = sections
      .map((s) => `(${f(s.x)},[${s.poly.map((p) => `(${f(p[0])},${f(p[1])})`).join(',')}])`)
      .join(',');
    // loft runs along +z with (x, y) rings: this turns (a, b, t) into (t, a, b)
    this._add(`loft([${rings}]) | rot(90,0,0) | rot(0,0,90)`, { color, field, mat, jit });
  }

  /**
   * Hanging moss: a ragged curtain of tapered strips under an edge, the way the Bell Marsh board drapes
   * its piers and cliffs. `along` is the edge's axis ('x' or 'y'); strips root at z and hang `drop` down,
   * narrow at the tip. Each strip overlaps the deck edge a little so the contact check sees it seated.
   */
  moss(a, b, edge, z, { along = 'x', drop = 0.7, gap = 0.2, side = 1 } = {}) {
    const rng = this.rng;
    for (let t = a + gap / 2; t < b; t += gap * (0.7 + rng() * 0.8)) {
      const w = 0.04 + rng() * 0.07;
      const h = drop * (0.35 + rng() * 0.9);
      const col = rng() < 0.35 ? PAL.moss_light : PAL.moss;
      const off = side * 0.004;
      const c = along === 'x' ? [t, edge + off, z - h / 2 + 0.045] : [edge + off, t, z - h / 2 + 0.045];
      const size = along === 'x' ? [w, 0.05, h] : [0.05, w, h];
      this.box(col, c, size, { taper: 0.5, rot: [Math.PI, 0, 0], jit: 0.07 });
    }
  }

  anchor(name, co) {
    this.anchors[name] = co;
  }

  // ---- composite pieces -----------------------------------------------------------------
  piling(x, y, top, { thick = 0.11, lean = 0.035, foot = -0.5 } = {}) {
    const rng = this.rng;
    const lx = this.uniform(-lean, lean);
    const ly = this.uniform(-lean, lean);
    const seg = (z0, z1, color, t) => {
      const zc = (z0 + z1) / 2;
      this.box(color, [x + lx * zc, y + ly * zc, zc], [t, t, z1 - z0], {
        rot: [ly, -lx, this.uniform(0, 0.5)],
        jit: 0.06,
      });
    };
    seg(foot, -0.04, PAL.wet, thick * 1.02);
    seg(-0.04, 0.16, PAL.moss, thick * 1.06);
    seg(0.16, top, rng() < 0.4 ? PAL.timber_dark : PAL.timber, thick);
  }

  deck(x0, x1, y0, y1, z, { plank = 0.16, thick = 0.06, color = 'timber_grey', along = 'x' } = {}) {
    if (along === 'x') {
      const n = Math.max(1, Math.round((x1 - x0) / plank));
      const w = (x1 - x0) / n;
      for (let i = 0; i < n; i++) {
        this.box(
          PAL[color],
          [x0 + w * (i + 0.5), (y0 + y1) / 2 + this.uniform(-0.02, 0.02), z + this.uniform(-0.008, 0.008)],
          [w * 0.92, (y1 - y0) * this.uniform(0.97, 1.02), thick],
          {
            rot: [this.uniform(-0.02, 0.02), 0, this.uniform(-0.02, 0.02)],
            jit: 0.09,
          },
        );
      }
      for (const yy of [y0 + 0.06, y1 - 0.06])
        this.box(PAL.timber_dark, [(x0 + x1) / 2, yy, z - thick], [x1 - x0, 0.07, 0.07], { jit: 0.03 });
    } else {
      const n = Math.max(1, Math.round((y1 - y0) / plank));
      const w = (y1 - y0) / n;
      for (let i = 0; i < n; i++) {
        this.box(
          PAL[color],
          [(x0 + x1) / 2 + this.uniform(-0.02, 0.02), y0 + w * (i + 0.5), z + this.uniform(-0.008, 0.008)],
          [(x1 - x0) * this.uniform(0.97, 1.02), w * 0.92, thick],
          {
            rot: [0, this.uniform(-0.02, 0.02), this.uniform(-0.02, 0.02)],
            jit: 0.09,
          },
        );
      }
      for (const xx of [x0 + 0.06, x1 - 0.06])
        this.box(PAL.timber_dark, [xx, (y0 + y1) / 2, z - thick], [0.07, y1 - y0, 0.07], { jit: 0.03 });
    }
  }

  rail(a, b, z, { h = 0.28, posts = null, color = 'timber' } = {}) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    const n = posts || Math.max(2, Math.trunc(L / 0.45) + 1);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      this.box(PAL[color], [a[0] + dx * t, a[1] + dy * t, z + h / 2], [0.045, 0.045, h], {
        lean: 0.04,
        jit: 0.06,
      });
    }
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    this.box(PAL.trim, [mx, my, z + h], [L, 0.05, 0.04], { rot: [0, 0, ang], jit: 0.05 });
    this.box(PAL[color], [mx, my, z + h * 0.5], [L, 0.03, 0.03], { rot: [0, 0, ang], jit: 0.05 });
  }

  lantern([x, y, z], size = 0.09, hang = false, cord = null) {
    this.box(PAL.iron, [x, y, z + size * 0.75], [size * 0.9, size * 0.9, size * 0.18], { jit: 0.02 });
    this.box(PAL.glow, [x, y, z], [size * 0.7, size * 0.7, size * 1.05], { mat: 'glow', jit: 0 });
    this.box(PAL.iron, [x, y, z - size * 0.6], [size * 0.8, size * 0.8, size * 0.12], { jit: 0.02 });
    if (hang) {
      // a cord from the lantern cap up to what it hangs from (cord = its length above the cap)
      const len = cord ?? size * 0.6;
      this.box(PAL.iron, [x, y, z + size * 0.84 + len / 2], [0.015, 0.015, len + 0.02], { jit: 0 });
    }
  }

  lamppost(x, y, z, h = 0.7) {
    this.box(PAL.iron, [x, y, z + h / 2], [0.04, 0.04, h], { lean: 0.03 });
    this.box(PAL.iron, [x + 0.08, y, z + h - 0.02], [0.18, 0.03, 0.03]);
    this.lantern([x + 0.16, y, z + h - 0.12], 0.085, true);
  }

  /** A window on a wall that faces +y (facing=0), +x (pi/2), -y (pi) or -x (-pi/2). */
  window(x, y, z, w, h, facing, { frame = PAL.timber_dark, lit = true } = {}) {
    const n = [-Math.sin(facing), Math.cos(facing)];
    const at = (k) => [x + n[0] * k, y + n[1] * k];
    const r = [0, 0, facing];
    this.box(frame, [...at(0.01), z], [w + 0.06, 0.02, h + 0.06], { rot: r, jit: 0.03 });
    this.box(lit ? PAL.glow : 0x253a42, [...at(0.022), z], [w, 0.02, h], {
      rot: r,
      mat: lit ? 'glow' : 'paint',
      jit: 0,
    });
    this.box(PAL.trim, [...at(0.03), z - h / 2 - 0.04], [w * 1.3, 0.05, 0.035], { rot: r, jit: 0.05 });
  }

  battens(P, w, d, h, facing, step = 0.28) {
    const n = Math.max(2, Math.trunc(w / step));
    for (let i = 1; i < n; i++) {
      const bx = -w / 2 + (i * w) / n;
      for (const sy of [-1, 1])
        this.box(PAL.timber_dark, P(bx, sy * (d / 2 + 0.008), h / 2), [0.025, 0.016, h * 0.96], {
          rot: [0, 0, facing],
          jit: 0.08,
        });
    }
  }

  house(
    x,
    y,
    z,
    w,
    d,
    h,
    {
      wall = 'timber',
      roof = 'copper',
      facing = 0,
      floors = 1,
      chimney = true,
      windows = 2,
      overhang = 0.12,
      pitch = 0.62,
      sag = 0.025,
      door = true,
      gableWindows = true,
      chimneySide = 1,
    } = {},
  ) {
    const rng = this.rng;
    const c = Math.cos(facing);
    const s = Math.sin(facing);
    const P = (px, py, pz) => [x + c * px - s * py, y + s * px + c * py, z + pz];
    const lean = this.uniform(-0.02, 0.02);
    this.box(PAL[wall], P(0, 0, h / 2), [w, d, h], { rot: [0, lean, facing], jit: 0.05 });
    this.box(PAL.timber_dark, P(0, 0, 0.05), [w + 0.05, d + 0.05, 0.1], { rot: [0, 0, facing], jit: 0.04 });
    this.battens(P, w, d, h, facing);
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        this.box(PAL.trim, P((sx * w) / 2, (sy * d) / 2, h / 2), [0.05, 0.05, h], {
          rot: [0, 0, facing],
          jit: 0.05,
        });
    if (floors > 1)
      this.box(PAL.trim, P(0, d / 2 + 0.01, h * 0.52), [w + 0.04, 0.04, 0.05], {
        rot: [0, 0, facing],
        jit: 0.04,
      });
    const rise = (w / 2) * pitch;
    this.prism(PAL[wall], P(0, 0, h), w, rise, d, { rot: [0, 0, facing] });
    const slope = Math.atan2(rise, w / 2);
    const half = Math.hypot(w / 2 + overhang, rise + overhang * pitch);
    for (const side of [-1, 1]) {
      const cx = side * (w / 4 - overhang * 0.1);
      const cz = h + rise / 2 + 0.05;
      const tilt = side * slope;
      this.box(PAL[roof], P(cx, 0, cz), [half, d + overhang * 2, 0.07], {
        rot: [this.uniform(-sag, sag), tilt, facing],
        jit: 0.07,
      });
      for (const sy of [-1, 1])
        this.box(PAL.trim, P(cx, sy * (d / 2 + overhang), cz + 0.02), [half, 0.04, 0.06], {
          rot: [0, tilt, facing],
          jit: 0.05,
        });
    }
    this.box(
      roof === 'copper' ? PAL.copper_light : PAL.trim,
      P(0, 0, h + rise + 0.06),
      [0.08, d + overhang * 2.1, 0.06],
      { rot: [this.uniform(-sag, sag), 0, facing], jit: 0.05 },
    );
    for (let fl = 0; fl < floors; fl++) {
      const zc = (h * (fl + 0.55)) / floors;
      for (let i = 0; i < windows; i++) {
        let wx = (i - (windows - 1) / 2) * (w / Math.max(windows, 1)) * 0.95;
        if (door && fl === 0 && windows % 2 === 1 && i === Math.trunc(windows / 2)) continue;
        if (door && fl === 0 && windows === 2) wx *= 1.15;
        const lit = rng() < 0.85;
        const [fx, fy, fz] = P(wx, d / 2, zc);
        this.window(fx, fy, fz, 0.16, 0.22 / Math.max(1, floors * 0.8), facing, { lit });
        const [bx, by, bz] = P(wx * 0.8, -d / 2, zc);
        this.window(bx, by, bz, 0.15, 0.2 / Math.max(1, floors * 0.8), facing + Math.PI, {
          lit: rng() < 0.5,
        });
      }
      const [sx, sy, sz] = P(w / 2, 0, zc);
      this.window(sx, sy, sz, 0.14, 0.18 / Math.max(1, floors * 0.8), facing - Math.PI / 2, {
        lit: rng() < 0.6,
      });
    }
    if (gableWindows) {
      const [gx, gy, gz] = P(0, d / 2, h + rise * 0.35);
      this.window(gx, gy, gz, 0.11, 0.12, facing, { lit: true });
    }
    if (door) {
      const [dx, dy, dz] = P(0, d / 2 + 0.015, 0.19);
      this.box(PAL.tar, [dx, dy, dz], [0.17, 0.03, 0.36], { rot: [0, 0, facing], jit: 0.04 });
      this.lantern(P(0.16, d / 2 + 0.03, 0.36), 0.06);
    }
    if (chimney) {
      const [cx, cy, cz] = P(w * 0.22 * chimneySide, -d * 0.18, h + rise * 0.7);
      this.box(PAL.brick, [cx, cy, cz], [0.14, 0.14, rise * 0.9 + 0.2], {
        rot: [0, 0, facing],
        lean: 0.03,
        jit: 0.06,
      });
      this.box(PAL.stone_dark, [cx, cy, cz + rise * 0.45 + 0.11], [0.18, 0.18, 0.05], {
        rot: [0, 0, facing],
        jit: 0.04,
      });
      return [cx, cy, cz + rise * 0.45 + 0.14];
    }
    return null;
  }

  // ---- output ---------------------------------------------------------------------------
  /** The Sculta-Pipe source: one part per (material, colour, jitter), at most CHUNK shapes each. */
  sculta() {
    const lines = [`# ${this.name}: generated by packages/assets/studio/kit.mjs, do not edit`];
    for (const [key, shapes] of [...this.parts].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const part = key.split('_')[1];
      const color = part.startsWith('f') ? '808080' : part;
      const rgb = [0, 2, 4].map((i) => (parseInt(color.slice(i, i + 2), 16) / 255).toFixed(4));
      for (let i = 0; i < shapes.length; i += CHUNK) {
        const chunk = shapes.slice(i, i + CHUNK);
        lines.push(
          `${this.name}__${key}_${i / CHUNK} = [${chunk.join(', ')}] | mat("${key}", color=(${rgb.join(',')})) | flat()`,
        );
      }
    }
    return `${lines.join('\n')}\n`;
  }
}
