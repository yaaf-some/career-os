/**
 * The wall behind Bell Marsh and its falls (concept board C): a few broad basalt faces stepped at
 * different depths, two overhangs, a broken skyline and a clean recess for each fall. It replaces
 * that stretch of the cove ring, so there is no hidden rock behind it. The boat meets the same
 * sailing limit as everywhere else.
 */
import { COVE_WALL_RADIUS } from '../engine/sdf';

/** `pale` marks the rebuilt stretch, which the cliff shader paints as paler stone. */
export type WallVert = { x: number; y: number; z: number; ao: number; moss?: number; pale?: number };
export type WallTri = [WallVert, WallVert, WallVert];

type Kind = 'tower' | 'step' | 'over' | 'fall';

/** The stretch starts and ends exactly on columns of the ring (240 round the bay), so the joins close. */
const bearingOf = (column: number) => (column / 240) * Math.PI * 2;

/** [bearing it runs to, shape, how far back its foot stands, height, how much higher its left end is] */
export const MARSH_SLABS: readonly (readonly [number, Kind, number, number, number])[] = [
  [2.58, 'step', 3, 13, -2],
  [2.73, 'tower', 0.8, 23, 3],
  [2.86, 'step', 6, 13, -1],
  [3.075, 'over', 2.5, 21, 1.5],
  [3.165, 'fall', 7, 15.5, 0],
  [3.358, 'tower', 0.6, 23, -4],
  [3.482, 'fall', 8, 21.5, 0],
  [3.62, 'over', 1.2, 17, 2],
  [3.765, 'step', 4, 26, -3],
  [3.875, 'fall', 7, 19.5, 0],
  [4.04, 'tower', 0.8, 29, 4],
  [bearingOf(160), 'step', 3.5, 15, -1.5],
];
export const MARSH_WALL_FROM = bearingOf(94);

/** Ten [setback, height, occlusion, moss] points from under the water to behind the crown. */
type Profile = readonly (readonly [number, number, number, number])[];

function profile(kind: Kind, s: number, h: number, tone: number): Profile {
  const face = 0.8 * tone;
  const shelf = Math.min(1, 0.95 * tone);
  // The first two points are the ring's own: the wall meets the water on the sailing limit, and a
  // low rock shelf, the same on every face, runs back from there to the foot of the face.
  const foot = [
    [0, -2.6, 0.45, 0],
    [0, 0, 0.62, 0],
  ] as const;
  if (kind === 'over') {
    const y = h * 0.46;
    return [
      ...foot,
      [1, 0.9, face * 0.7, 0.3],
      [s + 4, h * 0.2, face * 0.8, 0],
      [s + 6, y, 0.24, 0],
      [s - 1.6, y + 0.7, 0.3, 0],
      [s - 1.2, y + 3.4, shelf, 0],
      [s + 1.3, y + 3.7, shelf, 0.8],
      [s + 2.4, h, face, 0.7],
      [s + 12, h - 3.5, 0.7, 0.5],
    ];
  }
  if (kind === 'fall') {
    return [
      ...foot,
      [1, 0.9, face * 0.7, 0],
      [s + 0.4, h * 0.33, face * 0.7, 0],
      [s + 1.5, h * 0.33 + 0.2, face * 0.75, 0],
      [s + 1.9, h * 0.66, face * 0.7, 0],
      [s + 3, h * 0.66 + 0.2, face * 0.75, 0],
      [s + 3.6, h - 1, face * 0.75, 0],
      [s + 3.9, h, face, 0.2],
      [s + 10, h - 2, 0.6, 0.2],
    ];
  }
  if (kind === 'step') {
    return [
      ...foot,
      [1, 0.9, shelf, 0.4],
      [s + 0.3, h * 0.3, face, 0],
      [s + 2.8, h * 0.3 + 0.3, shelf, 0.8],
      [s + 3.1, h * 0.58, face * 0.92, 0],
      [s + 5.4, h * 0.58 + 0.3, shelf, 0.8],
      [s + 5.8, h * 0.82, face, 0],
      [s + 7.6, h, face, 0.8],
      [s + 15, h - 4, 0.7, 0.5],
    ];
  }
  return [
    ...foot,
    [1, 0.9, face * 0.8, 0.3],
    [s + 0.2, h * 0.34, face * 0.85, 0],
    [s + 0.9, h * 0.34 + 0.2, face, 0.3],
    [s + 1.2, h * 0.66, face, 0],
    [s + 1.8, h * 0.66 + 0.2, shelf, 0.5],
    [s + 2.4, h * 0.92, face * 0.95, 0],
    [s + 3, h, shelf, 0.9],
    [s + 12, h - 4, 0.7, 0.5],
  ];
}

const at = (bearing: number, [setback, y, ao, moss]: Profile[number]): WallVert => {
  const r = COVE_WALL_RADIUS + setback;
  return { x: Math.cos(bearing) * r, y, z: Math.sin(bearing) * r, ao, moss, pale: 1 };
};

export type MarshWallDressing = {
  /** A ledge front from `a` to `b`, with the points below it, for moss to hang from. */
  lip: (a: WallVert, b: WallVert, footA: WallVert, footB: WallVert) => void;
  pine: (spot: WallVert, seed: number) => void;
};

const same = (a: WallVert, b: WallVert) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-3;

/**
 * Adds the stretch to `tris`, joined to the ring's own columns at both ends (`left` and `right`, ten
 * points each, from the foot to behind the crown).
 */
export function addMarshWall(
  tris: WallTri[],
  left: readonly WallVert[],
  right: readonly WallVert[],
  dress?: MarshWallDressing,
): void {
  const join = (a: readonly WallVert[], b: readonly WallVert[]) => {
    for (let k = 0; k < a.length - 1; k++) {
      // where two columns meet at a point, the sliver has no face: leave it out
      if (!same(a[k], b[k])) tris.push([a[k], b[k], b[k + 1]]);
      if (!same(b[k + 1], a[k + 1])) tris.push([a[k], b[k + 1], a[k + 1]]);
    }
  };
  let from = MARSH_WALL_FROM;
  let before: readonly WallVert[] = left;
  MARSH_SLABS.forEach(([to, kind, setback, height, tilt], i) => {
    // Neighbours take tones well apart, so each face reads on its own from across the water.
    const tone = kind === 'fall' ? 0.55 : [1.2, 0.72, 1.05, 0.82][i % 4];
    const width = (to - from) * COVE_WALL_RADIUS;
    // Each face is two planes meeting at a prow, so one side of it catches the light.
    const prow = kind === 'fall' ? -0.6 : Math.min(1.6, width * 0.2) * (i % 2 ? 1 : 0.7);
    const split = from + (to - from) * (i % 2 ? 0.62 : 0.38);
    const cuts = [
      [from, 0, tilt],
      [split, prow, tilt * 0.2 + (kind === 'fall' ? -0.8 : 1)],
      [to, 0, -tilt],
    ] as const;
    const columns = cuts.map(([bearing, out, rise], c) => {
      // Shelves stay level; only the crown slants, so the skyline breaks without striping the faces.
      const shape = profile(kind, setback, height, tone * [1.1, 1, 0.66][c]);
      return shape.map(([s, y, ao, moss], row) =>
        // nothing above the water reaches forward of the sailing limit, prows and overhangs included
        at(bearing, [row > 2 && row < 9 ? Math.max(0.3, s - out) : s, row < 8 ? y : y + rise, ao, moss]),
      );
    });
    // At both ends the face runs straight into the ring's own column, with no side wall.
    const first = i === 0;
    const last = i === MARSH_SLABS.length - 1;
    if (!first) join(before, columns[0]);
    join(first ? left : columns[0], columns[1]);
    join(columns[1], last ? right : columns[2]);
    if (dress && kind !== 'fall') {
      const rows = kind === 'over' ? [6, 8] : kind === 'step' ? [4, 6, 8] : [8];
      for (const row of rows) {
        for (const c of [0, 1]) {
          dress.lip(columns[c][row], columns[c + 1][row], columns[c][row - 1], columns[c + 1][row - 1]);
        }
      }
      // a stand on each crown, unevenly spaced, and one clinging lower down
      const [a, b, c] = columns.map((column) => column[8]);
      const along = (p: WallVert, q: WallVert, t: number): WallVert => ({
        ...p,
        x: p.x + (q.x - p.x) * t,
        y: p.y + (q.y - p.y) * t,
        z: p.z + (q.z - p.z) * t,
      });
      [along(a, b, 0.35), along(a, b, 0.8), b, along(b, c, 0.55)].forEach((spot, k) => {
        dress.pine(spot, i * 5 + k);
      });
      dress.pine(columns[(i % 2) * 2][kind === 'step' ? 4 : 8], i * 5 + 4);
    }
    before = columns[2];
    from = to;
  });
}
