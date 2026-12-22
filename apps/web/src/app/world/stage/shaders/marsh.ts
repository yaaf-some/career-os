import manifest from '@career-os/assets/manifest.json';
import { attribute, length, smoothstep, type uniform, uv, vec3 } from 'three/tsl';
import {
  type BufferGeometry,
  CircleGeometry,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  type Mesh,
  MeshBasicNodeMaterial,
  Object3D,
  Quaternion,
  type Scene,
  SphereGeometry,
  type Texture,
  Vector3,
} from 'three/webgpu';
import { CONTENT_TOWN, islandSdf, SETTINGS_TOWN } from '../engine/sdf';
import { MARSH_ZONE } from './marshZone';
import { createStylizedMaterial } from './stylizedMaterial';

/** Bell Marsh (concept board C): reed clumps and murky green patches in the cove shallows, plus wisps. */
export const REEDS_URL = `/models/${manifest.assets.reeds.export.file.split('/').pop()}`;

export type MarshSpot = { x: number; z: number; yaw: number; scale: number };

const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Where the reeds stand: deterministic spots in the shallows (shore distance 0.5 to 1.7) around the cove,
 * kept away from both docks. Pure, so a test can check it.
 */
export function marshSpots(count = 46, thicket = 70): MarshSpot[] {
  const spots: MarshSpot[] = [];
  const clearOfDocks = (x: number, z: number) =>
    Math.hypot(x - SETTINGS_TOWN.dockX, z - SETTINGS_TOWN.dockZ) >= 9 &&
    Math.hypot(x - CONTENT_TOWN.dockX, z - CONTENT_TOWN.dockZ) >= 9;
  for (let i = 0; i < 4000 && spots.length < count; i++) {
    const a = hash(i) * Math.PI * 2;
    const r = 8 + hash(i + 9000) * 46;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r - 10;
    // Confine the marsh to the western shore. The eastern coral stacks stand in clear water.
    if (x > 0) continue;
    const d = islandSdf(x, z);
    if (d < 0.5 || d > 1.7) continue;
    if (!clearOfDocks(x, z)) continue;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 1.6)) continue;
    spots.push({ x, z, yaw: hash(i + 77) * Math.PI * 2, scale: 0.9 + hash(i + 55) * 0.9 });
  }
  // The Bell Marsh thicket: dense clumps crowding the shallows inside the zone.
  const total = spots.length + thicket;
  for (let i = 0; i < 6000 && spots.length < total; i++) {
    const a = hash(i + 400) * Math.PI * 2;
    const r = Math.sqrt(hash(i + 800)) * MARSH_ZONE.outer;
    const x = MARSH_ZONE.x + Math.cos(a) * r;
    const z = MARSH_ZONE.z + Math.sin(a) * r;
    const d = islandSdf(x, z);
    if (d < 0.35 || d > 4.2 || !clearOfDocks(x, z)) continue;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 0.85)) continue;
    spots.push({ x, z, yaw: hash(i + 177) * Math.PI * 2, scale: 0.85 + hash(i + 255) * 1.15 });
  }
  return spots;
}

type Uniforms = {
  uDay: ReturnType<typeof uniform<'float'>>;
  uSunDir: ReturnType<typeof uniform<'vec3'>>;
  uSkyHor: ReturnType<typeof uniform<'color'>>;
  brushTex: Texture;
};

export type Marsh = { update: (seconds: number, day: number) => void; dispose: () => void };

async function loadReedGeometry(url: string): Promise<BufferGeometry | null> {
  try {
    const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js'),
    ]);
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
    let geo: BufferGeometry | null = null;
    gltf.scene.traverse((o) => {
      if (!geo && (o as Mesh).isMesh) geo = ((o as Mesh).geometry as BufferGeometry).toNonIndexed();
    });
    const out = geo as BufferGeometry | null;
    out?.computeVertexNormals();
    return out;
  } catch (err) {
    console.warn('reeds did not load', err);
    return null;
  }
}

/** Adds the marsh to the scene. The murky patches and wisps show without the model; reeds need the file. */
export async function createMarsh(scene: Scene, u: Uniforms): Promise<Marsh> {
  const spots = marshSpots();
  const geos: BufferGeometry[] = [];
  const mats: { dispose: () => void }[] = [];
  const root = new Object3D();
  const m4 = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);

  // murky olive shallows under each clump
  const patchGeo = new CircleGeometry(1.5, 14).rotateX(-Math.PI / 2);
  const patchMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  patchMat.color.setRGB(0.055, 0.11, 0.048);
  patchMat.opacityNode = smoothstep(0.5, 0.04, length(uv().sub(0.5))).mul(0.48);
  geos.push(patchGeo);
  mats.push(patchMat);
  const patches = new InstancedMesh(patchGeo, patchMat, spots.length);
  spots.forEach((s, i) => {
    m4.compose(new Vector3(s.x, 0.07, s.z), q.identity(), new Vector3(s.scale, 1, s.scale));
    patches.setMatrixAt(i, m4);
  });
  patches.renderOrder = 3;
  root.add(patches);

  const reedGeo = await loadReedGeometry(REEDS_URL);
  if (reedGeo) {
    geos.push(reedGeo);
    const reedMat = createStylizedMaterial({
      // Sun-bleached olive, so the stems read as reeds and not as dark stakes.
      baseColor: attribute('color', 'vec3')
        .mul(vec3(1.7, 1.75, 1.05))
        .add(vec3(0.018, 0.024, 0.004)),
      worn: false,
      roughness: 0.9,
      metalness: 0,
      brushTex: u.brushTex,
      brushScale: 0.95,
      brushStrength: 0.1,
      uSunDir: u.uSunDir,
      uSkyHor: u.uSkyHor,
      uDay: u.uDay,
      rimStrength: 0.12,
      side: DoubleSide,
    });
    mats.push(reedMat);
    const reeds = new InstancedMesh(reedGeo, reedMat, spots.length);
    spots.forEach((s, i) => {
      q.setFromAxisAngle(up, s.yaw);
      m4.compose(new Vector3(s.x, -0.02, s.z), q, new Vector3(s.scale, s.scale, s.scale));
      reeds.setMatrixAt(i, m4);
    });
    root.add(reeds);
  }

  // slow will-o'-wisps that drift over the reeds and glow after dark
  const wispCount = 14;
  const wispGeo = new SphereGeometry(0.05, 6, 5);
  const wispMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  wispMat.color.setRGB(0.7, 1.0, 0.55);
  geos.push(wispGeo);
  mats.push(wispMat);
  const wisps = new InstancedMesh(wispGeo, wispMat, wispCount);
  wisps.frustumCulled = false;
  wisps.renderOrder = 4;
  root.add(wisps);
  scene.add(root);

  const wispAt = (i: number) => spots[(i * 3) % Math.max(1, spots.length)] ?? { x: 0, z: 0 };
  return {
    update: (seconds, day) => {
      const night = Math.max(0, 1 - day * 1.6);
      wispMat.opacity = night * 0.85;
      wisps.visible = night > 0.02;
      for (let i = 0; i < wispCount; i++) {
        const base = wispAt(i);
        const t = seconds * (0.25 + hash(i) * 0.2) + i * 1.7;
        const blink = 0.5 + 0.5 * Math.sin(seconds * (0.7 + hash(i + 3)) + i);
        const s = 0.6 + blink * 0.9;
        m4.compose(
          new Vector3(
            base.x + Math.sin(t) * 0.7,
            0.55 + Math.sin(t * 1.3) * 0.18,
            base.z + Math.cos(t * 0.8) * 0.7,
          ),
          q.identity(),
          new Vector3(s, s, s),
        );
        wisps.setMatrixAt(i, m4);
      }
      wisps.instanceMatrix.needsUpdate = true;
    },
    dispose: () => {
      scene.remove(root);
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
