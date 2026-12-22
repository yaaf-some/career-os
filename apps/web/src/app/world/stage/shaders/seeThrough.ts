import {
  cameraPosition,
  dot,
  float,
  fract,
  length,
  max,
  positionWorld,
  screenCoordinate,
  smoothstep,
  vec2,
  vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';

/** Angular radius of the window around the hull, and how close to the boat it stops. */
const WINDOW_RADIUS = 0.13;
const HULL_MARGIN = 0.9;

/** A dithered window through whatever stands between the eye and the hull, so the camera
 * can hold its distance behind a rock instead of jumping in (#647). */
export function seeThrough(boatXZ: Node<'vec2'>): Node<'bool'> {
  const ray = vec3(boatXZ.x, float(0.6), boatXZ.y).sub(cameraPosition);
  const reach = max(length(ray), float(0.001));
  const dir = ray.div(reach);
  const toFragment = positionWorld.sub(cameraPosition);
  const along = dot(toFragment, dir);
  const off = length(toFragment.sub(dir.mul(along)));
  const radius = max(along, float(0)).mul(WINDOW_RADIUS);
  // 0 in the middle of the window, 1 outside it; the rim dithers between the two.
  const rim = smoothstep(radius.mul(0.65), radius, off);
  const beyond = smoothstep(reach.mul(HULL_MARGIN - 0.1), reach.mul(HULL_MARGIN), along);
  const noise = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189));
  return max(rim, beyond).greaterThan(noise);
}
