import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import { readKit } from '../pipelineGlb';

/**
 * Loads a pipeline GLB that ships no normals or textures as flat-shaded geometries, one per node name
 * (a node with several primitives merges them). Resolves null when the file cannot be read, so callers
 * keep their procedural fallback.
 */
export async function loadFlatGeometries(url: string): Promise<Map<string, BufferGeometry> | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const kit = await readKit(await res.arrayBuffer());
    const byName = new Map<string, typeof kit.primitives>();
    for (const p of kit.primitives) byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
    const out = new Map<string, BufferGeometry>();
    for (const [name, prims] of byName) {
      const verts = prims.reduce((n, p) => n + p.position.length / 3, 0);
      const position = new Float32Array(verts * 3);
      const index: number[] = [];
      let v0 = 0;
      for (const p of prims) {
        position.set(p.position, v0 * 3);
        for (const i of p.index) index.push(i + v0);
        v0 += p.position.length / 3;
      }
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(position, 3));
      geo.setIndex(index);
      const flat = geo.toNonIndexed();
      geo.dispose();
      flat.computeVertexNormals(); // flat faces: the file ships no normals
      out.set(name, flat);
    }
    return out;
  } catch (err) {
    console.warn('model did not load', url, err);
    return null;
  }
}
