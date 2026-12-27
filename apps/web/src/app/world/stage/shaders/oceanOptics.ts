import { dot, vec2 } from 'three/tsl';
import type { Node } from 'three/webgpu';

/** Optics, not physics: world-fixed wind coordinates independent of the viewer. */
export function worldWaterAxes(at: Node<'vec2'>) {
  const wind = vec2(0.42, 0.907524);
  const cross = vec2(-0.907524, 0.42);
  return { wind, cross, along: dot(at, wind), across: dot(at, cross) };
}
