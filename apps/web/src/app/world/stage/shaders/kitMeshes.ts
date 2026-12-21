// Turns a kit plan (engine/kitWorld.ts) into meshes: one mesh per material per merged chunk, and one
// InstancedMesh per material per instanced piece. Chunks cull themselves by bounding sphere.
import { BufferAttribute, BufferGeometry, Group, InstancedMesh, type Material, Mesh } from 'three/webgpu';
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

/** Builds the group for a plan. `geos` lists every geometry created, to dispose with the scene. */
export function buildKitGroup(plan: KitPlan, mats: KitMaterials): { group: Group; geos: BufferGeometry[] } {
  const group = new Group();
  const geos: BufferGeometry[] = [];
  const pick = (name: string): Material | null => (name === 'glow' ? (mats.glow ?? null) : mats.paint);

  for (const chunk of plan.chunks) {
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
    }
  }
  for (const inst of plan.instanced) {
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
    }
  }
  return { group, geos };
}
