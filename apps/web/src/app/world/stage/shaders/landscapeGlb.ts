// The landscape kit (boulders, sea stacks, tufts, drift logs, shingle) placed around the islands from
// models/landscape-layout.json. Boulders are placed often enough to be instanced; the rest merge into
// spatial chunks that cull themselves. Optional: a load failure leaves the bay as it was.
import manifest from '@career-os/assets/manifest.json';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { readKit } from '../engine/glbKit';
import {
  checkKitBudget,
  type KitLayout,
  type KitPlan,
  LANDSCAPE_BUDGET,
  planKitWorld,
} from '../engine/kitWorld';
import layout from '../models/landscape-layout.json';

export const LANDSCAPE_LAYOUT: KitLayout = {
  pieces: layout.pieces,
  cell: layout.cell,
  lods: layout.lods,
};

export async function loadLandscape(): Promise<KitPlan> {
  const file = manifest.assets.landscape.export.file.split('/').pop();
  const res = await fetch(`/models/${file}`);
  if (!res.ok) throw new Error(`landscape: ${res.status} for ${file}`);
  return buildLandscape(new Uint8Array(await res.arrayBuffer()));
}

export async function buildLandscape(bytes: Uint8Array): Promise<KitPlan> {
  await MeshoptDecoder.ready;
  const plan = planKitWorld(readKit(bytes, MeshoptDecoder), LANDSCAPE_LAYOUT);
  const over = checkKitBudget(plan, LANDSCAPE_BUDGET);
  if (over.length) console.warn('landscape kit is over budget:', over.join('; '));
  return plan;
}
