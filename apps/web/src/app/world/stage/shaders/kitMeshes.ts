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
import type { KitPart } from '../engine/glbKit';
import type { KitPlan } from '../engine/kitWorld';

function geometry(part: KitPart): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(part.position, 3));
  g.setAttribute('normal', new BufferAttribute(part.normal, 3));
  g.setAttribute('aPaint', new BufferAttribute(part.paint, 3));
  g.setAttribute('aAo', new BufferAttribute(part.ao, 1));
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
      const g = geometry(part);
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
        const g = geometry(part);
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
