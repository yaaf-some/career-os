import { float, positionWorld, uniform, vec3 } from 'three/tsl';
import {
  DoubleSide,
  GreaterDepth,
  KeepStencilOp,
  Mesh,
  MeshBasicNodeMaterial,
  NormalBlending,
  NotEqualStencilFunc,
  type Object3D,
  ReplaceStencilOp,
} from 'three/webgpu';

/** Draw order: opaque scenery (0) and opaque boat (0.5) draw first; transparent ghost (0.25) draws
 * next against that depth buffer, before the transparent ocean (2). */
const GHOST_ORDER = 0.25;
const HULL_ORDER = 0.5;
/** Dedicated stencil bit so overlapping boat parts paint a single flat outer silhouette (no seams). */
const SILHOUETTE_BIT = 0x40;
/** Calm muted mist-slate fill at soft alpha — reads through dark basalt without glowing or popping. */
const MAX_OPACITY = 0.28;

export type HullGhost = {
  material: MeshBasicNodeMaterial;
  /** Sets normalized silhouette strength (0 hides all ghost meshes and skips drawing them). */
  setStrength: (strength: number) => void;
};

/** A soft, solid, muted silhouette of the trawler's outer shape wherever solid scenery hides most
 * of it. Uses stencil + reversed depth so overlapping hull/cabin meshes merge with zero inner seams
 * or outlines (`docs/design/art-style.md`). Call once the hull model is under `boat`. */
export function addHullGhost(boat: Object3D, model: Object3D): HullGhost {
  const uStrength = uniform(0);
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    blending: NormalBlending,
    depthWrite: false,
    depthFunc: GreaterDepth,
    side: DoubleSide,
    stencilWrite: true,
    stencilRef: SILHOUETTE_BIT,
    stencilFunc: NotEqualStencilFunc,
    stencilFuncMask: SILHOUETTE_BIT,
    stencilWriteMask: SILHOUETTE_BIT,
    stencilFail: KeepStencilOp,
    stencilZFail: KeepStencilOp,
    stencilZPass: ReplaceStencilOp,
  });
  material.colorNode = vec3(0.14, 0.17, 0.2);
  material.opacityNode = uStrength.mul(float(MAX_OPACITY));
  // Keep the submerged keel out of the silhouette.
  material.maskNode = positionWorld.y.greaterThan(0.02);

  const ghosts: Mesh[] = [];
  const hull: Mesh[] = [];
  model.traverse((o) => {
    if (o instanceof Mesh) hull.push(o);
  });
  for (const mesh of hull) {
    const ghost = new Mesh(mesh.geometry, material);
    ghost.renderOrder = GHOST_ORDER;
    ghost.visible = false;
    mesh.add(ghost);
    ghosts.push(ghost);
  }
  boat.traverse((o) => {
    if (o instanceof Mesh && o.renderOrder === 0) o.renderOrder = HULL_ORDER;
  });

  return {
    material,
    setStrength: (strength: number) => {
      const clamped = Math.max(0, Math.min(1, strength));
      uStrength.value = clamped;
      const show = clamped > 0.01;
      for (const ghost of ghosts) ghost.visible = show;
    },
  };
}
