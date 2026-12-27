import mapData from './broken-coast-v1.json' with { type: 'json' };
import { type CoastPoint, createClearance, createShoreDistance } from './coastGeometry.ts';
import {
  berthPath,
  type CoastLayout,
  type DeepReadonly,
  directedPath,
  validateLayout,
} from './coastLayout.ts';

export type PlanarMotion = { x: number; z: number; vx: number; vz: number };
export type CoastMotionResolver = (
  previous: Readonly<PlanarMotion>,
  proposed: Readonly<PlanarMotion>,
) => PlanarMotion;

function freeze<T>(value: T, seen = new Set<object>()): DeepReadonly<T> {
  if (value && typeof value === 'object') {
    if (seen.has(value)) throw Error('cyclic coast definition');
    seen.add(value);
    for (const child of Object.values(value)) freeze(child, seen);
    seen.delete(value);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}
const center = (p: Readonly<PlanarMotion>): CoastPoint => [p.x, p.z];
const finite = (p: Readonly<PlanarMotion>) => [p.x, p.z, p.vx, p.vz].every(Number.isFinite);

/** Internal expanded-world domain. No current game code selects this content yet. */
export function createExpandedCoast(layout: CoastLayout = mapData) {
  const definition = freeze(validateLayout(structuredClone(layout)));
  const clearance = createClearance(definition);
  const shoreDistance = createShoreDistance(definition);
  const radius = definition.hullRadius;
  const sweep = (a: CoastPoint, b: CoastPoint, r = radius) => clearance.sweep(a, b, r);

  // Swept full planar hull guard. Reject invalid/embedded start instead of teleporting.
  // Deterministic axis slide preserves an unobstructed component; otherwise stop.
  // The bounded map is an explicit collision policy, not an ocean shoreline.
  const resolveMotion: CoastMotionResolver = (previous, proposed) => {
    if (!finite(previous) || !finite(proposed)) throw Error('invalid coast motion');
    const a = center(previous),
      b = center(proposed);
    if (sweep(a, a)) throw Error('boat starts outside navigable coast');
    if (!sweep(a, b)) return { ...proposed };
    const dx = b[0] - a[0],
      dz = b[1] - a[1];
    const xOnly: CoastPoint = [b[0], a[1]],
      zOnly: CoastPoint = [a[0], b[1]];
    const xClear = dx !== 0 && !sweep(a, xOnly),
      zClear = dz !== 0 && !sweep(a, zOnly);
    if (xClear && (!zClear || Math.abs(dx) >= Math.abs(dz)))
      return { x: b[0], z: a[1], vx: proposed.vx, vz: 0 };
    if (zClear) return { x: a[0], z: b[1], vx: 0, vz: proposed.vz };
    return { x: a[0], z: a[1], vx: 0, vz: 0 };
  };
  return {
    definition,
    bounds: definition.bounds,
    hullRadius: radius,
    sweep,
    shoreDistance,
    resolveMotion,
    route: (from: string, to: string) => directedPath(definition, from, to),
    berthRoute: (from: string, to: string) => berthPath(definition, from, to),
    diagnostics: { sectors: clearance.sectorCount, polygons: clearance.polygonCount },
  };
}
