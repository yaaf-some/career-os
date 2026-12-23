import { attribute, clamp, float, length, mix, mrt, smoothstep, type uniform, uv, vec3 } from 'three/tsl';
import {
  type BufferGeometry,
  type Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  type Object3D,
  PlaneGeometry,
  type Quaternion,
  type Texture,
  Vector3,
} from 'three/webgpu';
import { addHullGhost } from './hullGhost';
import { createStylizedMaterial } from './stylizedMaterial';
import type { TrawlerRig } from './trawlerMesh';

/**
 * The steam trawler the owner picked (design A, S5-07) as one optimized GLB (#554).
 *
 * Source: `packages/assets/src/trawler/trawler.studio.mjs` (Sculta geometry, colour fields and ray-cast AO). The file is texture-free:
 * per-face painted colours with baked AO ride in `COLOR_0`, flat facets are rebuilt here, so it
 * draws as four meshes (hull and fittings, window glow, lantern frame, lantern glow). Named
 * empties carry the attachment points: `lantern` (swing pivot), `smoke`, `pennant`, `line_tip`.
 * The procedural rig is the fallback when the file fails to load.
 */

/** Hashed name written by `pnpm assets build trawler`; a test keeps it equal to the manifest. */
export const TRAWLER_GLB_URL = '/models/trawler.22df4db0b15f.glb';

/** The GLB hull is about 2.0 long; the procedural one, the dry-hull mask and the camera rig 1.86. */
const GLB_SCALE = 0.93;

type Uniforms = {
  uLampColor: ReturnType<typeof uniform<'color'>>;
  uLampPower: ReturnType<typeof uniform<'float'>>;
  uDay: ReturnType<typeof uniform<'float'>>;
  uSunDir: ReturnType<typeof uniform<'vec3'>>;
  uSkyHor: ReturnType<typeof uniform<'color'>>;
  brushTex: Texture;
};

export type GlbTrawler = {
  /** Chimney smoke, in world space: call every frame with scene seconds, wind and camera facing. */
  update: (seconds: number, wind: number, facing: Quaternion) => void;
  geos: BufferGeometry[];
  mats: { dispose: () => void }[];
};

/**
 * Loads the GLB and swaps it into an existing procedural rig in place: the procedural parts are
 * hidden, the lantern pivot, rod tip and pennant move to the GLB's points, and the chimney gets a
 * smoke plume. Rejects (leaving the procedural boat untouched) if the file can't be loaded.
 * `keep` lists boat children added after the rig (the dry-hull mask) that must stay visible.
 */
export async function swapInGlbTrawler(
  rig: TrawlerRig,
  scene: Object3D,
  u: Uniforms,
  keep: readonly Object3D[] = [],
): Promise<GlbTrawler> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  // No setWorkers(): the CSP keeps worker-src 'none' and allows the Wasm on the main thread (ADR-051).
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(TRAWLER_GLB_URL);
  const root = gltf.scene as unknown as Group;

  const geos: BufferGeometry[] = [];
  const mats: { dispose: () => void }[] = [];

  const paint = createStylizedMaterial({
    marshMoss: false,
    boards: true,
    baseColor: attribute('color', 'vec3'),
    roughness: 0.9,
    metalness: 0,
    brushTex: u.brushTex,
    brushScale: 0.95,
    brushStrength: 0.1,
    uSunDir: u.uSunDir,
    uSkyHor: u.uSkyHor,
    uDay: u.uDay,
    rimStrength: 0.2,
  });
  mats.push(paint);

  // Same day fade and MRT emissive as the procedural windows, so bloom and dusk behave alike.
  const dayLampFade = clamp(
    float(1).sub(clamp(u.uDay.sub(0.38).div(0.42), float(0), float(1))),
    float(0),
    float(1),
  );
  const glowMat = (gain: number) => {
    const m = new MeshBasicNodeMaterial();
    const glow = u.uLampColor.rgb
      .mul(vec3(1.0, 0.66, 0.36))
      .mul(u.uLampPower)
      .mul(gain * 1.18)
      .mul(dayLampFade);
    m.colorNode = mix(attribute('color', 'vec3').mul(0.5), glow, dayLampFade);
    m.mrtNode = mrt({ emissive: glow });
    mats.push(m);
    return m;
  };
  const windowGlow = glowMat(1);
  const lampGlow = glowMat(1.35);

  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    // Flat facets from the face colours: un-index and take face normals (no normals shipped).
    const flat = (o.geometry as BufferGeometry).toNonIndexed();
    flat.computeVertexNormals();
    (o.geometry as BufferGeometry).dispose();
    o.geometry = flat;
    geos.push(flat);
    const glow = (Array.isArray(o.material) ? o.material[0] : o.material)?.name === 'glow';
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
    o.material = glow ? (o.name.startsWith('lantern') ? lampGlow : windowGlow) : paint;
    o.castShadow = !glow;
    o.receiveShadow = !glow;
  });
  root.scale.setScalar(GLB_SCALE);
  root.updateMatrixWorld(true);

  const point = (name: string) => {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`trawler GLB has no ${name} node`);
    return node.getWorldPosition(new Vector3());
  };

  // Find every attachment point before touching the procedural boat, so a bad file changes nothing.
  const lantern = root.getObjectByName('lantern');
  if (!lantern) throw new Error('trawler GLB has no lantern node');
  const lanternPos = point('lantern');
  const lineTip = point('line_tip');
  const pennantPos = point('pennant');
  const smokeLocal = point('smoke');

  // Hide the procedural boat (its milestone pennant and lantern pivot stay, re-homed below).
  for (const child of rig.boatGroup.children) {
    if (child !== rig.pennant && child !== rig.lanternPivot && !keep.includes(child)) child.visible = false;
  }
  for (const child of rig.lanternPivot.children) child.visible = false;

  rig.lanternPivot.position.copy(lanternPos);
  rig.lanternPivot.scale.setScalar(GLB_SCALE);
  for (const part of [...lantern.children]) rig.lanternPivot.add(part);
  lantern.removeFromParent();

  rig.rodTipLocal.copy(lineTip);
  rig.pennant.position.copy(pennantPos);
  rig.boatGroup.add(root);
  mats.push(addHullGhost(rig.boatGroup, root));

  // Chimney smoke: a handful of soft puffs in one instanced draw, rising and leaning downwind.
  const puffMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const softEdge = smoothstep(0.49, 0.04, length(uv().sub(0.5)));
  puffMat.opacityNode = softEdge.mul(softEdge).mul(0.34);
  puffMat.colorNode = mix(
    u.uSkyHor.rgb.mul(vec3(0.58, 0.64, 0.68)),
    vec3(0.5, 0.54, 0.56),
    u.uDay.mul(0.4).add(0.24),
  );
  mats.push(puffMat);
  const puffGeo = new PlaneGeometry(1, 1);
  geos.push(puffGeo);
  const count = 9;
  const puffs = new InstancedMesh(puffGeo, puffMat, count);
  puffs.frustumCulled = false;
  puffs.renderOrder = 3;
  mats.push(puffs);
  scene.add(puffs);

  const base = new Vector3();
  const pos = new Vector3();
  const scl = new Vector3();
  const mat4 = new Matrix4();
  const update = (seconds: number, wind: number, facing: Quaternion) => {
    base.copy(smokeLocal).applyMatrix4(rig.boatGroup.matrixWorld);
    for (let j = 0; j < count; j++) {
      // Absolute scene time keeps still mode and look-dev captures deterministic.
      const age = (seconds * 0.42 + j / count) % 1;
      const sway = Math.sin(j * 13 + seconds * 1.1);
      const size = Math.sin(Math.min(1, age * 1.4) * Math.PI * 0.5) * (0.07 + age * 0.3);
      pos.set(
        base.x + age * (0.3 + wind * 0.9) + sway * age * 0.06,
        base.y + age * 0.95,
        base.z + age * 0.18 + sway * age * 0.06,
      );
      scl.set(size, size, 1);
      puffs.setMatrixAt(j, mat4.compose(pos, facing, scl));
    }
    puffs.instanceMatrix.needsUpdate = true;
  };

  return { update, geos, mats };
}
