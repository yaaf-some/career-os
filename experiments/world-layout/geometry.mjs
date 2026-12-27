// Neutral filled planar geometry. Static mesh surfaces are a separate, required preflight.
const EPSILON = 1e-9;
export const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
export const point = (p) => [p.x, p.z];
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function pointEdge(p, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return distance(p, [a[0] + dx * t, a[1] + dz * t]);
}

export function segmentDistance(a, b, c, d) {
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(pointEdge(a, c, d), pointEdge(b, c, d), pointEdge(c, a, b), pointEdge(d, a, b));
}

function inside(p, points) {
  let hit = false;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0])
      hit = !hit;
  }
  return hit;
}

export function validatePolygon(points) {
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

export function createClearance(layout, { terrainOnly = false } = {}) {
  const rows = terrainOnly
    ? layout.terrain
    : [...layout.terrain, ...layout.plannedHarborPieces.filter((p) => p.role !== 'dry')];
  const solids = rows.map((r) => {
    const points = r.outline.map(point);
    return {
      id: r.id,
      points,
      bbox: [
        Math.min(...points.map((p) => p[0])),
        Math.min(...points.map((p) => p[1])),
        Math.max(...points.map((p) => p[0])),
        Math.max(...points.map((p) => p[1])),
      ],
    };
  });
  const { minX, maxX, minZ, maxZ } = layout.bounds;
  // Tangency is blocked everywhere, including the finite map boundary, with a conservative tolerance.
  function sweep(a, b, radius) {
    if (!isPoint(a) || !isPoint(b) || !Number.isFinite(radius) || radius < 0) throw Error('invalid sweep');
    const r = radius + EPSILON;
    if ([a, b].some(([x, z]) => Math.min(x - minX, maxX - x, z - minZ, maxZ - z) <= r)) return 'boundary';
    for (const {
      id,
      points,
      bbox: [l, t, rr, bb],
    } of solids) {
      if (
        Math.max(a[0], b[0]) + r < l ||
        Math.min(a[0], b[0]) - r > rr ||
        Math.max(a[1], b[1]) + r < t ||
        Math.min(a[1], b[1]) - r > bb
      )
        continue;
      if (inside(a, points) || inside(b, points)) return id;
      for (let i = 0; i < points.length; i++) {
        if (segmentDistance(a, b, points[i], points[(i + 1) % points.length]) <= r) return id;
      }
    }
    return null;
  }
  return { sweep };
}
