// WaterLine marsh reeds (Bell Marsh board): one clump of leaning blades with two cattail heads. The game
// instances it along the cove shallows. Origin on the waterline; the clump is about 0.9 tall and 0.5 wide.
//
// Axes and units: +Z up, game units (about 3.5 m). Blades share a rooted base so the contact check
// sees one body; the game rebuilds flat normals and tints with the paint, so only shape and colour matter.

import { Piece } from '../../studio/kit.mjs';

const STEM = 0x6f7a2e;
const STEM_LO = 0x4a5520;
const DRY = 0x9a8a4c;
const HEAD = 0x4a3426;

function clump() {
  const p = new Piece('reeds', 41);
  // a rooted mat the blades stand in
  p.cyl(STEM_LO, [0, 0, 0.01], 0.2, 0.15, 0.08, { seg: 7, jit: 0.04 });
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + p.rng() * 0.6;
    const r = 0.05 + p.rng() * 0.1;
    const h = 0.55 + p.rng() * 0.4;
    const lean = 0.12 + p.rng() * 0.22;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    const col = i % 3 === 0 ? DRY : i % 2 ? STEM : STEM_LO;
    // blade: a thin cone leaning outward from its root, root sunk into the mat
    p.cyl(col, [x + Math.cos(a) * lean * h * 0.4, y + Math.sin(a) * lean * h * 0.4, h / 2], 0.022, 0.004, h, {
      seg: 4,
      rot: [-Math.sin(a) * lean, Math.cos(a) * lean, 0],
      jit: 0.05,
    });
  }
  // two cattail heads on stalks
  for (const [x, y, h] of [
    [0.05, 0.03, 0.95],
    [-0.07, -0.02, 0.82],
  ]) {
    p.cyl(HEAD, [x, y, h], 0.032, 0.026, 0.16, { seg: 5, jit: 0.03 });
    p.cyl(STEM, [x, y, h / 2], 0.012, 0.01, h, { seg: 4, jit: 0.02 });
  }
  return p;
}

export const finishOptions = { normals: false, levels: 12 };

export default function make() {
  return [clump()];
}
