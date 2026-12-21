// WaterLine cove pine (S2-10): the three-tier coastal conifer the cliffs and towns carry, on the
// studio path in place of the generated cone geometry. Base of the trunk at z = -0.08, leader at 1.22,
// about 0.7 wide at the skirt, exactly the envelope the generated pine had so the placements stay.
// The game instances it and rebuilds flat normals; only the shape matters, the sea tints it.

import { Piece } from '../../studio/kit.mjs';

const BARK = 0x4a3426;
const NEEDLE = 0x17322d;
const NEEDLE_LO = 0x10261f;

function pine() {
  const p = new Piece('pine', 31);
  // trunk, rooted below the lowest tier
  p.cyl(BARK, [0, 0, 0.09], 0.065, 0.045, 0.34, { seg: 5, jit: 0.025 });
  // three tiers, each a faceted skirt overlapping the one below
  const tiers = [
    { z: 0.45, r: 0.36, h: 0.46, c: NEEDLE_LO, seg: 6 },
    { z: 0.72, r: 0.29, h: 0.45, c: NEEDLE, seg: 6 },
    { z: 1.0, r: 0.2, h: 0.44, c: NEEDLE, seg: 5 },
  ];
  for (const t of tiers)
    p.cyl(t.c, [0, 0, t.z], t.r, 0.012, t.h, { seg: t.seg, rot: [0, 0, 0.3], jit: 0.07 });
  return p;
}

export const finishOptions = { normals: false, levels: 16 };

export default function make() {
  return [pine()];
}
