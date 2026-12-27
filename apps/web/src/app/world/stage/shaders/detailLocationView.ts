import {
  Group,
  Mesh,
  type MeshBasicNodeMaterial,
  type MeshStandardNodeMaterial,
  Vector3,
} from 'three/webgpu';
import type { DetailLocation } from '../engine/detailLocations';
import { cleanupAll } from '../engine/sceneRegistry';
import type { LandmarkKit } from './landmarks';

/** Native view of the same decoded detail kit on either backend. It owns the four geometries;
 * the caller owns paint/glow materials and physical registrations. No career state. */
export function createDetailLocationView(
  model: LandmarkKit,
  site: { x: number; height: number; z: number },
  location: DetailLocation,
  paint: MeshStandardNodeMaterial,
  glowMaterial: MeshBasicNodeMaterial,
) {
  const group = new Group();
  group.name = location.id;
  group.userData.locationId = location.id;
  group.position.set(site.x, site.height, site.z);
  group.rotation.y = location.yaw;
  group.scale.setScalar(location.scale);
  group.userData.measure = 'far';
  const body = new Mesh(model.paint, paint);
  body.castShadow = true;
  body.receiveShadow = true;
  const glow = new Mesh(model.glow, glowMaterial);
  group.add(body, glow);
  let distant = false;
  let disposed = false;
  return {
    group,
    body,
    updateDetail(x: number, y: number, z: number) {
      const next = Math.hypot(x - site.x, y - site.height, z - site.z) > (distant ? 30 : 34);
      if (next === distant) return;
      distant = next;
      const level = distant ? model.far : model;
      body.geometry = level.paint;
      glow.geometry = level.glow;
    },
    beacon() {
      if (!model.beacon) return undefined;
      group.updateWorldMatrix(true, false);
      return new Vector3(...model.beacon).applyMatrix4(group.matrixWorld);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanupAll([
        () => group.removeFromParent(),
        ...[model.paint, model.glow, model.far.paint, model.far.glow].map((g) => () => g.dispose()),
      ]);
    },
  };
}
