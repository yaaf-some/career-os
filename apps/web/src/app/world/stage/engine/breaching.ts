import { KitCollision } from './collision';

type Segment = { x: number; y: number; z: number; yaw: number; radius: number };

export function breachHeight(segment: Segment, i: number, time: number, breach: number) {
  return segment.y * (1 - breach) + breach * (0.08 + Math.sin(time * 1.3 - i * 0.65) * 0.23);
}

export function surfacedBody(segments: readonly Segment[], time: number, breach: number) {
  const field = new KitCollision();
  for (const [i, seg] of segments.entries()) {
    if (breachHeight(seg, i, time, breach) + seg.radius * 1.2 < -0.25) continue;
    const half = seg.radius * (3.25 - 1.55);
    const dx = half * Math.cos(seg.yaw),
      dz = -half * Math.sin(seg.yaw);
    field.addEdge({ x: seg.x - dx, z: seg.z - dz }, { x: seg.x + dx, z: seg.z + dz }, seg.radius * 1.55);
  }
  return field;
}
