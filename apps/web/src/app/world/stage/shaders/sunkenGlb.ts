// The Sunken Sun village (Field Notes board "Sunken Sun"): white arched houses, an ochre tower and
// umbrella pines on the eastern headland. Optional: a load failure leaves the bay as it was.
import manifest from '@career-os/assets/manifest.json';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { BufferGeometry } from 'three/webgpu';
import { readKit } from '../engine/glbKit';
import { kitGeometry } from './landmarks';

export type SunkenModel = { paint: BufferGeometry; glow: BufferGeometry | null; triangles: number };

/** Where the village stands: the eastern sea stack, turned to face the bay. */
export const SUNKEN_SITE = { islandId: 'stack-e', yaw: -Math.PI / 2, scale: 0.9 } as const;

export async function loadSunken(): Promise<SunkenModel> {
  const file = manifest.assets.sunken.export.file.split('/').pop();
  const res = await fetch(`/models/${file}`);
  if (!res.ok) throw new Error(`sunken: ${res.status} for ${file}`);
  return buildSunken(new Uint8Array(await res.arrayBuffer()));
}

export async function buildSunken(bytes: Uint8Array): Promise<SunkenModel> {
  await MeshoptDecoder.ready;
  const piece = readKit(bytes, MeshoptDecoder).get('sunken');
  if (!piece?.parts.paint) throw new Error('sunken: model has no paint mesh');
  return {
    paint: kitGeometry(piece.parts.paint),
    glow: piece.parts.glow ? kitGeometry(piece.parts.glow) : null,
    triangles: piece.triangles,
  };
}
