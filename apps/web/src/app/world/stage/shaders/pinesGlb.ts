import manifest from '@career-os/assets/manifest.json';
import { BufferAttribute, type BufferGeometry } from 'three/webgpu';
import { loadFlatGeometries } from './flatGlb';

/** The cove pine (S2-10), built on the studio path. */
export const PINES_URL = `/models/${manifest.assets.pines.export.file.split('/').pop()}`;

/**
 * The studio pine with a baked `aAo` that darkens toward the trunk and lightens toward the leader, the
 * same gradient the generated pine carried. Null when the file cannot be read: callers keep the
 * generated tree.
 */
export async function loadPineGeometry(url = PINES_URL): Promise<BufferGeometry | null> {
  const geo = (await loadFlatGeometries(url))?.get('pine');
  if (!geo) return null;
  const pos = geo.getAttribute('position');
  const ao = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) ao[i] = Math.min(1, Math.max(0.4, 0.55 + 0.4 * pos.getY(i)));
  geo.setAttribute('aAo', new BufferAttribute(ao, 1));
  return geo;
}
