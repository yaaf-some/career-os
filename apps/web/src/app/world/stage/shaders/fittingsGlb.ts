// The harbour fittings kit (S5-05): the buoy lamp, the bottle's cork and note, and the dock
// milestones. They replace the plain spheres, cylinders and cones those objects were first drawn
// with; the primitives stay as the fallback when the file does not load.
import manifest from '@career-os/assets/manifest.json';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { type BufferGeometry, type Material, Mesh, type Object3D } from 'three/webgpu';
import { readKit } from '../engine/glbKit';
import { kitGeometry } from './landmarks';

export const FITTINGS_URL = `/models/${manifest.assets.fittings.export.file.split('/').pop()}`;

export type Fittings = {
  beacon: BufferGeometry;
  beaconGlass: BufferGeometry;
  cork: BufferGeometry;
  note: BufferGeometry;
  crate: BufferGeometry;
  lamp: BufferGeometry;
  lampGlass: BufferGeometry;
  mast: BufferGeometry;
  pennant: BufferGeometry;
};

export async function buildFittings(bytes: Uint8Array): Promise<Fittings> {
  await MeshoptDecoder.ready;
  const kit = readKit(bytes, MeshoptDecoder);
  const part = (piece: string, material: 'paint' | 'glow') => {
    const found = kit.get(piece)?.parts[material];
    if (!found) throw new Error(`fittings: ${piece} has no ${material} mesh`);
    return kitGeometry(found);
  };
  return {
    beacon: part('beacon', 'paint'),
    beaconGlass: part('beacon_glass', 'glow'),
    cork: part('cork', 'paint'),
    note: part('note', 'paint'),
    crate: part('crate', 'paint'),
    lamp: part('lamp', 'paint'),
    lampGlass: part('lamp', 'glow'),
    mast: part('mast', 'paint'),
    pennant: part('pennant', 'paint'),
  };
}

/** Resolves null when the kit cannot be read, so the caller keeps its primitives. */
export async function loadFittings(url: string = FITTINGS_URL): Promise<Fittings | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status}`);
    return await buildFittings(new Uint8Array(await res.arrayBuffer()));
  } catch (err) {
    console.warn('fittings did not load', url, err);
    return null;
  }
}

export type FittingTargets = {
  /** `beacon` is the blinking light; its collar and hood are added beside it at `lampHeight`. */
  buoys: readonly { group: Object3D; beacon: Mesh }[];
  lampHeight: number;
  bottles: readonly { cork: Mesh; note: Mesh }[];
  dock: { crate: Mesh; lantern: Mesh; mast: Mesh; pennant: Mesh };
  /** The milestone pennant at the trawler's masthead. */
  boatPennant: Mesh;
};

/**
 * Swaps every target over to its kit piece. `dockPaint` carries the town's see-through mask.
 * Returns the one geometry it makes itself (the masthead flag), for the caller to dispose.
 */
export function fitOut(
  kit: Fittings,
  t: FittingTargets,
  paint: Material,
  dockPaint: Material,
): BufferGeometry {
  const wear = (mesh: Mesh, geometry: BufferGeometry, material: Material) => {
    mesh.geometry = geometry;
    mesh.material = material;
  };
  for (const { group, beacon } of t.buoys) {
    beacon.geometry = kit.beaconGlass; // its material says calm or hot, set per job
    beacon.position.y = t.lampHeight;
    const frame = new Mesh(kit.beacon, paint);
    frame.position.y = t.lampHeight;
    frame.castShadow = true;
    group.add(frame);
  }
  for (const { cork, note } of t.bottles) {
    wear(cork, kit.cork, paint);
    wear(note, kit.note, paint);
  }

  const { crate, lantern, mast, pennant } = t.dock;
  wear(crate, kit.crate, dockPaint);
  lantern.geometry = kit.lampGlass; // keeps the office window material, so it follows that window
  const lampFrame = new Mesh(kit.lamp, dockPaint);
  lampFrame.castShadow = true;
  lantern.add(lampFrame);
  wear(mast, kit.mast, dockPaint);
  mast.position.set(0, 0, 0);
  mast.castShadow = true;
  wear(pennant, kit.pennant, dockPaint);
  pennant.rotation.set(0, 0, 0);
  pennant.position.set(0.028, 0.72, 0);

  // The trawler turns this mesh a quarter turn about Z and places it on the masthead, so the flag
  // is laid along local Y to fly aft with its hoist on the mast.
  const flag = kit.pennant
    .clone()
    .rotateZ(Math.PI / 2)
    .scale(0.85, 0.85, 0.85);
  t.boatPennant.geometry = flag; // keeps its bright cloth material: it must read against the sky
  return flag;
}
