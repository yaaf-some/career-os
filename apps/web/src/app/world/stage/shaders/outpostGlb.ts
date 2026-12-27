// Small points of interest built only from kit pieces: a layout over the Bellwatch, Millhaven and
// landscape kits (models/outposts-layout.json), no new modelling. Optional: a failure leaves the bay as it was.
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { type KitPiece, readKit } from '../engine/glbKit';
import { checkKitBudget, type KitLayout, type KitPlan, planKitWorld } from '../engine/kitWorld';
import { type SceneAssetPool, withSceneAssets } from '../engine/sceneAssetPool';
import layout from '../models/outposts-layout.json';

export const OUTPOST_LAYOUT: KitLayout = { pieces: layout.pieces };
const KITS = { bw: 'bellwatch', mh: 'millhaven', ls: 'landscape' } as const;

export async function loadOutposts(pool?: SceneAssetPool): Promise<KitPlan> {
  return withSceneAssets(
    ['bellwatch', 'millhaven', 'landscape'],
    ([bw, mh, ls]) => buildOutposts({ bw, mh, ls }),
    pool,
  );
}

/** Puts every kit's pieces in one set, named `<kit>:<piece>`, and plans the layout over it. */
export async function buildOutposts(bytes: Record<keyof typeof KITS, Uint8Array>): Promise<KitPlan> {
  await MeshoptDecoder.ready;
  const all = new Map<string, KitPiece>();
  for (const key of Object.keys(KITS) as (keyof typeof KITS)[]) {
    for (const [name, piece] of readKit(bytes[key], MeshoptDecoder)) all.set(`${key}:${name}`, piece);
  }
  const plan = planKitWorld(all, OUTPOST_LAYOUT);
  const over = checkKitBudget(plan);
  if (over.length) console.warn('outposts are over budget:', over.join('; '));
  return plan;
}
