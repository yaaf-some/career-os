/**
 * Kit worlds: a location is a layout file of placed kit pieces, not a model.
 *
 * A kit GLB holds many small pieces (one top-level node each); a layout lists where they stand.
 * `planKitWorld` turns the two into draw-ready parts, choosing per piece how it is drawn:
 *
 * - **Merged chunks** (the default). Placements are merged per material into spatial chunks of
 *   `cell` units (or one chunk when `cell` is 0). One draw per material per chunk, and three
 *   culls a chunk by its own bounding sphere, so a large world only draws what is in view. For the
 *   few dozen pieces of a town this is the cheapest on a phone: instancing a 100-triangle crate
 *   costs a draw call per piece type, merging costs none.
 * - **Instances**, for a piece placed `instanceFrom` or more times (reeds, pines, rocks, deck
 *   tiles in a big world). One draw however many, and the piece's triangles are stored once.
 *
 * Pure TypeScript, no three imports (`kitMeshes.ts` turns a plan into meshes), so the budget guard
 * below runs in plain unit tests.
 */

import { type KitPart, type KitPiece, type KitPlacement, mergeKit, placeMatrix } from './glbKit';

export type KitPieceLod = {
  /** Lower-detail piece name in the same kit GLB (e.g. "cliff_face_a_lod1"). */
  lodPiece?: string;
  /** Camera distance (game units) beyond which the LOD piece is shown. */
  lodDistance?: number;
  /** Camera distance (game units) beyond which the piece/chunk is hidden. */
  cullDistance?: number;
};

export type KitLayout = {
  /** Pieces to place, in order. */
  pieces: readonly KitPlacement[];
  /** Chunk size in game units; 0 or absent puts everything in one chunk. */
  cell?: number;
  /** A piece placed this many times or more is instanced instead of merged (default 24). */
  instanceFrom?: number;
  /** Pieces that are anchors only, or drawn by their own code (the mill wheel). */
  skip?: readonly string[];
  /** Optional per-piece LOD substitution and cull distances. */
  lods?: Record<string, KitPieceLod>;
};

export type KitLodLevel = {
  parts: Record<string, KitPart>;
  distance: number;
  triangles: number;
};

export type KitChunk = {
  key: string;
  parts: Record<string, KitPart>;
  /** Bounding sphere of the placed pieces (x, y, z, radius), for culling and the budget. */
  sphere: readonly [number, number, number, number];
  triangles: number;
  lod?: KitLodLevel;
  cullDistance?: number;
};

export type KitInstanced = {
  piece: string;
  parts: Record<string, KitPart>;
  /** Column-major 4x4 per instance, 16 floats each. */
  matrices: Float32Array;
  count: number;
  triangles: number;
  lod?: KitLodLevel;
  cullDistance?: number;
  /** World-space xyz center per instance, 3 floats each, for distance checks. */
  centers?: Float32Array;
};

export type KitPlan = {
  chunks: KitChunk[];
  instanced: KitInstanced[];
  anchors: { key: string; at: [number, number, number] }[];
  /** Triangles drawn when everything is in view. */
  triangles: number;
  /** Triangles drawn when all LOD-configured pieces use their LOD mesh. */
  lodTriangles: number;
  /** Placements per piece and the piece's own triangle count. */
  perPiece: Record<string, { count: number; triangles: number; lodPiece?: string; lodTriangles?: number }>;
};

export const DEFAULT_INSTANCE_FROM = 24;
const DEFAULT_LOD_DISTANCE = 40;

export function planKitWorld(pieces: Map<string, KitPiece>, layout: KitLayout): KitPlan {
  const skip = layout.skip ?? [];
  const instanceFrom = layout.instanceFrom ?? DEFAULT_INSTANCE_FROM;
  const cell = layout.cell ?? 0;
  const lods = layout.lods ?? {};

  for (const [name, spec] of Object.entries(lods)) {
    if (spec.lodPiece && !pieces.has(spec.lodPiece)) {
      throw new Error(`kitWorld: no LOD piece "${spec.lodPiece}" for "${name}"`);
    }
  }

  const counts = new Map<string, number>();
  for (const e of layout.pieces) counts.set(e.piece, (counts.get(e.piece) ?? 0) + 1);
  const perPiece: KitPlan['perPiece'] = {};
  for (const [name, count] of counts) {
    const piece = pieces.get(name);
    if (!piece) throw new Error(`kitWorld: no piece "${name}"`);
    const spec = lods[name];
    const lodPiece = spec?.lodPiece ? pieces.get(spec.lodPiece) : undefined;
    perPiece[name] = {
      count,
      triangles: piece.triangles,
      ...(spec?.lodPiece && lodPiece ? { lodPiece: spec.lodPiece, lodTriangles: lodPiece.triangles } : {}),
    };
  }

  const isInstanced = (name: string) => !skip.includes(name) && (counts.get(name) ?? 0) >= instanceFrom;

  // Instanced pieces
  const instanced: KitInstanced[] = [];
  for (const [name, count] of counts) {
    if (!isInstanced(name)) continue;
    const piece = pieces.get(name) as KitPiece;
    const spec = lods[name];
    const matrices = new Float32Array(count * 16);
    const centers = spec ? new Float32Array(count * 3) : undefined;
    let n = 0;
    for (const e of layout.pieces) {
      if (e.piece !== name) continue;
      const m = placeMatrix(e.at, e.yaw ?? 0);
      const k = e.scale ?? 1;
      for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) m[i] *= k;
      if (centers) {
        centers[n * 3] = e.at[0];
        centers[n * 3 + 1] = e.at[1];
        centers[n * 3 + 2] = e.at[2];
      }
      matrices.set(m, n++ * 16);
    }
    const lodPiece = spec?.lodPiece ? (pieces.get(spec.lodPiece) as KitPiece) : undefined;
    instanced.push({
      piece: name,
      parts: piece.parts as Record<string, KitPart>,
      matrices,
      count,
      triangles: piece.triangles * count,
      ...(lodPiece
        ? {
            lod: {
              parts: lodPiece.parts as Record<string, KitPart>,
              distance: spec?.lodDistance ?? DEFAULT_LOD_DISTANCE,
              triangles: lodPiece.triangles * count,
            },
          }
        : {}),
      ...(spec?.cullDistance !== undefined ? { cullDistance: spec.cullDistance } : {}),
      ...(centers ? { centers } : {}),
    });
  }

  // Merged chunks
  const buckets = new Map<string, KitPlacement[]>();
  for (const e of layout.pieces) {
    if (isInstanced(e.piece) || skip.includes(e.piece)) continue;
    const key = cell > 0 ? `${Math.floor(e.at[0] / cell)},${Math.floor(e.at[2] / cell)}` : 'all';
    const list = buckets.get(key);
    if (list) list.push(e);
    else buckets.set(key, [e]);
  }
  const chunks: KitChunk[] = [];
  for (const [key, list] of buckets) {
    const merged = mergeKit(pieces, list);
    let minLodDist = Infinity;
    let hasLodPiece = false;
    let allHaveCull = true;
    let maxCullDist = 0;
    for (const e of list) {
      const spec = lods[e.piece];
      if (spec?.lodPiece) {
        hasLodPiece = true;
        minLodDist = Math.min(minLodDist, spec.lodDistance ?? DEFAULT_LOD_DISTANCE);
      }
      if (spec?.cullDistance !== undefined) {
        maxCullDist = Math.max(maxCullDist, spec.cullDistance);
      } else {
        allHaveCull = false;
      }
    }
    let lod: KitLodLevel | undefined;
    if (hasLodPiece) {
      const lodList: KitPlacement[] = [];
      for (const e of list) {
        const spec = lods[e.piece];
        if (spec?.cullDistance !== undefined && spec.cullDistance < minLodDist) continue;
        lodList.push(spec?.lodPiece ? { ...e, piece: spec.lodPiece } : e);
      }
      const mergedLod = mergeKit(pieces, lodList);
      lod = {
        parts: mergedLod.parts,
        distance: minLodDist,
        triangles: mergedLod.triangles,
      };
    }
    chunks.push({
      key,
      parts: merged.parts,
      sphere: boundingSphere(merged.parts),
      triangles: merged.triangles,
      ...(lod ? { lod } : {}),
      ...(allHaveCull && list.length > 0 ? { cullDistance: maxCullDist } : {}),
    });
  }

  // Anchors come from every placement, drawn or not, in layout order.
  const anchors = mergeKit(
    pieces,
    layout.pieces,
    layout.pieces.map((e) => e.piece),
  ).anchors;

  const triangles =
    chunks.reduce((a, c) => a + c.triangles, 0) + instanced.reduce((a, i) => a + i.triangles, 0);
  let lodTriangles = 0;
  for (const e of layout.pieces) {
    if (skip.includes(e.piece)) continue;
    const spec = lods[e.piece];
    const target = spec?.lodPiece
      ? (pieces.get(spec.lodPiece) as KitPiece)
      : (pieces.get(e.piece) as KitPiece);
    lodTriangles += target.triangles;
  }
  return { chunks, instanced, anchors, triangles, lodTriangles, perPiece };
}

function boundingSphere(parts: Record<string, KitPart>): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const part of Object.values(parts)) {
    const p = part.position;
    for (let i = 0; i < p.length; i += 3) {
      x0 = Math.min(x0, p[i]);
      x1 = Math.max(x1, p[i]);
      y0 = Math.min(y0, p[i + 1]);
      y1 = Math.max(y1, p[i + 1]);
      z0 = Math.min(z0, p[i + 2]);
      z1 = Math.max(z1, p[i + 2]);
    }
  }
  if (x0 === Infinity) return [0, 0, 0, 0];
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const cz = (z0 + z1) / 2;
  return [cx, cy, cz, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2];
}

/** Limits a kit world has to stay inside (iPhone budget). Replaces the old single-file cap. */
export type KitBudget = {
  /** Triangles in any one piece (a piece is modelled once, so this is the detail budget). */
  maxPieceTriangles: number;
  /** Triangles drawn with everything in view. */
  maxTownTriangles: number;
  /** Merged chunks; each is a draw per material. */
  maxChunks: number;
  /** Instanced piece types; each is a draw per material. */
  maxInstancedTypes: number;
  /** Optional cap on LOD1 triangle count relative to the full piece (e.g. 0.65). */
  maxLodRatio?: number;
  /** Optional cap on total placed triangles when all LOD-configured pieces use LOD1. */
  maxLodTriangles?: number;
};

export const TOWN_BUDGET: KitBudget = {
  maxPieceTriangles: 3_500,
  maxTownTriangles: 18_000,
  maxChunks: 6,
  maxInstancedTypes: 6,
};

/** Problems with a plan against a budget; empty means it fits. */
export function checkKitBudget(plan: KitPlan, budget: KitBudget = TOWN_BUDGET): string[] {
  const problems: string[] = [];
  for (const [name, p] of Object.entries(plan.perPiece)) {
    if (p.triangles > budget.maxPieceTriangles) {
      problems.push(`piece ${name} has ${p.triangles} triangles (limit ${budget.maxPieceTriangles})`);
    }
    if (budget.maxLodRatio !== undefined && p.lodTriangles !== undefined) {
      const cap = Math.ceil(p.triangles * budget.maxLodRatio);
      if (p.lodTriangles >= p.triangles || p.lodTriangles > cap) {
        problems.push(
          `piece ${name} LOD (${p.lodPiece}) has ${p.lodTriangles} triangles (limit ${cap} for ${p.triangles})`,
        );
      }
    }
  }
  if (plan.triangles > budget.maxTownTriangles) {
    problems.push(`placed ${plan.triangles} triangles (limit ${budget.maxTownTriangles})`);
  }
  if (budget.maxLodTriangles !== undefined && plan.lodTriangles > budget.maxLodTriangles) {
    problems.push(`placed LOD ${plan.lodTriangles} triangles (limit ${budget.maxLodTriangles})`);
  }
  if (plan.chunks.length > budget.maxChunks) {
    problems.push(`${plan.chunks.length} chunks (limit ${budget.maxChunks})`);
  }
  if (plan.instanced.length > budget.maxInstancedTypes) {
    problems.push(`${plan.instanced.length} instanced piece types (limit ${budget.maxInstancedTypes})`);
  }
  return problems;
}

/** Landscape kits cover the whole bay, so they get more (culled) chunks than a town. */
export const LANDSCAPE_BUDGET: KitBudget = {
  maxPieceTriangles: 600,
  maxTownTriangles: 24_000,
  maxChunks: 24,
  maxInstancedTypes: 6,
  maxLodRatio: 0.65,
  maxLodTriangles: 14_000,
};
