import type { Camera, Object3D, Raycaster, Vector2 } from 'three/webgpu';

const visible = (object: Object3D): boolean => {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
};

/** Actual first visible surface wins. Never retarget to nearest fish or through an occluder. */
export function pickDockFish(
  ray: Raycaster,
  ndc: Vector2,
  camera: Camera,
  solids: Object3D[],
): number | null {
  ray.setFromCamera(ndc, camera);
  ray.far = Infinity;
  const hits = ray.intersectObjects(solids, false);
  const first = hits.find(({ object }) => visible(object));
  if (!first) return null;
  const match = /^dock_fish_([1-4])$/.exec(first.object.name);
  return match ? Number(match[1]) - 1 : null;
}
