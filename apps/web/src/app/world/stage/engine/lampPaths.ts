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
  /** How strongly its lamps show on the water. */
  gain?: number;
  /** The most of the night its lamps ever take: dark water and fog can make full night glare. */
  ceiling?: number;
  /** Lit openings that are no window: they throw a column too, once the place has lamps in it. */
  openings?: readonly LampEmitter[];
};

const island = (id: string) => {
  const found = BAY_ISLANDS.find((i) => i.id === id);
  return { x: found?.x ?? 0, z: found?.z ?? 0 };
};

/** The five places of the Field Notes, and how far out their lit windows stand. */
export const LAMP_PLACES: readonly LampPlace[] = [
  { id: 'last-watch', ...island('bell-rise'), radius: 7 },
  { id: 'sunken-sun', ...island('stack-e'), radius: 7, gain: 0.85 },
  // The Netters' Camp on its stilts (models/outposts-layout.json).
  { id: 'bell-marsh', x: -21, z: 5.2, radius: 4, apron: 4, gain: 1.15, ceiling: 0.3 },
  { id: 'bellwatch', x: SETTINGS_TOWN.x, z: SETTINGS_TOWN.z, radius: 6, apron: 4.5, gain: 0.6 },
  {
    id: 'millhaven',
    x: CONTENT_TOWN.x,
    z: CONTENT_TOWN.z,
    radius: 7.5,
    apron: 5.5,
    gain: 0.6,
    // the lamp-lit wall of the boatyard shed, either side of the hull
    openings: [
      { x: CONTENT_TOWN.x + 1.05, y: 1, z: CONTENT_TOWN.z + 2.9, area: 0.2 },
      { x: CONTENT_TOWN.x + 2.15, y: 0.9, z: CONTENT_TOWN.z + 2.9, area: 0.12 },
    ],
  },
];

/** Columns drawn at once per place: each costs every water pixel near it a little. */
export const LAMPS_PER_PLACE = 5;
const COLUMNS_KEPT = 8;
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

/** The emitters, plus the lit openings of every place that has a lamp among them. */
export function withOpenings(emitters: readonly LampEmitter[]): LampEmitter[] {
  const open = LAMP_PLACES.filter((p) =>
    emitters.some((e) => Math.hypot(e.x - p.x, e.z - p.z) <= p.radius),
  ).flatMap((p) => p.openings ?? []);
  return [...emitters, ...open];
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
    return clusters.slice(0, COLUMNS_KEPT).map((c) => {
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
        gain: (0.45 + 0.55 * Math.sqrt(c.area / brightest)) * (place.gain ?? 1),
        outX,
        outZ,
      };
    });
  });
}

/** A repeatable number in 0..1 for a lamp, so no two columns share a shape. */
export function lampSeed(x: number, z: number, salt: number): number {
  const v = Math.sin(x * 127.1 + z * 311.7 + salt * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

export type LitColumns = {
  columns: LampColumn[];
  /** A disc on the map outside which none of them shows. */
  x: number;
  z: number;
  radius: number;
};

/** The columns a camera at (x, z) can see: brightest first, lamps facing away left out. */
export function litColumns(columns: readonly LampColumn[], camX: number, camZ: number): LitColumns {
  const lit = columns
    .map((c) => {
      const d = Math.hypot(camX - c.x, camZ - c.z) || 1;
      const facing = (c.outX * (camX - c.x) + c.outZ * (camZ - c.z)) / d;
      const t = Math.max(0, Math.min(1, (facing + 0.35) / 0.95));
      return { ...c, gain: c.gain * t * t * (3 - 2 * t) };
    })
    .filter((c) => c.gain > 0.04)
    .sort((a, b) => b.gain - a.gain)
    .slice(0, LAMPS_PER_PLACE);
  const x = lit.reduce((sum, c) => sum + c.x, 0) / (lit.length || 1);
  const z = lit.reduce((sum, c) => sum + c.z, 0) / (lit.length || 1);
  const radius = Math.max(0, ...lit.map((c) => Math.hypot(c.x - x, c.z - z) + c.length + 0.3));
  return { columns: lit, x, z, radius };
}
