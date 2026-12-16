/**
 * Analytical 2D Island Signed Distance Field (`ADR-049`), shared 1:1 between CPU boat sliding
 * collision, wave sheltering, and the TSL ocean vertex/fragment shaders.
 *
 * Pure TypeScript — zero `three` imports.
 */

export const HARBOUR = {
  x: -6.8,
  z: -5.2,
  dockX: -4.2,
  dockZ: -3.2,
  radius: 3.1,
} as const;

export const SDF_SMOOTH_K = 0.85;

export type IslandDisk = {
  id: string;
  kind: 'harbour' | 'stack';
  x: number;
  z: number;
  radius: number;
  height: number;
};

/**
 * Harbour headland + 4 peripheral basalt sea stacks framing the bay cove while keeping
 * fishing grounds, dock approach, and seaward Open water unobstructed.
 */
export const BAY_ISLANDS: readonly IslandDisk[] = [
  { id: 'harbour-main', kind: 'harbour', x: HARBOUR.x, z: HARBOUR.z, radius: 2.75, height: 1.65 },
  { id: 'harbour-spur', kind: 'harbour', x: -7.9, z: -4.5, radius: 1.75, height: 1.25 },
  { id: 'stack-nw', kind: 'stack', x: -11.2, z: 3.2, radius: 1.85, height: 2.3 },
  { id: 'stack-sw', kind: 'stack', x: -7.6, z: 9.8, radius: 1.65, height: 1.8 },
  { id: 'stack-ne', kind: 'stack', x: 1.8, z: -10.4, radius: 2.0, height: 2.6 },
  { id: 'stack-se', kind: 'stack', x: 9.6, z: 7.8, radius: 1.75, height: 2.1 },
] as const;

/** Polynomial smooth minimum (`k > 0`) for organic cove fillets between island discs. */
export function smin(a: number, b: number, k = SDF_SMOOTH_K): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * Signed distance in world units to the nearest landmass (`< 0` inside rock, `0` shoreline,
 * `> 0` open water).
 */
export function islandSdf(x: number, z: number): number {
  let d = Number.POSITIVE_INFINITY;
  for (const isl of BAY_ISLANDS) {
    const dist = Math.hypot(x - isl.x, z - isl.z) - isl.radius;
    d = d === Number.POSITIVE_INFINITY ? dist : smin(d, dist, SDF_SMOOTH_K);
  }
  return d;
}

/** Unit outward normal `(nx, nz)` pointing from land into open water. */
export function islandGradient(x: number, z: number): { nx: number; nz: number } {
  const eps = 0.02;
  const dx = islandSdf(x + eps, z) - islandSdf(x - eps, z);
  const dz = islandSdf(x, z + eps) - islandSdf(x, z - eps);
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) {
    const hx = x - HARBOUR.x;
    const hz = z - HARBOUR.z;
    const hl = Math.hypot(hx, hz) || 1;
    return { nx: hx / hl, nz: hz / hl };
  }
  return { nx: dx / len, nz: dz / len };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Wave amplitude sheltering factor (`0.12` calm inside protected shoreline coves -> `1.0` in open bay).
 */
export function coveShelter(x: number, z: number): number {
  const d = islandSdf(x, z);
  return 0.12 + 0.88 * smoothstep(0, 5.5, d);
}
