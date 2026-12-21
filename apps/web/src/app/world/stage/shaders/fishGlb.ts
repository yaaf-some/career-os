import manifest from '@career-os/assets/manifest.json';
import type { BufferGeometry } from 'three/webgpu';
import { loadFlatGeometries } from './flatGlb';

/** The pipeline's fish (S2-05): 0.30 long, +X nose, centred on the water line. */
export const FISH_URL = `/models/${manifest.assets.fish.export.file.split('/').pop()}`;

/** The fish as one flat-shaded geometry, or null when it cannot load (callers keep the octahedron). */
export async function loadFishGeometry(url = FISH_URL): Promise<BufferGeometry | null> {
  const parts = await loadFlatGeometries(url);
  return parts?.get('fish') ?? null;
}
