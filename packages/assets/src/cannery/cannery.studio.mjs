// Saltworks Cannery: the derelict packing hall, as a small kit of its own. An abandoned fish cannery:
// split plank walls with boards gone, a tin roof with sheets missing, a loading door hanging off its
// runner, and inside it the packing bench, crates and hanging hooks left where they were.
//
// Placed from apps/web/src/app/world/stage/models/saltworks-cannery-layout.json together with pieces
// of the Millhaven and Bellwatch kits. Each piece is built around its own origin with its floor at 0
// and faces the bay along -Y (game +z). 1 unit is about 3.5 m. Look rules: docs/design/model-style.md.
//
// Build: scripts/assets/build.sh cannery

import { PAL, Piece } from '../../studio/kit.mjs';

const PI = Math.PI;
// weathered boards: silvered, salt-bleached, damp and rot-dark
const PLANK = [0x6e6458, 0x7d7568, 0x584a3e, 0x66594a, 0x4a3c32];
const PALE = [0x8a806d, 0x877d6b, 0x8d836f, 0x756b5a]; // old limewash on the inside, readable in shade
const TIN = [0x5b5450, 0x6e2f20, 0x4a5250, 0x7a4630, 0x66605a]; // rusting sheet
const GAP = 0.014;

const W = 2.3;
const D = 1.8;
const WALL = 1.0;
const RISE = 0.55;
const EAVE = 0.1;

/**
 * A run of upright boards from `from` to `to` along one wall. `at(u, z)` places a point; `top(u)` is
 * the wall's height there; `holes` are [u0, u1, z0, z1] openings; `gone` boards are missing outright
 * and `broken` ones snapped off short.
 */
function boards(
  p,
  { from, to, at, size, top, holes = [], gone = [], broken = [], colors = PLANK, gap = GAP },
) {
  let u = from;
  for (let i = 0; u < to - 0.02; i++) {
    const w = Math.min(p.uniform(0.09, 0.17), to - u);
    const mid = u + w / 2;
    let high = top(mid) - p.uniform(0, 0.03);
    if (broken.includes(i)) high *= p.uniform(0.35, 0.7);
    let spans = [[0, high]];
    for (const [u0, u1, z0, z1] of holes) {
      if (u + w <= u0 + 0.02 || u >= u1 - 0.02) continue;
      spans = spans.flatMap(([a, b]) =>
        [
          [a, Math.min(b, z0)],
          [Math.max(a, z1), b],
        ].filter(([c, d]) => d - c > 0.03),
      );
    }
    const color = colors[Math.floor(p.uniform(0, colors.length))];
    if (!gone.includes(i))
      for (const [a, b] of spans) p.box(color, at(mid, (a + b) / 2), size(w - gap, b - a), { jit: 0.14 });
    u += w;
  }
}

/** A pane in its opening: sill, head, jambs, a cross bar, and the glass (dark or lit by the game). */
function pane(p, x, y, z, w, h) {
  p.window(x, y, z, w, h, PI, { frame: PAL.timber_dark });
  p.box(PAL.timber_dark, [x, y - 0.036, z + h * 0.08], [w + 0.02, 0.016, 0.022], { jit: 0.04 });
  p.box(PAL.timber_dark, [x + w * 0.04, y - 0.036, z], [0.022, 0.016, h + 0.02], { jit: 0.04 });
}

export default function build() {
  const pieces = [];
  const piece = (name, seed) => {
    const p = new Piece(name, seed);
    pieces.push(p);
    return p;
  };

  const rise = (x) => WALL + RISE * Math.max(0, 1 - Math.abs(x) / (W / 2));
  const front = -D / 2;

  // --- The hall's walls -------------------------------------------------------------------------
  {
    const p = piece('hall', 11);
    p.box(PAL.timber_dark, [0, 0, 0.015], [W + 0.06, D + 0.06, 0.04], { jit: 0.05 });
    // front: the loading doorway and two windows; boards are gone at both corners
    const door = [-0.5, 0.42, 0, 0.84];
    const holes = [door, [-0.98, -0.66, 0.36, 0.72], [0.62, 0.98, 0.34, 0.74]];
    boards(p, {
      from: -W / 2,
      to: W / 2,
      at: (u, z) => [u, front, z],
      size: (w, h) => [w, 0.045, h],
      top: () => WALL,
      holes,
      gone: [1, 15],
      broken: [13],
    });
    // back: pale inside boards, whole, so nothing bright shows behind the lamp and bench
    boards(p, {
      from: -W / 2,
      to: W / 2,
      at: (u, z) => [u, D / 2, z],
      size: (w, h) => [w, 0.045, h],
      top: () => WALL,
      colors: PALE,
      gap: -0.004,
    });
    for (const sx of [-1, 1]) {
      boards(p, {
        from: -D / 2,
        to: D / 2,
        at: (u, z) => [(sx * W) / 2, u, z],
        size: (w, h) => [0.045, w, h],
        top: () => WALL,
        holes: sx < 0 ? [[-0.3, 0.12, 0.4, 0.74]] : [],
        gone: sx > 0 ? [6] : [9],
        broken: sx > 0 ? [7] : [],
      });
      for (const sy of [-1, 1])
        p.box(PAL.timber_dark, [(sx * W) / 2, (sy * D) / 2, WALL / 2], [0.11, 0.11, WALL + 0.02], {
          lean: 0.015,
          jit: 0.05,
        });
      // wall plates front and back carry the gables, side plates tie them
      p.box(PAL.timber_dark, [(sx * W) / 2, 0, WALL], [0.08, D, 0.07], { jit: 0.05 });
    }
    for (const sy of [-1, 1])
      p.box(PAL.timber_dark, [0, (sy * D) / 2, WALL], [W + 0.04, 0.08, 0.08], { jit: 0.05 });
    // gables: boards cut to the pitch; the front one has lost a few, and carries a small window
    boards(p, {
      from: -W / 2 + 0.05,
      to: W / 2 - 0.05,
      at: (u, z) => [u, front, WALL + z],
      size: (w, h) => [w, 0.04, h],
      top: (u) => rise(u) - WALL,
      holes: [[-0.14, 0.14, 0.12, 0.36]],
      gone: [3, 11],
    });
    boards(p, {
      from: -W / 2 + 0.05,
      to: W / 2 - 0.05,
      at: (u, z) => [u, D / 2, WALL + z],
      size: (w, h) => [w, 0.04, h],
      top: (u) => rise(u) - WALL,
      gone: [8],
      colors: PALE,
    });
    pane(p, 0, front - 0.005, WALL + 0.24, 0.22, 0.18);
    // the two front windows: the left one broken out, the right one boarded across, glass teeth in both
    for (const x of [-0.99, -0.65])
      p.box(PAL.timber_dark, [x, front - 0.01, 0.54], [0.045, 0.06, 0.4], { jit: 0.05 });
    for (const z of [0.35, 0.73])
      p.box(PAL.timber_dark, [-0.82, front - 0.01, z], [0.38, 0.07, 0.035], { jit: 0.05 });
    p.box(PAL.timber_dark, [-0.86, front - 0.012, 0.55], [0.025, 0.02, 0.38], {
      rot: [0, 0.3, 0],
      jit: 0.05,
    });
    for (const [x, s] of [
      [-0.94, 0.12],
      [-0.72, 0.08],
    ])
      p.box(0x34505a, [x, front - 0.008, 0.36 + s / 2], [0.09, 0.012, s], { taper: 0.1, jit: 0.08 });
    for (const [z, a] of [
      [0.42, 0.16],
      [0.56, -0.22],
      [0.68, 0.08],
    ])
      p.box(PLANK[2], [0.8, front - 0.035, z], [0.5, 0.025, 0.07], { rot: [0, a, 0], jit: 0.12 });
    for (const [x, s] of [
      [0.66, 0.1],
      [0.92, 0.07],
    ])
      p.box(0x34505a, [x, front - 0.01, 0.34 + s / 2], [0.08, 0.012, s], { taper: 0.1, jit: 0.08 });
    p.box(PAL.timber_dark, [0.8, front - 0.02, 0.33], [0.44, 0.07, 0.035], { jit: 0.05 });
    // door posts, lintel, the runner and the door slid half off it
    for (const x of [door[0], door[1]])
      p.box(PAL.timber_dark, [x, front - 0.01, 0.43], [0.08, 0.08, 0.86], { jit: 0.05 });
    p.box(PAL.timber_dark, [(door[0] + door[1]) / 2, front - 0.01, 0.86], [1.06, 0.09, 0.08], { jit: 0.05 });
    p.box(PAL.rust_dark, [0.1, front - 0.07, 0.93], [1.3, 0.04, 0.035], { jit: 0.06 });
    for (let i = 0; i < 4; i++)
      p.box(
        PLANK[(i * 2) % 5],
        [0.5 + i * 0.11, front - 0.08 - i * 0.003, 0.49 - i * 0.012],
        [0.095, 0.03, 0.86],
        {
          rot: [0, 0.09, 0],
          jit: 0.14,
        },
      );
    p.box(PAL.rust_dark, [0.66, front - 0.1, 0.66], [0.46, 0.02, 0.05], { rot: [0, 0.09, 0], jit: 0.08 });
    // a faded name board, one end fallen
    p.box(PALE[1], [-0.18, front - 0.06, 1.0], [0.86, 0.03, 0.14], { rot: [0, 0.13, 0], jit: 0.1 });
    for (const [x, w] of [
      [-0.46, 0.1],
      [-0.28, 0.14],
      [-0.06, 0.07],
      [0.08, 0.12],
    ])
      p.box(PAL.rust_dark, [x, front - 0.078, 1.0 - (x + 0.18) * 0.13], [w, 0.012, 0.055], {
        rot: [0, 0.13, 0],
        jit: 0.12,
      });
    // weed and wet along the foot
    for (const [x, w] of [
      [-0.92, 0.3],
      [0.62, 0.2],
      [1.0, 0.16],
    ])
      p.box(PAL.moss, [x, front - 0.028, 0.06], [w, 0.02, 0.09], { taper: 0.6, jit: 0.12 });
  }

  // --- The tin roof: sheets down both pitches, some gone, one slipped, rafters bare beneath --------
  {
    const p = pieces[0];
    const half = W / 2 + EAVE;
    const slope = Math.atan2(RISE, W / 2);
    const long = Math.hypot(half, RISE * (half / (W / 2)));
    const z = (x) => rise(x) + 0.0 - (Math.abs(x) > W / 2 ? (Math.abs(x) - W / 2) * Math.tan(slope) : 0);
    p.box(PAL.timber_dark, [0, 0, WALL + RISE], [0.07, D + 0.26, 0.07], { jit: 0.05 });
    for (const sx of [-1, 1]) {
      const cx = (sx * half) / 2;
      // rafters
      for (let k = 0; k < 6; k++) {
        const y = -D / 2 + (k * D) / 5;
        p.box(PAL.timber_dark, [cx, y, z(cx) - 0.01], [long, 0.045, 0.05], {
          rot: [0, sx * slope, 0],
          jit: 0.08,
        });
      }
      // sheets run down the pitch; uneven widths, two courses
      let y = -D / 2 - 0.12;
      for (let i = 0; y < D / 2 + 0.1; i++) {
        const w = Math.min(p.uniform(0.17, 0.27), D / 2 + 0.12 - y);
        for (const course of [0, 1]) {
          const hole = sx < 0 ? (i === 2 && course === 0) || i === 3 : i === 5 && course === 1;
          if (hole) continue;
          const slip = sx > 0 && i === 1 && course === 1 ? 0.12 : 0;
          const x = sx * (half * (course ? 0.75 : 0.25) + slip);
          p.box(
            TIN[Math.floor(p.uniform(0, TIN.length))],
            [x, y + w / 2, z(x) + 0.028 + course * 0.006],
            [long / 2 + 0.03, w - 0.008, 0.02],
            {
              rot: [p.uniform(-0.03, 0.03), sx * slope, slip * 0.8],
              jit: 0.14,
            },
          );
        }
        y += w;
      }
    }
    // a collapsed vent hood astride the ridge
    p.box(PLANK[4], [0.45, 0.15, rise(0.45) + 0.08], [0.3, 0.4, 0.14], { rot: [0, 0.18, 0], jit: 0.1 });
    p.box(TIN[1], [0.45, 0.15, rise(0.45) + 0.17], [0.42, 0.52, 0.025], { rot: [0.1, 0.26, 0], jit: 0.1 });
  }

  // --- Left behind inside: bench, crates, the hook rail, one lamp still burning -------------------
  {
    const p = piece('hall_inside', 13);
    p.box(PAL.timber, [0, 0, 0.012], [W - 0.12, D - 0.12, 0.03], { jit: 0.08 });
    // packing bench with a tin top, one leg short
    p.box(PALE[1], [-0.12, 0.3, 0.34], [0.86, 0.32, 0.05], { rot: [0, 0.04, 0], jit: 0.08 });
    for (const [x, y] of [
      [-0.5, 0.18],
      [-0.5, 0.42],
      [0.26, 0.42],
    ])
      p.box(PAL.timber_dark, [x, y, 0.17], [0.05, 0.05, 0.34], { jit: 0.05 });
    p.box(PAL.timber_dark, [0.3, 0.14, 0.05], [0.05, 0.3, 0.05], { rot: [0, 0, 0.7], jit: 0.05 });
    p.box(PAL.timber_dark, [0.26, 0.2, 0.17], [0.05, 0.05, 0.3], { jit: 0.05 });
    for (const [x, s] of [
      [-0.36, 0.14],
      [-0.14, 0.11],
    ])
      p.box(PAL.iron, [x, 0.3, 0.36 + s * 0.3], [s, s, s * 0.6], { rot: [0, 0, x], jit: 0.08 });
    // stacked fish crates against the back, one toppled
    for (const [x, y, z, s, a] of [
      [0.74, 0.55, 0.14, 0.26, 0.1],
      [0.76, 0.55, 0.375, 0.24, -0.15],
      [0.47, 0.58, 0.12, 0.22, -0.05],
      [-0.82, 0.5, 0.13, 0.25, 0.3],
      [0.7, -0.35, 0.1, 0.19, 0.6],
    ]) {
      p.box(PAL.trim, [x, y, z], [s, s, s * 0.92], { rot: [0, 0, a], jit: 0.12 });
      p.box(PAL.timber_dark, [x, y, z], [s + 0.012, s + 0.012, 0.03], { rot: [0, 0, a], jit: 0.05 });
    }
    // the hook rail across the hall, its chains and empty hooks hanging at uneven heights
    for (const sx of [-1, 1])
      p.box(PAL.timber_dark, [sx * 0.62, -0.05, 0.46], [0.06, 0.06, 0.9], { jit: 0.05 });
    p.box(PAL.iron, [0, -0.05, 0.9], [1.3, 0.04, 0.04], { jit: 0.03 });
    for (const [x, len] of [
      [-0.44, 0.22],
      [-0.27, 0.34],
      [-0.05, 0.18],
      [0.16, 0.3],
      [0.34, 0.25],
    ]) {
      p.box(PAL.iron, [x, -0.05, 0.9 - len / 2], [0.014, 0.014, len], { jit: 0 });
      p.box(PAL.iron, [x + 0.025, -0.05, 0.9 - len], [0.065, 0.02, 0.02], { jit: 0 });
      p.box(PAL.iron, [x + 0.052, -0.05, 0.9 - len + 0.025], [0.018, 0.02, 0.05], { jit: 0 });
    }
    // the one lamp: a storm lantern on an arm off the rail, low over the bench where the doorway
    // shows it. LAMP in shaders/poiGlb.ts is this spot; the game pools its light there per pixel.
    p.box(PAL.iron, [0, -0.13, 0.89], [0.03, 0.18, 0.03], { jit: 0.02 });
    p.lantern([0, -0.2, 0.59], 0.17, true, 0.13);
    // a chain from the cap up over the arm: links broad enough to see, turned one across the next
    for (let i = 0; i < 5; i++)
      p.box(PAL.brass, [0, -0.2, 0.74 + i * 0.033], i % 2 ? [0.028, 0.06, 0.038] : [0.06, 0.028, 0.038], {
        jit: 0.04,
      });
    p.box(PAL.iron, [0, -0.2, 0.9], [0.06, 0.05, 0.04], { jit: 0.02 });
    p.box(PAL.iron, [0, -0.263, 0.59], [0.13, 0.008, 0.014], { jit: 0 });
    for (const dx of [-0.062, 0.062])
      for (const dy of [-0.062, 0.062])
        p.box(PAL.iron, [dx, -0.2 + dy, 0.59], [0.014, 0.014, 0.21], { jit: 0 });
  }

  // --- The office: a small lean-to shack, windows boarded up ------------------------------------
  {
    const p = piece('office', 14);
    const [w, d, h, r] = [0.95, 0.75, 0.66, 0.34];
    p.box(PAL.timber_dark, [0, 0, 0.015], [w + 0.06, d + 0.06, 0.04], { jit: 0.05 });
    for (const sy of [-1, 1])
      boards(p, {
        from: -w / 2,
        to: w / 2,
        at: (u, z) => [u, (sy * d) / 2, z],
        size: (bw, bh) => [bw, 0.04, bh],
        top: (u) => h + r * (1 - Math.abs(u) / (w / 2)),
        holes: sy < 0 ? [[0.04, 0.34, 0.24, 0.52]] : [],
        gone: sy > 0 ? [2] : [],
      });
    for (const sx of [-1, 1]) {
      boards(p, {
        from: -d / 2,
        to: d / 2,
        at: (u, z) => [(sx * w) / 2, u, z],
        size: (bw, bh) => [0.04, bw, bh],
        top: () => h,
      });
      for (const sy of [-1, 1])
        p.box(PAL.timber_dark, [(sx * w) / 2, (sy * d) / 2, h / 2], [0.07, 0.07, h + 0.02], { jit: 0.05 });
    }
    pane(p, 0.19, -d / 2 - 0.005, 0.38, 0.24, 0.22);
    for (const [z, a] of [
      [0.33, 0.2],
      [0.45, -0.12],
    ])
      p.box(PLANK[0], [0.19, -d / 2 - 0.045, z], [0.4, 0.02, 0.06], { rot: [0, a, 0], jit: 0.12 });
    p.box(PAL.tar, [-0.22, -d / 2 - 0.03, 0.24], [0.22, 0.025, 0.46], { rot: [0, -0.05, 0], jit: 0.06 });
    const slope = Math.atan2(r, w / 2);
    const long = Math.hypot(w / 2 + 0.09, r * (1 + 0.18 / w));
    p.box(PAL.timber_dark, [0, 0, h + r], [0.06, d + 0.2, 0.06], { jit: 0.05 });
    for (const sx of [-1, 1]) {
      const cx = sx * (w / 4 + 0.045);
      const cz = h + r - cx * sx * Math.tan(slope) + 0.035;
      for (let i = 0; i < 4; i++) {
        if (sx < 0 && i === 2) {
          p.box(PAL.timber_dark, [cx, -d / 2 + 0.06 + i * 0.22, cz - 0.02], [long, 0.04, 0.04], {
            rot: [0, sx * slope, 0],
          });
          continue;
        }
        p.box(
          TIN[(i * 2 + (sx > 0 ? 1 : 0)) % TIN.length],
          [cx, -d / 2 + 0.015 + i * 0.24, cz + (i % 2) * 0.006],
          [long, 0.23, 0.02],
          {
            rot: [p.uniform(-0.04, 0.04), sx * slope, 0],
            jit: 0.14,
          },
        );
      }
    }
  }

  // --- Out on the quay: a gutting table and a sagging drying frame with torn net --------------------
  {
    const p = piece('gantry', 15);
    for (const x of [-0.55, 0.55])
      p.box(PAL.timber_dark, [x, 0.12, 0.36], [0.055, 0.055, 0.72], { lean: 0.07, jit: 0.06 });
    p.box(PAL.timber, [0, 0.12, 0.68], [1.24, 0.045, 0.045], { rot: [0, 0.05, 0], jit: 0.06 });
    for (const [x, len] of [
      [-0.34, 0.2],
      [-0.2, 0.3],
      [-0.08, 0.14],
    ])
      p.box(PAL.rope, [x, 0.12, 0.68 - x * 0.05 - len / 2], [0.09, 0.012, len], {
        taper: 0.3,
        rot: [PI, 0, 0],
        jit: 0.14,
      });
    for (const [x, len] of [
      [0.2, 0.2],
      [0.36, 0.28],
    ]) {
      p.box(PAL.iron, [x, 0.12, 0.67 - x * 0.05 - len / 2], [0.012, 0.012, len], { jit: 0 });
      p.box(PAL.iron, [x + 0.02, 0.12, 0.67 - x * 0.05 - len], [0.055, 0.018, 0.018], { jit: 0 });
    }
    // the table has lost a leg and tipped
    p.box(PALE[3], [-0.05, -0.12, 0.2], [0.7, 0.26, 0.045], { rot: [0, 0.2, 0], jit: 0.1 });
    p.box(PAL.timber_dark, [-0.34, -0.12, 0.13], [0.045, 0.22, 0.26], { jit: 0.05 });
    p.box(PAL.timber_dark, [0.22, -0.12, 0.06], [0.045, 0.22, 0.14], { jit: 0.05 });
    p.cyl(PAL.rust_dark, [0.44, -0.12, 0.1], 0.08, 0.09, 0.2, { seg: 8, jit: 0.08 });
  }

  return pieces;
}
