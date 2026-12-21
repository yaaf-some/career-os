import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { type Kit, readPrimitives } from './engine/glbKit';

export type { Kit, KitImage, KitPrimitive } from './engine/glbKit';

/**
 * Reads a pipeline GLB (`packages/assets`, ADR-051) as primitives plus its embedded texture. The
 * parsing lives in `engine/glbKit.ts`, the one GLB reader; this only supplies three's meshopt
 * decoder. Not `GLTFLoader`: it would ship a second copy of three's core beside `three/webgpu`.
 * No workers (`worker-src 'none'`): the meshopt Wasm compiles on the main thread.
 */
export async function readKit(buffer: ArrayBuffer): Promise<Kit> {
  await MeshoptDecoder.ready;
  return readPrimitives(new Uint8Array(buffer), MeshoptDecoder);
}
