import { abs, dot, float, normalView, positionViewDirection, vec3 } from 'three/tsl';
import { AdditiveBlending, GreaterDepth, Mesh, MeshBasicNodeMaterial, type Object3D } from 'three/webgpu';

/** Draw order: scenery (0), then the ghost, then the trawler, so only scenery can set the ghost off. */
const GHOST_ORDER = 0.25;
const HULL_ORDER = 0.5;

/** A faint pale outline of the trawler wherever something stands in front of it: its depth test is
 * reversed, so it shows only behind things. Call once the hull model is under `boat`. */
export function addHullGhost(boat: Object3D, model: Object3D): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({
    blending: AdditiveBlending,
    depthWrite: false,
    depthFunc: GreaterDepth,
  });
  // Brightest where a face turns away from the eye, so it reads as an outline rather than a shape.
  const rim = float(1).sub(abs(dot(normalView, positionViewDirection)));
  material.colorNode = vec3(0.55, 0.68, 0.72).mul(rim.mul(rim).mul(rim).mul(0.34).add(0.025));
  const hull: Mesh[] = [];
  model.traverse((o) => {
    if (o instanceof Mesh) hull.push(o);
  });
  for (const mesh of hull) {
    const ghost = new Mesh(mesh.geometry, material);
    ghost.renderOrder = GHOST_ORDER;
    mesh.add(ghost);
  }
  boat.traverse((o) => {
    if (o instanceof Mesh && o.renderOrder === 0) o.renderOrder = HULL_ORDER;
  });
  return material;
}
