// Lamp light on the water (S8-04). Lit windows and lanterns are grouped into a few light columns per
// place; the ocean shader draws each column's broken reflection toward the camera. Pure TypeScript.

import { BAY_ISLANDS, CONTENT_TOWN, islandSdf, SETTINGS_TOWN } from './sdf';

/** A lit triangle of a window or lantern, in world space. */
export type LampEmitter = { x: number; y: number; z: number; area: number };

export type LampColumn = {
  x: number;
  z: number;
  /** How far from the lamp the reflection dies out. */
  length: number;
  gain: number;
  /** Flat unit direction out of the place: the lamp shows to viewers on that side. */
  outX: number;
  outZ: number;
};

export type LampPlace = {
  id: string;
  x: number;
  z: number;
  radius: number;
  /** How far out its decks and piers cover the water; a column must reach past them to be seen. */
  apron?: number;
};

const island = (id: string) => {
  const found = BAY_ISLANDS.find((i) => i.id === id);
  return { x: found?.x ?? 0, z: found?.z ?? 0 };
};

/** The five places of the Field Notes, and how far out their lit windows stand. */
export const LAMP_PLACES: readonly LampPlace[] = [
  { id: 'last-watch', ...island('bell-rise'), radius: 7 },
  { id: 'sunken-sun', ...island('stack-e'), radius: 7 },
  // The Netters' Camp on its stilts (models/outposts-layout.json).
  { id: 'bell-marsh', x: -21, z: 5.2, radius: 4 },
  { id: 'bellwatch', x: SETTINGS_TOWN.x, z: SETTINGS_TOWN.z, radius: 6, apron: 4.5 },
  { id: 'millhaven', x: CONTENT_TOWN.x, z: CONTENT_TOWN.z, radius: 7.5, apron: 5.5 },
];

export const LAMPS_PER_PLACE = 8;
/** Windows closer together than this, seen from above, throw one column. */
const MERGE = 0.75;
const TAIL = 2.2;
const MAX_LENGTH = 9;

/** 1 from dusk to dawn, 0 by day, in step with the windows themselves. */
export function lampNight(day: number): number {
  const t = Math.max(0, Math.min(1, (day - 0.4) / 0.35));
  return 1 - t * t * (3 - 2 * t);
}

/** How far a ray from (x, z) runs over rock before it reaches open water. */
function toShore(x: number, z: number, outX: number, outZ: number): number {
  let d = 0;
  while (d < 5 && islandSdf(x + outX * d, z + outZ * d) < 0) d += 0.25;
  return d;
}

type Cluster = { x: number; y: number; z: number; area: number };

/** The brightest columns of each place, in the order of `LAMP_PLACES`. */
export function buildLampColumns(emitters: readonly LampEmitter[]): LampColumn[][] {
  // Places stand close (Last Watch looks down on Bellwatch), so each window goes to one only: the
  // place it sits deepest inside.
  const homes = emitters.map((e) => {
    let best: LampPlace | null = null;
    let depth = 1;
    for (const p of LAMP_PLACES) {
      const d = Math.hypot(e.x - p.x, e.z - p.z) / p.radius;
      if (d <= depth) {
        best = p;
        depth = d;
      }
    }
    return best;
  });
  return LAMP_PLACES.map((place) => {
    const near = emitters.filter((_, i) => homes[i] === place).sort((a, b) => b.area - a.area);
    const clusters: Cluster[] = [];
    for (const e of near) {
      const home = clusters.find((c) => Math.hypot(c.x - e.x, c.z - e.z) < MERGE);
      if (!home) {
        clusters.push({ ...e });
        continue;
      }
      const area = home.area + e.area;
      home.y = (home.y * home.area + e.y * e.area) / area;
      home.area = area;
    }
    clusters.sort((a, b) => b.area - a.area);
    const brightest = clusters[0]?.area ?? 1;
    return clusters.slice(0, LAMPS_PER_PLACE).map((c) => {
      const dx = c.x - place.x;
      const dz = c.z - place.z;
      const d = Math.hypot(dx, dz);
      const outX = d > 0.01 ? dx / d : 0;
      const outZ = d > 0.01 ? dz / d : 1;
      return {
        x: c.x,
        z: c.z,
        // A higher window reaches further across the water.
        length: Math.min(
          MAX_LENGTH,
          Math.max(toShore(c.x, c.z, outX, outZ), (place.apron ?? 0) - d) + TAIL + Math.max(0, c.y) * 0.9,
        ),
        gain: 0.45 + 0.55 * Math.sqrt(c.area / brightest),
        outX,
        outZ,
      };
    });
  });
}
