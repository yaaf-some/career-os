// The Sunken Sun village (Field Notes board "Sunken Sun"): white arched houses, an ochre tower and
// umbrella pines on the eastern headland. Optional: a load failure leaves the bay as it was.
import manifest from '@career-os/assets/manifest.json';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { readKit } from '../engine/glbKit';
import layout from '../models/sunken-layout.json';
import { planLandmark } from './landmarks';

/** Where the village stands: the eastern sea stack, turned to face the bay. */
export const SUNKEN_SITE = { islandId: 'stack-e', yaw: -Math.PI / 2, scale: 0.9 } as const;

export async function loadSunken() {
  const file = manifest.assets.sunken.export.file.split('/').pop();
  const res = await fetch(`/models/${file}`);
  if (!res.ok) throw new Error(`sunken: ${res.status} for ${file}`);
  return buildSunken(new Uint8Array(await res.arrayBuffer()));
}

export async function buildSunken(bytes: Uint8Array) {
  await MeshoptDecoder.ready;
  return planLandmark(readKit(bytes, MeshoptDecoder), layout.pieces, 3500);
}
