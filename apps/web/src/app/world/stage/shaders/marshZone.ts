import { float, length, sin, smoothstep, vec2 } from 'three/tsl';
import type { Node } from 'three/webgpu';

/**
 * Bell Marsh (concept board C): the western shallows around the Netters Camp island. The water tint,
 * the low fog, the hanging moss and the reeds all read this one zone.
 */
export const MARSH_ZONE = { x: -25, z: 8, inner: 9, outer: 23 } as const;

/** 1 inside the marsh, 0 outside, with a ragged edge. Takes a world x/z node. */
export function marshMask(xz: Node<'vec2'>): Node<'float'> {
  const wobble = sin(xz.x.mul(0.31))
    .add(sin(xz.y.mul(0.23).add(1.7)))
    .mul(1.8);
  const range = length(xz.sub(vec2(MARSH_ZONE.x, MARSH_ZONE.z))).add(wobble);
  return float(1).sub(smoothstep(MARSH_ZONE.inner, MARSH_ZONE.outer, range));
}
