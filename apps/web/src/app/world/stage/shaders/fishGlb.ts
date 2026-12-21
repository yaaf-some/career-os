import manifest from '@career-os/assets/manifest.json';
import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import { readKit } from '../glbKit';

/** The pipeline's fish (S2-05): 0.30 long, +X nose, centred on the water line. */
export const FISH_URL = `/models/${manifest.assets.fish.export.file.split('/').pop()}`;

/** Loads the fish GLB as one flat-shaded geometry, or null when it cannot (callers keep the octahedron). */
export async function loadFishGeometry(url = FISH_URL): Promise<BufferGeometry | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const kit = await readKit(await res.arrayBuffer());
    const prims = kit.primitives;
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
    return flat;
  } catch (err) {
    console.warn('fish model did not load', err);
    return null;
  }
}
