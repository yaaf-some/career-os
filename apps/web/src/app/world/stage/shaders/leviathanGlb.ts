import manifest from '@career-os/assets/manifest.json';
import type { BufferGeometry } from 'three/webgpu';
import { loadFlatGeometries } from './flatGlb';

/** The pipeline's leviathan (S2-06): three pieces that each fit the unit box the octahedron had. */
export const LEVIATHAN_URL = `/models/${manifest.assets.leviathan.export.file.split('/').pop()}`;

export type LeviathanParts = { head: BufferGeometry; body: BufferGeometry; tail: BufferGeometry };

/** Head, body segment and tail, or null when any is missing (callers keep the octahedron chain). */
export async function loadLeviathanParts(url = LEVIATHAN_URL): Promise<LeviathanParts | null> {
  const parts = await loadFlatGeometries(url);
  const head = parts?.get('head');
  const body = parts?.get('body');
  const tail = parts?.get('tail');
  return head && body && tail ? { head, body, tail } : null;
}
