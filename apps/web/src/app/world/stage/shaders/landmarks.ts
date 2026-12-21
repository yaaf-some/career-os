// Preview of the painted landmark models (`?landmarks=1`): Bellwatch on its stilts and the
// Millhaven kit, built in Blender (packages/assets) from the approved Field Notes plates.
// Loaded on demand so the default game never downloads them; createArchipelago swaps them in for
// the procedural towns once both files are in. Look rules: docs/design/model-style.md.
import manifest from '@career-os/assets/manifest.json';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import { type KitPart, type KitPlacement, readKit } from '../engine/glbKit';
import { checkKitBudget, planKitWorld } from '../engine/kitWorld';
import layout from '../models/millhaven-layout.json';

export const MILLHAVEN_LAYOUT: readonly KitPlacement[] = layout.pieces;

export function kitGeometry(part: KitPart): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(part.position, 3));
  g.setAttribute('normal', new BufferAttribute(part.normal, 3));
  g.setAttribute('aPaint', new BufferAttribute(part.paint, 3));
  g.setAttribute('aAo', new BufferAttribute(part.ao, 1));
  g.setIndex(new BufferAttribute(part.index, 1));
  g.computeBoundingSphere();
  return g;
}

export type Anchor = { key: string; at: [number, number, number] };

export type LandmarkModels = {
  bellwatch: { paint: BufferGeometry; glow: BufferGeometry | null; anchors: Anchor[]; triangles: number };
  millhaven: {
    paint: BufferGeometry;
    glow: BufferGeometry | null;
    wheel: BufferGeometry;
    wheelAt: readonly number[];
    anchors: Anchor[];
    triangles: number;
  };
  bytes: number;
};

const url = (file: string) => `/models/${file.split('/').pop()}`;

async function fetchGlb(file: string): Promise<Uint8Array> {
  const res = await fetch(url(file));
  if (!res.ok) throw new Error(`landmarks: ${res.status} for ${url(file)}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Fetches both exports named in the asset manifest and builds the preview geometry. */
export async function loadLandmarks(): Promise<LandmarkModels> {
  const [bw, mh] = await Promise.all([
    fetchGlb(manifest.assets.bellwatch.export.file),
    fetchGlb(manifest.assets.millhaven.export.file),
  ]);
  return buildLandmarks(bw, mh);
}

/** Bellwatch as one model; Millhaven placed from its layout, merged to one mesh per material. */
export async function buildLandmarks(bw: Uint8Array, mh: Uint8Array): Promise<LandmarkModels> {
  await MeshoptDecoder.ready;
  const town = readKit(bw, MeshoptDecoder).get('bellwatch');
  if (!town?.parts.paint) throw new Error('landmarks: bellwatch.glb has no paint mesh');
  const bellwatch = {
    paint: kitGeometry(town.parts.paint),
    glow: town.parts.glow ? kitGeometry(town.parts.glow) : null,
    anchors: Object.entries(town.anchors).map(([key, at]) => ({ key, at })),
    triangles: town.triangles,
  };

  const kit = readKit(mh, MeshoptDecoder);
  const plan = planKitWorld(kit, { pieces: MILLHAVEN_LAYOUT, skip: ['wheel'] });
  const over = checkKitBudget(plan);
  if (over.length) console.warn('millhaven kit is over budget:', over.join('; '));
  const merged = { parts: plan.chunks[0]?.parts ?? {}, anchors: plan.anchors, triangles: plan.triangles };
  const wheelPiece = kit.get('wheel');
  const wheelAt = MILLHAVEN_LAYOUT.find((e) => e.piece === 'wheel')?.at;
  if (!merged.parts.paint || !wheelPiece?.parts.paint || !wheelAt) {
    throw new Error('landmarks: millhaven.glb is missing its paint mesh or wheel');
  }
  return {
    bellwatch,
    millhaven: {
      paint: kitGeometry(merged.parts.paint),
      glow: merged.parts.glow ? kitGeometry(merged.parts.glow) : null,
      wheel: kitGeometry(wheelPiece.parts.paint),
      wheelAt,
      anchors: merged.anchors,
      triangles: merged.triangles + wheelPiece.triangles,
    },
    bytes: bw.byteLength + mh.byteLength,
  };
}

export type LastWatchModel = {
  paint: BufferGeometry;
  glow: BufferGeometry | null;
  beacon: readonly number[] | null;
  triangles: number;
};

/** The lighthouse, keeper's cottage and stair above Bellwatch (Last Watch board). Optional. */
export async function loadLastWatch(): Promise<LastWatchModel> {
  return buildLastWatch(await fetchGlb(manifest.assets.lastwatch.export.file));
}

export async function buildLastWatch(bytes: Uint8Array): Promise<LastWatchModel> {
  await MeshoptDecoder.ready;
  const piece = readKit(bytes, MeshoptDecoder).get('lastwatch');
  if (!piece?.parts.paint) throw new Error('lastwatch: model has no paint mesh');
  return {
    paint: kitGeometry(piece.parts.paint),
    glow: piece.parts.glow ? kitGeometry(piece.parts.glow) : null,
    beacon: piece.anchors.beacon ?? null,
    triangles: piece.triangles,
  };
}
