// Small points of interest built only from kit pieces: a layout over the Bellwatch, Millhaven and
// landscape kits (models/outposts-layout.json), no new modelling. Optional: a failure leaves the bay as it was.
import manifest from '@career-os/assets/manifest.json';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { type KitPiece, readKit } from '../engine/glbKit';
import { checkKitBudget, type KitLayout, type KitPlan, planKitWorld } from '../engine/kitWorld';
import layout from '../models/outposts-layout.json';

export const OUTPOST_LAYOUT: KitLayout = { pieces: layout.pieces };
const KITS = { bw: 'bellwatch', mh: 'millhaven', ls: 'landscape' } as const;

const fetchKit = async (id: (typeof KITS)[keyof typeof KITS]) => {
  const file = manifest.assets[id].export.file.split('/').pop();
  const res = await fetch(`/models/${file}`);
  if (!res.ok) throw new Error(`outposts: ${res.status} for ${file}`);
  return new Uint8Array(await res.arrayBuffer());
};

export async function loadOutposts(): Promise<KitPlan> {
  const [bw, mh, ls] = await Promise.all([
    fetchKit('bellwatch'),
    fetchKit('millhaven'),
    fetchKit('landscape'),
  ]);
  return buildOutposts({ bw, mh, ls });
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
