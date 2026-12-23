import { cameraPosition, dot, float, length, max, positionWorld, smoothstep, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';

/** Angular radius of the window around the hull. */
const WINDOW_RADIUS = 0.13;

/** A soft window through mist in front of the hull, up to just behind the boat. Solid scenery is not
 * cut: the camera moves clear of it (engine/cameraClear.ts) and the hull shows as an outline. */
export function seeThroughFade(boatXZ: Node<'vec2'>): Node<'float'> {
  const ray = vec3(boatXZ.x, float(0.6), boatXZ.y).sub(cameraPosition);
  const reach = max(length(ray), float(0.001));
  const dir = ray.div(reach);
  const toFragment = positionWorld.sub(cameraPosition);
  const along = dot(toFragment, dir);
  const off = length(toFragment.sub(dir.mul(along)));
  const radius = max(along, float(0)).mul(WINDOW_RADIUS);
  const rim = smoothstep(radius.mul(0.45), radius.mul(1.15), off);
  return max(rim, smoothstep(reach.add(0.6), reach.add(2.4), along));
}
