// Kit-built points of interest placed in empty parts of the archipelago via planKitWorld.
// Mixes pieces from the kit GLBs (the cannery adds a small kit of its own) and keeps one merged chunk per place so off-screen
// places cull cleanly and visible ones cost at most 2 draws (paint + glow).
import manifest from '@career-os/assets/manifest.json';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { type KitPiece, readKit } from '../engine/glbKit';
import { checkKitBudget, type KitLayout, type KitPlan, planKitWorld } from '../engine/kitWorld';
import { POI_LANDMARKS, type PoiId, type PoiLandmark } from '../engine/pois';
import cindercliffLayout from '../models/cindercliff-hamlet-layout.json';
import galewatchLayout from '../models/galewatch-wreck-layout.json';
import saltworksLayout from '../models/saltworks-cannery-layout.json';

export type PoiKitPrefix = 'bw' | 'mh' | 'lw' | 'ss' | 'ls' | 'cn';

export const POI_KITS: Record<PoiKitPrefix, keyof typeof manifest.assets> = {
  bw: 'bellwatch',
  mh: 'millhaven',
  lw: 'lastwatch',
  ss: 'sunken',
  ls: 'landscape',
  cn: 'cannery',
};

export const POI_LAYOUTS: Record<PoiId, KitLayout> = {
  'saltworks-cannery': { pieces: saltworksLayout.pieces },
  'galewatch-wreck': { pieces: galewatchLayout.pieces },
  'cindercliff-hamlet': { pieces: cindercliffLayout.pieces },
};

export type BuiltPoi = {
  landmark: PoiLandmark;
  plan: KitPlan;
  problems: string[];
};

const fetchKit = async (id: keyof typeof manifest.assets) => {
  const file = manifest.assets[id].export.file.split('/').pop();
  const res = await fetch(`/models/${file}`);
  if (!res.ok) throw new Error(`pois: ${res.status} for ${file}`);
  return new Uint8Array(await res.arrayBuffer());
};

/** Plans one POI against a decoded kit cache. Pure once bytes are passed. */
export async function buildPoi(
  id: PoiId,
  bytes: Partial<Record<PoiKitPrefix, Uint8Array>>,
): Promise<BuiltPoi> {
  await MeshoptDecoder.ready;
  const landmark = POI_LANDMARKS.find((p) => p.id === id);
  if (!landmark) throw new Error(`pois: unknown landmark "${id}"`);
  const all = new Map<string, KitPiece>();
  for (const prefix of landmark.kits) {
    const raw = bytes[prefix];
    if (!raw) throw new Error(`pois: missing kit "${prefix}" for ${id}`);
    for (const [name, piece] of readKit(raw, MeshoptDecoder)) {
      all.set(`${prefix}:${name}`, piece);
    }
  }
  const plan = planKitWorld(all, POI_LAYOUTS[id]);
  const problems = checkKitBudget(plan);
  if (problems.length) console.warn(`${id} is over budget:`, problems.join('; '));
  return { landmark, plan, problems };
}

/** Loads every kit once and plans all kit-built POIs in the archipelago. */
export async function loadPois(): Promise<BuiltPoi[]> {
  const needed = new Set<PoiKitPrefix>();
  for (const p of POI_LANDMARKS) for (const k of p.kits) needed.add(k);
  const prefixes = [...needed];
  const loaded = await Promise.all(prefixes.map((k) => fetchKit(POI_KITS[k])));
  const bytes: Partial<Record<PoiKitPrefix, Uint8Array>> = {};
  prefixes.forEach((k, i) => {
    bytes[k] = loaded[i];
  });
  return Promise.all(POI_LANDMARKS.map((p) => buildPoi(p.id, bytes)));
}

/** Where the hall's lantern hangs, in the hall's own axes (cannery.studio.mjs). */
const LAMP = { x: 0, y: 0.59, z: 0.2 };

/** The roofed space of a place and the lamp in it, if it has one: the cannery's open packing hall. */
export function poiRoom(id: PoiId) {
  const hall = POI_LAYOUTS[id].pieces.find((p) => p.piece === 'cn:hall');
  if (!hall) return undefined;
  const [x, y, z] = hall.at;
  const yaw = hall.yaw ?? 0;
  const lamp = {
    x: x + LAMP.x * Math.cos(yaw) + LAMP.z * Math.sin(yaw),
    y: y + LAMP.y,
    z: z - LAMP.x * Math.sin(yaw) + LAMP.z * Math.cos(yaw),
  };
  return { x, y, z, yaw, halfWidth: 1.13, halfDepth: 0.885, height: 1.6, lamp };
}
