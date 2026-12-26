import { type BoatState, createBoatState, type JoystickInput, stepBoat } from './stage/engine/boatController';
import { KitCollision } from './stage/engine/collision';
import { DEFAULT_WORLD_TUNING } from './stage/engine/worldConfig';
import { BROKEN_COAST_SCALE, getTestSailMarker } from './testSail';

type Point = { x: number; z: number };
type MapPoint = readonly [number, number];
const origin = getTestSailMarker('wheelhouse');
export const fromMap = ([x, y]: MapPoint): Point => ({
  x: (x - 48) * BROKEN_COAST_SCALE + origin.x,
  z: (y - 56) * BROKEN_COAST_SCALE + origin.z,
});
export const toMap = (p: Point): MapPoint => [p.x / BROKEN_COAST_SCALE + 48, p.z / BROKEN_COAST_SCALE + 56];
// Waterfront berth instead of the Wheelhouse island centre. Other marker
// positions from testSail are exact S9/S10 coordinates.
export const HOME = fromMap([48, 60.5]);
export const MILL = getTestSailMarker('millhaven');
export const MARSH = getTestSailMarker('bell-marsh');
export const HEADLAND = fromMap([43, 87]);
export const TURN = fromMap([44, 100]);
export const ROUTE: readonly Point[] = [HOME, MILL, HEADLAND, TURN, MARSH];
export const DISCOVERY = fromMap([26, 108]);
export const ARRIVAL_RADIUS = 3.2;
export const FIELD_DT = 1 / 60;

// Sample the accepted cartographic coastline's cubic curves at 16 points each.
// Render and collision use the exact same sampled polygon; no claim this is
// the final authored 3D shoreline. Source: docs/design/notes-menus/data.js.
const coastCurve: readonly (readonly [MapPoint, MapPoint, MapPoint])[] = [
  [
    [40, 8],
    [34, 7],
    [28, 12],
  ],
  [
    [22, 17],
    [14, 20],
    [15, 28],
  ],
  [
    [16, 35],
    [12, 39],
    [16, 46],
  ],
  [
    [20, 51],
    [34, 49],
    [33, 55],
  ],
  [
    [32, 61],
    [16, 58],
    [12, 66],
  ],
  [
    [9, 75],
    [14, 80],
    [24, 84],
  ],
  [
    [34, 88],
    [40, 86],
    [38, 93],
  ],
  [
    [36, 98],
    [22, 96],
    [14, 102],
  ],
  [
    [6, 108],
    [8, 114],
    [18, 117],
  ],
  [
    [28, 120],
    [40, 122],
    [44, 130],
  ],
];
function sampleCoast(): MapPoint[] {
  const points: MapPoint[] = [
    [0, 0],
    [44, 0],
  ];
  let start: MapPoint = [44, 0];
  for (const [a, b, c] of coastCurve) {
    for (let i = 1; i <= 16; i++) {
      const t = i / 16,
        u = 1 - t;
      points.push([
        u * u * u * start[0] + 3 * u * u * t * a[0] + 3 * u * t * t * b[0] + t * t * t * c[0],
        u * u * u * start[1] + 3 * u * u * t * a[1] + 3 * u * t * t * b[1] + t * t * t * c[1],
      ]);
    }
    start = c;
  }
  points.push([0, 130]);
  return points;
}
const island = (cx: number, cy: number, rx: number, ry: number): MapPoint[] =>
  Array.from({ length: 48 }, (_, i) => [
    cx + rx * Math.cos((i * Math.PI) / 24),
    cy + ry * Math.sin((i * Math.PI) / 24),
  ]);
export const LAND = [
  sampleCoast(),
  island(48.5, 36, 5.2, 14),
  island(56, 88, 6, 12),
  island(70, 12, 7, 7),
  island(77, 77, 7, 7),
  island(48, 56, 3.6, 3.6),
  island(66, 115, 5, 5),
  island(86, 42, 2.6, 2.6),
  island(75, 98, 2, 2),
];
export const BOUNDS: readonly MapPoint[] = [
  [0, 0],
  [100, 0],
  [100, 130],
  [0, 130],
];
export function makeCollision() {
  const field = new KitCollision();
  for (const shape of [...LAND, BOUNDS]) {
    for (let i = 0; i < shape.length; i++)
      field.addEdge(fromMap(shape[i]), fromMap(shape[(i + 1) % shape.length]));
  }
  return field;
}
export function insideLand(p: Point) {
  const [x, y] = toMap(p);
  return LAND.some((poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i],
        [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}
export type Knowledge = { observed: boolean; charted: boolean };
export const initialKnowledge = (): Knowledge => ({ observed: false, charted: false });
export const near = (a: Point, b: Point, r = ARRIVAL_RADIUS) => Math.hypot(a.x - b.x, a.z - b.z) <= r;
export const canObserve = (boat: BoatState, knowledge: Knowledge) =>
  !knowledge.observed && near(boat, DISCOVERY) && boat.speed < 0.3;
export const canChart = (boat: BoatState, knowledge: Knowledge) =>
  knowledge.observed && !knowledge.charted && near(boat, HOME) && boat.speed < 0.3;
export function observe(boat: BoatState, k: Knowledge): Knowledge {
  return canObserve(boat, k) ? { ...k, observed: true } : k;
}
export function chart(boat: BoatState, k: Knowledge): Knowledge {
  return canChart(boat, k) ? { ...k, charted: true } : k;
}
export const startBoat = (): BoatState => ({ ...createBoatState(), ...HOME, yaw: Math.PI });
export const fogAt = (boat: Point) => Math.max(0, Math.min(0.83, (toMap(boat)[1] - 83) / 26));
export function advance(
  boat: BoatState,
  joy: JoystickInput,
  target: Point | null,
  time: number,
  field: KitCollision,
) {
  return stepBoat(
    boat,
    joy,
    target,
    0,
    FIELD_DT,
    time,
    fogAt(boat) * 0.45,
    DEFAULT_WORLD_TUNING.boat,
    [field],
    true,
  );
}
