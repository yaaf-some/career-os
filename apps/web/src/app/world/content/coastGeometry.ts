// Neutral filled planar geometry. Static decoded mesh surfaces remain a separate preflight.
const EPSILON = 1e-9;
const SECTOR_SIZE = 64;
export type CoastPoint = readonly [number, number];
export type CoastBounds = Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
type Outline = Readonly<{ id: string; outline: readonly Readonly<{ x: number; z: number }>[] }>;
type Terrain = Outline & Readonly<{ kind: string }>;
export type GeometryLayout = Readonly<{
  bounds: CoastBounds;
  terrain: readonly Terrain[];
  plannedHarborPieces: readonly (Outline & Readonly<{ role: string }>)[];
}>;
type Box = readonly [number, number, number, number];

export const isPoint = (p: unknown): p is CoastPoint =>
  Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
export const point = (p: Readonly<{ x: number; z: number }>): CoastPoint => [p.x, p.z];
export const distance = (a: CoastPoint, b: CoastPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a: CoastPoint, b: CoastPoint, c: CoastPoint) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function pointEdge(p: CoastPoint, a: CoastPoint, b: CoastPoint) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return distance(p, [a[0] + dx * t, a[1] + dz * t]);
}
export function segmentDistance(a: CoastPoint, b: CoastPoint, c: CoastPoint, d: CoastPoint) {
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(pointEdge(a, c, d), pointEdge(b, c, d), pointEdge(c, a, b), pointEdge(d, a, b));
}
function inside(p: CoastPoint, points: readonly CoastPoint[]) {
  let hit = false;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0])
      hit = !hit;
  }
  return hit;
}
export function validatePolygon(points: readonly CoastPoint[]) {
  if (!Array.isArray(points) || points.length < 3 || points.length > 128 || !points.every(isPoint))
    return false;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (distance(a, b) <= EPSILON) return false;
    area += a[0] * b[1] - b[0] * a[1];
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      if (segmentDistance(a, b, points[j], points[(j + 1) % points.length]) <= EPSILON) return false;
    }
  }
  return area > EPSILON;
}
/**
 * Strict containment in a simple filled polygon. An inner vertex test alone
 * misses a straight edge crossing a concave water recess. Dry districts must
 * have positive margin from every mainland boundary; transition pieces own
 * actual contacts with the shoreline instead.
 */
export function polygonStrictInterior(inner: readonly CoastPoint[], outer: readonly CoastPoint[]): boolean {
  if (!validatePolygon(inner) || !validatePolygon(outer) || !inner.every((p) => inside(p, outer)))
    return false;
  for (let i = 0; i < inner.length; i++) {
    for (let j = 0; j < outer.length; j++) {
      if (
        segmentDistance(inner[i], inner[(i + 1) % inner.length], outer[j], outer[(j + 1) % outer.length]) <=
        EPSILON
      )
        return false;
    }
  }
  return true;
}
function prepare(row: Outline) {
  const points = row.outline.map(point);
  if (!validatePolygon(points)) throw Error('invalid polygon geometry');
  const bbox: Box = [
    Math.min(...points.map((p) => p[0])),
    Math.min(...points.map((p) => p[1])),
    Math.max(...points.map((p) => p[0])),
    Math.max(...points.map((p) => p[1])),
  ];
  return { id: row.id, points, bbox };
}

/** All polygon AABBs, including solid interiors, stay resident independently of render streaming. */
export function createClearance(layout: GeometryLayout, { terrainOnly = false, indexed = true } = {}) {
  // Dry pieces must validate onto land, but remain physical solids as a second line of defense.
  const rows = terrainOnly ? layout.terrain : [...layout.terrain, ...layout.plannedHarborPieces];
  const solids = rows.map(prepare);
  const { minX, maxX, minZ, maxZ } = layout.bounds;
  if (![minX, maxX, minZ, maxZ].every(Number.isFinite) || minX >= maxX || minZ >= maxZ || solids.length > 128)
    throw Error('invalid coast bounds');
  if (solids.some((s) => s.bbox[0] < minX || s.bbox[1] < minZ || s.bbox[2] > maxX || s.bbox[3] > maxZ))
    throw Error('polygon outside coast bounds');
  const grid = new Map<string, number[]>();
  function cells(box: Box) {
    const [l, t, r, b] = box;
    const out: string[] = [];
    const count =
      (Math.floor((r - minX) / SECTOR_SIZE) - Math.floor((l - minX) / SECTOR_SIZE) + 1) *
      (Math.floor((b - minZ) / SECTOR_SIZE) - Math.floor((t - minZ) / SECTOR_SIZE) + 1);
    if (!Number.isSafeInteger(count) || count > 256) throw Error('coast sector span');
    for (let x = Math.floor((l - minX) / SECTOR_SIZE); x <= Math.floor((r - minX) / SECTOR_SIZE); x++)
      for (let z = Math.floor((t - minZ) / SECTOR_SIZE); z <= Math.floor((b - minZ) / SECTOR_SIZE); z++)
        out.push(`${x},${z}`);
    return out;
  }
  if (indexed)
    solids.forEach((s, i) => {
      // Include all touched cells, even a shape's interior and exact sector seam.
      for (const key of cells(s.bbox)) {
        const bucket = grid.get(key) ?? [];
        bucket.push(i);
        grid.set(key, bucket);
      }
    });
  function candidates(box: Box) {
    if (!indexed) return solids;
    const seen = new Set<number>();
    for (const key of cells(box)) for (const i of grid.get(key) ?? []) seen.add(i);
    return [...seen].sort((a, b) => a - b).map((i) => solids[i]);
  }
  // The margin is conservative; tangency is blocked at land and the finite map boundary.
  function sweep(a: CoastPoint, b: CoastPoint, radius: number): string | null {
    if (!isPoint(a) || !isPoint(b) || !Number.isFinite(radius) || radius < 0) throw Error('invalid sweep');
    const r = radius + EPSILON;
    if ([a, b].some(([x, z]) => Math.min(x - minX, maxX - x, z - minZ, maxZ - z) <= r)) return 'boundary';
    const box: Box = [
      Math.min(a[0], b[0]) - r,
      Math.min(a[1], b[1]) - r,
      Math.max(a[0], b[0]) + r,
      Math.max(a[1], b[1]) + r,
    ];
    for (const {
      id,
      points,
      bbox: [l, t, rr, bb],
    } of candidates(box)) {
      if (box[2] < l || box[0] > rr || box[3] < t || box[1] > bb) continue;
      if (inside(a, points) || inside(b, points)) return id;
      for (let i = 0; i < points.length; i++)
        if (segmentDistance(a, b, points[i], points[(i + 1) % points.length]) <= r) return id;
    }
    return null;
  }
  /** Filled footprint, not just its outline. Reverse containment matters when a
   * wet district surrounds a whole geological island without touching its shore. */
  function polygonBlocked(outline: readonly CoastPoint[], radius: number): string | null {
    if (!validatePolygon(outline)) throw Error('invalid swept polygon');
    for (let i = 0; i < outline.length; i++) {
      const hit = sweep(outline[i], outline[(i + 1) % outline.length], radius);
      if (hit) return hit;
    }
    // Any enclosed solid vertex proves overlap. Boundary intersections and the
    // opposite containment direction were covered by the full swept edges above.
    for (const solid of solids) if (solid.points.some((p) => inside(p, outline))) return solid.id;
    return null;
  }
  return { sweep, polygonBlocked, sectorCount: grid.size, polygonCount: solids.length };
}

/** Geological shoreline only; excludes artificial map clipping edges, docks and planned pier solids.
 * Outside the authored finite domain is unknown, not clamped sea or a synthetic coast.
 */
export function createShoreDistance(layout: GeometryLayout) {
  const { minX, maxX, minZ, maxZ } = layout.bounds;
  const geology = layout.terrain.filter((s) => s.kind !== 'dock').map(prepare);
  const clipped = (a: CoastPoint, b: CoastPoint) =>
    (a[0] === b[0] && (a[0] === minX || a[0] === maxX)) ||
    (a[1] === b[1] && (a[1] === minZ || a[1] === maxZ));
  return (p: CoastPoint): number | null => {
    if (!isPoint(p)) throw Error('invalid shore point');
    if (p[0] < minX || p[0] > maxX || p[1] < minZ || p[1] > maxZ) return null;
    let signed = Infinity;
    for (const shape of geology) {
      let min = Infinity,
        land = inside(p, shape.points);
      for (let i = 0; i < shape.points.length; i++) {
        const a = shape.points[i],
          b = shape.points[(i + 1) % shape.points.length],
          d = pointEdge(p, a, b);
        if (d <= EPSILON) land = true;
        if (!clipped(a, b)) min = Math.min(min, d);
      }
      // Exterior distance is exact for this authored union. Interior min-SDF
      // sign is conservative; it is not exact distance to a union's hidden internal edges.
      signed = Math.min(signed, land ? -min : min);
    }
    return Number.isFinite(signed) ? (signed === 0 ? 0 : signed) : null;
  };
}
