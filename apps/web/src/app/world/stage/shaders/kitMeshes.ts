// Turns a kit plan (engine/kitWorld.ts) into meshes: one mesh per material per merged chunk, and one
// InstancedMesh per material per instanced piece. Chunks cull themselves by bounding sphere, and
// optional LOD/cull distances swap meshes without adding active draw calls.
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  type Material,
  Mesh,
  type Object3D,
} from 'three/webgpu';
import { type KitPart, STONE_PIECE } from '../engine/glbKit';
import type { KitPlan } from '../engine/kitWorld';
import { burningCorners, type PaneLight, paneLook } from '../engine/paneLook';

function geometry(part: KitPart, stone = false): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(part.position, 3));
  g.setAttribute('normal', new BufferAttribute(part.normal, 3));
  g.setAttribute('aPaint', new BufferAttribute(part.paint, 3));
  g.setAttribute('aAo', new BufferAttribute(part.ao, 1));
  g.setAttribute(
    'aStone',
    new BufferAttribute(part.stone ?? new Float32Array(part.ao.length).fill(stone ? 1 : 0), 1),
  );
  g.setIndex(new BufferAttribute(part.index, 1));
  g.computeBoundingSphere();
  return g;
}

export type KitMaterials = {
  /** The painted material (vertex paint in aPaint, AO in aAo). */
  paint: Material;
  /** Lit windows and lanterns; skipped when absent. */
  glow?: Material | null;
};

type LodEntry = {
  sphere?: readonly [number, number, number, number];
  centers?: Float32Array;
  lodDistance?: number;
  cullDistance?: number;
  hiMeshes: Object3D[];
  lodMeshes: Object3D[];
};

export type KitGroup = {
  group: Group;
  geos: BufferGeometry[];
  updateLod: (cam: { x: number; y: number; z: number }) => void;
};

/** Builds the group for a plan. `geos` lists every geometry created, to dispose with the scene. */
export function buildKitGroup(plan: KitPlan, mats: KitMaterials): KitGroup {
  const group = new Group();
  const geos: BufferGeometry[] = [];
  const lodEntries: LodEntry[] = [];
  const pick = (name: string): Material | null => (name === 'glow' ? (mats.glow ?? null) : mats.paint);

  for (const chunk of plan.chunks) {
    const hiMeshes: Object3D[] = [];
    const lodMeshes: Object3D[] = [];
    for (const [name, part] of Object.entries(chunk.parts)) {
      const material = pick(name);
      if (!material) continue;
      const g = geometry(part);
      geos.push(g);
      const mesh = new Mesh(g, material);
      mesh.name = `kit:${chunk.key}:${name}`;
      mesh.castShadow = name !== 'glow';
      mesh.receiveShadow = name !== 'glow';
      group.add(mesh);
      hiMeshes.push(mesh);
    }
    if (chunk.lod) {
      for (const [name, part] of Object.entries(chunk.lod.parts)) {
        const material = pick(name);
        if (!material) continue;
        const g = geometry(part);
        geos.push(g);
        const mesh = new Mesh(g, material);
        mesh.name = `kit:${chunk.key}:${name}:lod`;
        mesh.castShadow = name !== 'glow';
        mesh.receiveShadow = name !== 'glow';
        mesh.visible = false;
        group.add(mesh);
        lodMeshes.push(mesh);
      }
    }
    if (chunk.lod || chunk.cullDistance !== undefined) {
      lodEntries.push({
        sphere: chunk.sphere,
        lodDistance: chunk.lod?.distance,
        cullDistance: chunk.cullDistance,
        hiMeshes,
        lodMeshes,
      });
    }
  }
  for (const inst of plan.instanced) {
    const hiMeshes: Object3D[] = [];
    const lodMeshes: Object3D[] = [];
    for (const [name, part] of Object.entries(inst.parts)) {
      const material = part && pick(name);
      if (!part || !material) continue;
      const g = geometry(part, STONE_PIECE.test(inst.piece));
      geos.push(g);
      const mesh = new InstancedMesh(g, material, inst.count);
      mesh.instanceMatrix.array.set(inst.matrices);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.name = `kit:${inst.piece}:${name}`;
      mesh.castShadow = name !== 'glow';
      mesh.receiveShadow = name !== 'glow';
      mesh.computeBoundingSphere();
      group.add(mesh);
      hiMeshes.push(mesh);
    }
    if (inst.lod) {
      for (const [name, part] of Object.entries(inst.lod.parts)) {
        const material = part && pick(name);
        if (!part || !material) continue;
        const g = geometry(part, STONE_PIECE.test(inst.piece));
        geos.push(g);
        const mesh = new InstancedMesh(g, material, inst.count);
        mesh.instanceMatrix.array.set(inst.matrices);
        mesh.instanceMatrix.needsUpdate = true;
        mesh.name = `kit:${inst.piece}:${name}:lod`;
        mesh.castShadow = name !== 'glow';
        mesh.receiveShadow = name !== 'glow';
        mesh.computeBoundingSphere();
        mesh.visible = false;
        group.add(mesh);
        lodMeshes.push(mesh);
      }
    }
    if (inst.lod || inst.cullDistance !== undefined) {
      lodEntries.push({
        centers: inst.centers,
        lodDistance: inst.lod?.distance,
        cullDistance: inst.cullDistance,
        hiMeshes,
        lodMeshes,
      });
    }
  }

  const updateLod = (cam: { x: number; y: number; z: number }) => {
    for (const entry of lodEntries) {
      let dist = 0;
      if (entry.sphere) {
        const [cx, cy, cz, r] = entry.sphere;
        dist = Math.max(0, Math.hypot(cam.x - cx, cam.y - cy, cam.z - cz) - r);
      } else if (entry.centers && entry.centers.length >= 3) {
        let bestSq = Infinity;
        const c = entry.centers;
        for (let i = 0; i < c.length; i += 3) {
          const dx = cam.x - c[i];
          const dy = cam.y - c[i + 1];
          const dz = cam.z - c[i + 2];
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < bestSq) bestSq = dSq;
        }
        dist = Math.sqrt(bestSq);
      }
      const culled = entry.cullDistance !== undefined && dist > entry.cullDistance;
      const useLod =
        !culled && entry.lodMeshes.length > 0 && entry.lodDistance !== undefined && dist > entry.lodDistance;
      const showHi = !culled && !useLod;
      for (const m of entry.hiMeshes) m.visible = showHi;
      for (const m of entry.lodMeshes) m.visible = useLod;
    }
  };

  return { group, geos, updateLod };
}

/** A roofed space in world terms: centred at (x, z), turned by `yaw`, from `y` up to `y + height`. */
export type KitRoom = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  halfWidth: number;
  halfDepth: number;
  height: number;
};

/**
 * Attributes for a lit kit place: `aPane` and `aLit` on its glass (which windows burn tonight), and
 * on its painted walls `aSpill` (light from what burns, baked by `bake`) and `aRoom` (inside `room`,
 * which gets a little cool sky so an open hall never reads as a black hole).
 */
export function lightKitPlace(
  group: Group,
  light: PaneLight,
  bake: (paint: BufferGeometry, glow: BufferGeometry, reach: number) => void,
  room?: KitRoom,
): void {
  const meshes = group.children.filter((o): o is Mesh => o instanceof Mesh);
  const burning: number[] = [];
  for (const mesh of meshes.filter((m) => m.name.endsWith(':glow'))) {
    const position = mesh.geometry.getAttribute('position').array as Float32Array;
    const index = mesh.geometry.index?.array as Uint32Array;
    const { pane, lit } = paneLook(position, index, light);
    mesh.geometry.setAttribute('aPane', new BufferAttribute(pane, 2));
    mesh.geometry.setAttribute('aLit', new BufferAttribute(lit, 1));
    for (const v of burningCorners(position, index, lit)) burning.push(v);
  }
  const lamps = new BufferGeometry();
  lamps.setAttribute('position', new BufferAttribute(new Float32Array(burning), 3));
  for (const mesh of meshes.filter((m) => !m.name.endsWith(':glow'))) {
    bake(mesh.geometry, lamps, 0.8);
    const at = mesh.geometry.getAttribute('position');
    const inside = new Float32Array(at.count);
    if (room) {
      const cos = Math.cos(room.yaw);
      const sin = Math.sin(room.yaw);
      for (let i = 0; i < at.count; i++) {
        const dx = at.getX(i) - room.x;
        const dz = at.getZ(i) - room.z;
        const up = at.getY(i) - room.y;
        const across = dx * cos - dz * sin;
        const deep = dx * sin + dz * cos;
        const within = Math.abs(across) < room.halfWidth && Math.abs(deep) < room.halfDepth;
        if (within && up > -0.05 && up < room.height) inside[i] = 1;
      }
    }
    mesh.geometry.setAttribute('aRoom', new BufferAttribute(inside, 1));
  }
}
