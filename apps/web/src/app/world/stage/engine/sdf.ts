/**
 * Analytical 2D Open Bay Signed Distance Field (`ADR-049`, `ADR-050`), shared 1:1
 * between CPU boat sliding collision, wave sheltering, bathymetry, and TSL ocean shaders.
 *
 * Pure TypeScript — zero `three` imports.
 */

export const COVE_WALL_RADIUS = 52;

// The southern gap spans 48 degrees. The same headland tips bound the
// sailing corridor and the last two visible sectors of the cliff mesh.
export const MOUTH_HALF_ANGLE = (24 * Math.PI) / 180;
export const MOUTH_WIDTH = COVE_WALL_RADIUS * Math.sin(MOUTH_HALF_ANGLE);
export const BREAKER_Z = 55;

export const SETTINGS_TOWN = {
  x: -9,
  z: -27,
  dockX: -5.3,
  dockZ: -23.9,
  radius: 3.6,
} as const;

export const CONTENT_TOWN = {
  x: 9,
  z: -27,
  dockX: 5.3,
  dockZ: -23.9,
  radius: 3.6,
} as const;

/** @deprecated Alias kept for transitional compatibility; points to Bellwatch headland. */
export const HARBOUR = SETTINGS_TOWN;

// Sailing range controls the colour bands. The independent shore SDF still
// shelters waves and supplies contact foam, even against the far abyss wall.
export const WATER_BANDS = { shelf: 6, deep: 24, drop: 32, abyss: 46 } as const;

export function waterDepth(x: number, z: number) {
  const range = Math.min(
    Math.hypot(x - SETTINGS_TOWN.dockX, z - SETTINGS_TOWN.dockZ),
    Math.hypot(x - CONTENT_TOWN.dockX, z - CONTENT_TOWN.dockZ),
  );
  return {
    deep: smoothstep(WATER_BANDS.shelf, WATER_BANDS.deep, range),
    abyss: smoothstep(WATER_BANDS.drop, WATER_BANDS.abyss, range),
  };
}

export const SDF_SMOOTH_K = 0.85;

export type IslandDisk = {
  id: string;
  kind: 'settings' | 'content' | 'stack';
  x: number;
  z: number;
  radius: number;
  height: number;
};

/**
 * Two distinct cove towns (Bellwatch & Millhaven) plus dramatic basalt sea stacks inside
 * the 52-unit bay while keeping mid-bay fishing grounds and deep open water clear.
 */
export const BAY_ISLANDS: readonly IslandDisk[] = [
  { id: 'settings-main', kind: 'settings', x: SETTINGS_TOWN.x, z: SETTINGS_TOWN.z, radius: 3.1, height: 2.2 },
  {
    id: 'settings-spur',
    kind: 'settings',
    x: SETTINGS_TOWN.x - 1.9,
    z: SETTINGS_TOWN.z + 1.5,
    radius: 2.1,
    height: 1.5,
  },
  { id: 'content-main', kind: 'content', x: CONTENT_TOWN.x, z: CONTENT_TOWN.z, radius: 3.1, height: 1.1 },
  {
    id: 'content-spur',
    kind: 'content',
    x: CONTENT_TOWN.x + 1.9,
    z: CONTENT_TOWN.z + 1.5,
    radius: 2.1,
    height: 1.1,
  },
  { id: 'stack-nw', kind: 'stack', x: -26.0, z: 6.0, radius: 2.8, height: 3.8 },
  { id: 'stack-sw', kind: 'stack', x: -18.0, z: 26.0, radius: 2.6, height: 3.2 },
  { id: 'bell-rise', kind: 'settings', x: -12.8, z: -29, radius: 3.6, height: 3.2 },
  { id: 'stack-n', kind: 'stack', x: -17, z: -32, radius: 5, height: 6.5 },
  { id: 'west-ridge', kind: 'stack', x: -24, z: -35, radius: 6.8, height: 9 },
  { id: 'west-bluff', kind: 'stack', x: -32, z: -38, radius: 7, height: 12 },
  { id: 'mill-grove', kind: 'stack', x: 11.7, z: -29.2, radius: 3.8, height: 0.25 },
  { id: 'mill-point', kind: 'stack', x: 14.7, z: -28, radius: 2, height: 0.2 },
  { id: 'stack-e', kind: 'stack', x: 28.0, z: 8.0, radius: 2.9, height: 3.6 },
  { id: 'stack-se', kind: 'stack', x: 19.0, z: 25.0, radius: 2.5, height: 3.0 },
] as const;

/** Polynomial smooth minimum (`k > 0`) for organic cove fillets between landmasses & cliff walls. */
export function smin(a: number, b: number, k = SDF_SMOOTH_K): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Placeholder town islands hidden once the painted stilt/pier towns load (`archipelago.ts`). */
const HIDDEN_TOWN_ISLAND_IDS = new Set(['settings-main', 'settings-spur', 'content-main', 'content-spur']);

/**
 * Signed distance in world units to the nearest landmass or headland
 * (`< 0` inside rock/cliff, `0` shoreline, `> 0` navigable water).
 */
export function islandSdf(x: number, z: number): number {
  let d = COVE_WALL_RADIUS - Math.hypot(x, z);
  if (z > 0) d = Math.max(d, MOUTH_WIDTH - Math.abs(x));
  for (const isl of BAY_ISLANDS) {
    const dist = Math.hypot(x - isl.x, z - isl.z) - isl.radius;
    d = smin(d, dist, SDF_SMOOTH_K);
  }
  return d;
}

/**
 * Visible-shoreline SDF used for contact foam: excludes the hidden placeholder disks under
 * Bellwatch's stilts and Millhaven's piers so foam never cuts across open water between pilings.
 */
export function shoreSdf(x: number, z: number): number {
  let d = COVE_WALL_RADIUS - Math.hypot(x, z);
  if (z > 0) d = Math.max(d, MOUTH_WIDTH - Math.abs(x));
  for (const isl of BAY_ISLANDS) {
    if (HIDDEN_TOWN_ISLAND_IDS.has(isl.id)) continue;
    const dist = Math.hypot(x - isl.x, z - isl.z) - isl.radius;
    d = smin(d, dist, SDF_SMOOTH_K);
  }
  return d;
}

/** Unit outward normal `(nx, nz)` pointing from land/cliff into open water. */
export function islandGradient(x: number, z: number): { nx: number; nz: number } {
  const eps = 0.02;
  const dx = islandSdf(x + eps, z) - islandSdf(x - eps, z);
  const dz = islandSdf(x, z + eps) - islandSdf(x, z - eps);
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) {
    const lenOrigin = Math.hypot(x, z) || 1;
    return { nx: -x / lenOrigin, nz: -z / lenOrigin };
  }
  return { nx: dx / len, nz: dz / len };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Wave amplitude sheltering factor (`0.12` calm inside protected town coves/cliff margins -> `1.0` in deep cove).
 */
export function coveShelter(x: number, z: number): number {
  const d = islandSdf(x, z);
  return 0.12 + 0.88 * smoothstep(0, 8.5, d);
}
