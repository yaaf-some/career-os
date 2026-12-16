import {
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  mrt,
  normalize,
  normalLocal,
  positionWorld,
  pow,
  type uniform,
  uv,
  vec3,
} from 'three/tsl';
import {
  AdditiveBlending,
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  type Scene,
  TorusGeometry,
} from 'three/webgpu';
import { type BayReefStone, type BaySeabedItem, type BayWeight, BELOW_ANCHOR, SEABED_ANCHOR } from '../bay';

/**
 * Underwater Below & Seabed 3D rig (`W6 #451`):
 * - 4-slot Reef Stone pool for near-miss jobs (`fit 50..64`)
 * - 4-slot heavy iron Skill Weight pool for deep jobs (`fit 1..49`)
 * - 4-slot quiet Seabed resting plaques + weathered wreck timber ribs
 * - Swaying kelp blades & 4 Fresnel-faded additive sunlight shafts
 */

export type StoneVisual = {
  group: Group;
  data: BayReefStone | null;
};

export type WeightVisual = {
  group: Group;
  core: Mesh;
  data: BayWeight | null;
};

export type SeabedVisual = {
  group: Group;
  data: BaySeabedItem | null;
};

export type UnderwaterRig = {
  stonePool: StoneVisual[];
  weightPool: WeightVisual[];
  seabedPool: SeabedVisual[];
  applyStones: (items: readonly BayReefStone[]) => void;
  applyWeights: (items: readonly BayWeight[]) => void;
  applySeabedItems: (items: readonly BaySeabedItem[]) => void;
  update: (timeSec: number, opticalBelow: number, seaMix: number) => void;
  geos: BufferGeometry[];
  mats: { dispose: () => void }[];
};

export function createUnderwaterRig(
  scene: Scene,
  uLampColor: ReturnType<typeof uniform<'color'>>,
  uDay: ReturnType<typeof uniform<'float'>>,
  uBelow: ReturnType<typeof uniform<'float'>>,
  uSeaMix: ReturnType<typeof uniform<'float'>>,
): UnderwaterRig {
  const geos: BufferGeometry[] = [];
  const mats: { dispose: () => void }[] = [];
  const trackGeo = <T extends BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends { dispose: () => void }>(m: T): T => {
    mats.push(m);
    return m;
  };

  // Ambient unlabelled reef boulders on the mid-depth shelf
  const reefMat = trackMat(new MeshStandardNodeMaterial({ color: 0x163940, roughness: 0.94 }));
  for (const [rx, ry, rz, rs] of [
    [-2.5, -1.75, 2.5, 0.58],
    [2.6, -1.9, 1.4, 0.68],
    [0.2, -2.15, -0.9, 0.52],
    [2.1, -1.85, 3.8, 0.64],
  ] as const) {
    const stone = new Mesh(trackGeo(new CylinderGeometry(rs * 0.6, rs, 0.85, 6)), reefMat);
    stone.position.set(rx, ry, rz);
    stone.renderOrder = 0;
    scene.add(stone);
  }

  // Quiet sunken timber ribs & corroded anchor on the deeper seabed floor
  const wreckWoodMat = trackMat(new MeshStandardNodeMaterial({ color: 0x26282a, roughness: 0.96 }));
  const wreckGroup = new Group();
  wreckGroup.position.set(SEABED_ANCHOR.x - 0.15, -3.48, SEABED_ANCHOR.z - 0.2);
  wreckGroup.rotation.y = 0.28;
  const keelBeam = new Mesh(trackGeo(new CylinderGeometry(0.11, 0.13, 3.1, 6)), wreckWoodMat);
  keelBeam.rotation.z = Math.PI / 2 - 0.08;
  wreckGroup.add(keelBeam);
  for (let r = -2; r <= 2; r++) {
    const rib = new Mesh(trackGeo(new CylinderGeometry(0.045, 0.055, 1.05, 5)), wreckWoodMat);
    rib.position.set(r * 0.52, 0.16, 0);
    rib.rotation.x = 0.35 + (r % 2) * 0.14;
    wreckGroup.add(rib);
  }
  scene.add(wreckGroup);

  // Kelp blades gently swaying in bottom current
  const kelpMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0x1a564c, roughness: 0.85, side: DoubleSide }),
  );
  const kelpBlades: { mesh: Mesh; phase: number }[] = [];
  const kelpGeo = trackGeo(new PlaneGeometry(0.14, 1.55, 1, 4));
  kelpGeo.translate(0, 0.77, 0);
  for (let i = 0; i < 9; i++) {
    const kb = new Mesh(kelpGeo, kelpMat);
    kb.position.set(BELOW_ANCHOR.x - 2.2 + i * 0.55, -3.55, BELOW_ANCHOR.z - 0.8 + (i % 3) * 0.8);
    kb.renderOrder = 0;
    scene.add(kb);
    kelpBlades.push({ mesh: kb, phase: i * 0.9 });
  }

  // Fresnel-faded additive underwater sunlight shafts
  const shaftGeo = trackGeo(new ConeGeometry(0.72, 3.6, 12, 1, true));
  shaftGeo.translate(0, -1.8, 0);
  const shaftMat = trackMat(new MeshBasicNodeMaterial());
  shaftMat.transparent = true;
  shaftMat.depthWrite = false;
  shaftMat.blending = AdditiveBlending;
  shaftMat.side = DoubleSide;
  shaftMat.fog = false;
  const shaftView = normalize(cameraPosition.sub(positionWorld));
  const shaftEdge = pow(clamp(abs(dot(normalize(normalLocal), shaftView)), float(0), float(1)), float(1.4));
  const shaftLen = pow(clamp(float(1).sub(uv().y), float(0), float(1)), float(1.5));
  const shaftVis = uBelow.mul(mix(float(0.28), float(1.0), uDay)).mul(float(1).sub(uSeaMix.mul(0.42)));
  shaftMat.colorNode = vec3(0.45, 0.82, 0.84);
  shaftMat.opacityNode = shaftEdge.mul(shaftLen).mul(shaftVis).mul(0.22);

  const shafts: { mesh: Mesh; baseX: number; baseZ: number; phase: number }[] = [];
  for (const [sx, sz, phase] of [
    [-1.1, 1.4, 0.0],
    [0.5, 0.9, 1.4],
    [1.6, 2.3, 2.7],
    [-0.3, 2.8, 4.1],
  ] as const) {
    const mesh = new Mesh(shaftGeo, shaftMat);
    mesh.position.set(sx, -0.05, sz);
    mesh.rotation.z = -0.18;
    mesh.rotation.x = 0.08;
    mesh.renderOrder = 3;
    scene.add(mesh);
    shafts.push({ mesh, baseX: sx, baseZ: sz, phase });
  }

  // 1. Near-miss Reef Stone Pool (max 4 slots)
  const stoneSlabGeo = trackGeo(new CylinderGeometry(0.36, 0.56, 0.34, 7));
  const stoneRimGeo = trackGeo(new TorusGeometry(0.32, 0.028, 6, 14));
  stoneRimGeo.rotateX(Math.PI / 2);
  const tetherGeo = trackGeo(new CylinderGeometry(0.01, 0.01, 1.0, 5));

  const stoneBodyMat = trackMat(new MeshStandardNodeMaterial({ color: 0x264b54, roughness: 0.86 }));
  const stoneRimMat = trackMat(new MeshBasicNodeMaterial({ transparent: true, opacity: 0.78 }));
  stoneRimMat.colorNode = uLampColor.mul(0.95);
  stoneRimMat.mrtNode = mrt({ emissive: uLampColor.mul(0.65) });
  const tetherMat = trackMat(
    new MeshBasicNodeMaterial({ color: 0x7eb8b2, transparent: true, opacity: 0.45 }),
  );

  const stonePool: StoneVisual[] = [];
  for (let i = 0; i < 4; i++) {
    const group = new Group();
    group.visible = false;
    const slab = new Mesh(stoneSlabGeo, stoneBodyMat);
    const rim = new Mesh(stoneRimGeo, stoneRimMat);
    rim.position.y = 0.17;
    const tether = new Mesh(tetherGeo, tetherMat);
    tether.position.y = 0.65;
    group.add(slab, rim, tether);
    scene.add(group);
    stonePool.push({ group, data: null });
  }

  // 2. Skill Weight Pool (max 4 slots — heavy iron weights anchoring low-fit jobs)
  const weightBaseGeo = trackGeo(new CylinderGeometry(0.18, 0.25, 0.34, 8));
  const weightCoreGeo = trackGeo(new OctahedronGeometry(0.14, 0));
  const weightRingGeo = trackGeo(new TorusGeometry(0.11, 0.024, 6, 12));
  const weightIronMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0x1b2429, roughness: 0.72, metalness: 0.42 }),
  );
  const weightGlowMat = trackMat(new MeshBasicNodeMaterial({ color: 0xe39e4c }));
  weightGlowMat.colorNode = uLampColor.mul(1.1);
  weightGlowMat.mrtNode = mrt({ emissive: uLampColor.mul(1.1) });

  const weightPool: WeightVisual[] = [];
  for (let i = 0; i < 4; i++) {
    const group = new Group();
    group.visible = false;
    const body = new Mesh(weightBaseGeo, weightIronMat);
    const core = new Mesh(weightCoreGeo, weightGlowMat);
    core.position.y = 0.24;
    const lug = new Mesh(weightRingGeo, weightIronMat);
    lug.position.y = 0.38;
    const cable = new Mesh(tetherGeo, tetherMat);
    cable.position.y = 0.9;
    group.add(body, core, lug, cable);
    scene.add(group);
    weightPool.push({ group, core, data: null });
  }

  // 3. Quiet Seabed Resting Plaques (max 4 slots)
  const plaqueGeo = trackGeo(new CylinderGeometry(0.28, 0.32, 0.1, 8));
  const plaqueRingGeo = trackGeo(new TorusGeometry(0.26, 0.022, 6, 14));
  plaqueRingGeo.rotateX(Math.PI / 2);
  const plaqueMat = trackMat(new MeshStandardNodeMaterial({ color: 0x8d9b94, roughness: 0.88 }));
  const plaqueRimMat = trackMat(new MeshBasicNodeMaterial({ transparent: true, opacity: 0.55 }));
  plaqueRimMat.colorNode = vec3(0.55, 0.78, 0.76);

  const seabedPool: SeabedVisual[] = [];
  for (let i = 0; i < 4; i++) {
    const group = new Group();
    group.visible = false;
    const disc = new Mesh(plaqueGeo, plaqueMat);
    disc.rotation.z = 0.08 * ((i % 2) * 2 - 1);
    const rim = new Mesh(plaqueRingGeo, plaqueRimMat);
    rim.position.y = 0.06;
    group.add(disc, rim);
    scene.add(group);
    seabedPool.push({ group, data: null });
  }

  return {
    stonePool,
    weightPool,
    seabedPool,
    applyStones: (items) => {
      for (let i = 0; i < stonePool.length; i++) {
        const slot = stonePool[i];
        const item = items[i] ?? null;
        slot.data = item;
        slot.group.visible = Boolean(item);
        if (item) {
          slot.group.position.set(item.x, item.y, item.z);
        }
      }
    },
    applyWeights: (items) => {
      for (let i = 0; i < weightPool.length; i++) {
        const slot = weightPool[i];
        const item = items[i] ?? null;
        slot.data = item;
        slot.group.visible = Boolean(item);
        if (item) {
          slot.group.position.set(item.x, item.y, item.z);
        }
      }
    },
    applySeabedItems: (items) => {
      for (let i = 0; i < seabedPool.length; i++) {
        const slot = seabedPool[i];
        const item = items[i] ?? null;
        slot.data = item;
        slot.group.visible = Boolean(item);
        if (item) {
          slot.group.position.set(item.x, item.y, item.z);
        }
      }
    },
    update: (s, opticalBelow, seaMix) => {
      for (const k of kelpBlades) {
        k.mesh.rotation.z = Math.sin(s * 1.2 + k.phase) * 0.18;
      }
      for (const sh of shafts) {
        sh.mesh.visible = opticalBelow > 0.05;
        sh.mesh.rotation.z = -0.18 + Math.sin(s * 0.45 + sh.phase) * 0.03;
        sh.mesh.position.x = sh.baseX + Math.sin(s * 0.35 + sh.phase) * 0.08;
      }
      for (const slot of stonePool) {
        if (!slot.data) continue;
        slot.group.position.y = slot.data.y + Math.sin(s * 0.9 + slot.data.slotIndex) * 0.03;
      }
      for (const slot of weightPool) {
        if (!slot.data) continue;
        slot.core.rotation.y = s * 0.75 + slot.data.slotIndex;
      }
      for (const slot of seabedPool) {
        if (!slot.data) continue;
        slot.group.visible = seaMix > 0.05 || opticalBelow > 0.35;
      }
    },
    geos,
    mats,
  };
}
