// Preview of the painted landmark models (`?landmarks=1`): Bellwatch on its stilts and the
// Millhaven kit, built in Blender (packages/assets) from the approved Field Notes plates.
// Loaded on demand so the default game never downloads them; createArchipelago swaps them in for
// the procedural towns once both files are in. Look rules: docs/design/model-style.md.
import manifest from '@career-os/assets/manifest.json';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import { type KitPart, type KitPiece, type KitPlacement, readKit } from '../engine/glbKit';
import { checkKitBudget, planKitWorld, TOWN_BUDGET } from '../engine/kitWorld';
import bellwatchLayout from '../models/bellwatch-layout.json';
import watchLayout from '../models/lastwatch-layout.json';
import layout from '../models/millhaven-layout.json';

export const MILLHAVEN_LAYOUT: readonly KitPlacement[] = layout.pieces;
export const BELLWATCH_LAYOUT: readonly KitPlacement[] = bellwatchLayout.pieces;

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
  /** Budget problems found by checkKitBudget for either town; empty when both fit. */
  problems: string[];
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
  // These loaders consume a single merged paint/glow pair, including frequently repeated props.
  const bwPlan = planKitWorld(readKit(bw, MeshoptDecoder), {
    instanceFrom: Infinity,
    pieces: BELLWATCH_LAYOUT,
  });
  const bwOver = checkKitBudget(bwPlan);
  if (bwOver.length) console.warn('bellwatch kit is over budget:', bwOver.join('; '));
  const bwParts = bwPlan.chunks[0]?.parts ?? {};
  if (!bwParts.paint) throw new Error('landmarks: bellwatch.glb has no paint mesh');
  const bellwatch = {
    paint: kitGeometry(bwParts.paint),
    glow: bwParts.glow ? kitGeometry(bwParts.glow) : null,
    // 'bell_tower:beacon' is named 'beacon' for the game, 'house_turret:chimney_0' 'chimney_0'
    anchors: bwPlan.anchors.map((a) => ({ key: a.key.split(':').pop() as string, at: a.at })),
    triangles: bwPlan.triangles,
  };

  const kit = readKit(mh, MeshoptDecoder);
  const plan = planKitWorld(kit, { instanceFrom: Infinity, pieces: MILLHAVEN_LAYOUT, skip: ['wheel'] });
  const merged = { parts: plan.chunks[0]?.parts ?? {}, anchors: plan.anchors, triangles: plan.triangles };
  const wheelPiece = kit.get('wheel');
  const wheelAt = MILLHAVEN_LAYOUT.find((e) => e.piece === 'wheel')?.at;
  if (!merged.parts.paint || !wheelPiece?.parts.paint || !wheelAt) {
    throw new Error('landmarks: millhaven.glb is missing its paint mesh or wheel');
  }
  // The wheel is rendered separately, but still spends the town's triangle budget.
  const triangles = plan.triangles + wheelPiece.triangles;
  const over = checkKitBudget({ ...plan, triangles });
  if (over.length) console.warn('millhaven kit is over budget:', over.join('; '));
  return {
    bellwatch,
    millhaven: {
      paint: kitGeometry(merged.parts.paint),
      glow: merged.parts.glow ? kitGeometry(merged.parts.glow) : null,
      wheel: kitGeometry(wheelPiece.parts.paint),
      wheelAt,
      anchors: merged.anchors,
      triangles,
    },
    bytes: bw.byteLength + mh.byteLength,
    problems: [...bwOver.map((p) => `bellwatch: ${p}`), ...over.map((p) => `millhaven: ${p}`)],
  };
}

type DetailPlacement = KitPlacement & { far: string | null };

export function planLandmark(kit: Map<string, KitPiece>, layout: readonly DetailPlacement[], limit: number) {
  // Select detail per placement before merging. Never allocate or re-merge during sailing.
  function level(pieces: readonly KitPlacement[]) {
    const plan = planKitWorld(kit, { pieces, instanceFrom: Infinity });
    const problems = checkKitBudget(plan, {
      ...TOWN_BUDGET,
      maxPieceTriangles: 800,
      maxTownTriangles: limit,
      maxChunks: 1,
      maxInstancedTypes: 0,
    });
    if (problems.length) throw new Error(problems.join('; '));
    const parts = plan.chunks[0]?.parts;
    if (!parts?.paint || !parts.glow) throw new Error('missing landmark paint or glow');
    return {
      paint: parts.paint,
      glow: parts.glow,
      triangles: plan.triangles,
      beacon: plan.anchors.find((a) => a.key.endsWith(':beacon'))?.at,
      perPiece: plan.perPiece,
    };
  }
  const near = level(layout);
  const far = level(layout.flatMap((p) => (p.far ? [{ ...p, piece: p.far }] : [])));
  const geometry = (l: typeof near) => ({ ...l, paint: kitGeometry(l.paint), glow: kitGeometry(l.glow) });
  return { ...geometry(near), far: geometry(far) };
}

export type LandmarkKit = ReturnType<typeof planLandmark>;

export async function loadLastWatch() {
  return buildLastWatch(await fetchGlb(manifest.assets.lastwatch.export.file));
}

export async function buildLastWatch(bytes: Uint8Array) {
  await MeshoptDecoder.ready;
  return planLandmark(readKit(bytes, MeshoptDecoder), watchLayout.pieces, 8000);
}
