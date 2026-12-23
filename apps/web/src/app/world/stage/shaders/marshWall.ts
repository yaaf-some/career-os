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

/** [bearing it runs to, shape, how far back its foot stands, height, left end's extra height, tone] */
export const MARSH_SLABS: readonly (readonly [number, Kind, number, number, number, number?])[] = [
  [2.58, 'step', 3, 13, -2],
  [2.73, 'tower', 0.8, 23, 3],
  [2.86, 'step', 6, 13, -1],
  [3.075, 'over', 2.5, 21, 1.5],
  [3.165, 'fall', 7, 15.5, 0],
  [3.358, 'tower', 0.6, 23, -4],
  [3.482, 'fall', 8, 21.5, 0],
  [3.62, 'step', 1.2, 17, 2, 0.66],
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

/** Repeatable 0..1 noise for the column widths, depths and chips. */
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Each face is split into a few columns of uneven width: [from, to, depth, height] offsets. */
function columns(from: number, to: number, kind: Kind, seed: number) {
  const width = (to - from) * COVE_WALL_RADIUS;
  const count = kind === 'fall' ? 1 : Math.max(1, Math.min(5, Math.round(width / 2.6)));
  const weights = Array.from({ length: count }, (_, k) => 0.55 + hash(seed * 11 + k));
  const total = weights.reduce((a, b) => a + b, 0);
  let at = from;
  return weights.map((weight, k) => {
    const start = at;
    at = k === count - 1 ? to : at + ((to - from) * weight) / total;
    if (kind === 'fall') return { from: start, to: at, depth: 0, rise: 0 };
    // neighbours alternate in and out, so there is a shadowed crease between them
    const depth = (k % 2 ? 1.1 : 0) + hash(seed * 13 + k) * 0.7;
    const rise = (hash(seed * 17 + k) - 0.62) * (count > 1 ? 6.5 : 0);
    return { from: start, to: at, depth, rise };
  });
}

/** How far along the stretch the new shapes have fully taken over from the ring's jagged columns. */
const BLEND = 0.3;

/**
 * Adds the stretch to `tris`. `ringAt` gives the ring's own ten points (foot to behind the crown) at
 * a bearing: both ends start from them, and the south end steps down into them over a few columns.
 */
export function addMarshWall(
  tris: WallTri[],
  ringAt: (bearing: number) => readonly WallVert[],
  dress?: MarshWallDressing,
): void {
  const join = (a: readonly WallVert[], b: readonly WallVert[]) => {
    for (let k = 0; k < a.length - 1; k++) {
      // where two columns meet at a point, the sliver has no face: leave it out
      if (!same(a[k], b[k])) tris.push([a[k], b[k], b[k + 1]]);
      if (!same(b[k + 1], a[k + 1])) tris.push([a[k], b[k + 1], a[k + 1]]);
    }
  };
  const end = MARSH_SLABS[MARSH_SLABS.length - 1][0];
  const blend = (profile: WallVert[], bearing: number): WallVert[] => {
    const t = Math.min(1, (bearing - MARSH_WALL_FROM) / BLEND);
    if (t >= 1) return profile;
    const ring = ringAt(bearing);
    return profile.map((v, row) => {
      // the waterline is already exactly on the sailing limit
      if (row < 2) return { ...v, pale: t };
      const r = ring[row];
      return {
        x: r.x + (v.x - r.x) * t,
        y: r.y + (v.y - r.y) * t,
        z: r.z + (v.z - r.z) * t,
        ao: r.ao + (v.ao - r.ao) * t,
        moss: v.moss,
        pale: t,
      };
    });
  };
  // The falls' notches are lower than the old crown, which would leave sky showing between this wall
  // and the hills behind it. One strip from behind the crown up to the ring's back rim closes that,
  // with no second layer of rock behind the faces.
  const backing = (bearing: number): WallVert => ({ ...ringAt(bearing)[9], ao: 0.4, moss: 0, pale: 0 });
  const ringEnd = (bearing: number) => [...ringAt(bearing), ringAt(bearing)[9]];
  let from = MARSH_WALL_FROM;
  let before: readonly WallVert[] = ringEnd(MARSH_WALL_FROM);
  let n = 0;
  MARSH_SLABS.forEach(([to, kind, setback, height, tilt, own], i) => {
    // Neighbours take tones well apart, so each face reads on its own from across the water.
    const tone = own ?? (kind === 'fall' ? 0.55 : [1.2, 0.72, 1.05, 0.82][i % 4]);
    const parts = columns(from, to, kind, i + 1);
    parts.forEach((part, k) => {
      n++;
      const width = (part.to - part.from) * COVE_WALL_RADIUS;
      const prow = kind === 'fall' ? -0.6 : Math.min(1, width * 0.22);
      const split = part.from + (part.to - part.from) * (0.3 + hash(n * 3) * 0.4);
      const lean = tilt * (1 - (2 * (k + 0.5)) / parts.length);
      const cuts = [
        [part.from, 0, lean],
        [split, prow, lean * 0.2 + (hash(n * 5) - 0.4) * 2],
        [part.to, 0, -lean * 0.4],
      ] as const;
      const profiles = cuts.map(([bearing, out, rise], c) => {
        const shade = tone * [1.12, 1, 0.66][c] * (0.9 + hash(n * 7) * 0.2);
        const shape = profile(kind, setback + part.depth, height + part.rise, shade);
        const points = shape.map(([s, y, ao, moss], row) => {
          // edges are chipped: each point sits a little off the true line
          const chip = row > 2 && row < 9 && kind !== 'fall' ? hash(n * 31 + c * 7 + row) - 0.5 : 0;
          // nothing above the water reaches forward of the sailing limit, prows and overhangs included
          const reach = row > 2 && row < 9 ? Math.max(0.3, s - out + chip * 0.8) : s;
          return at(bearing, [reach, (row < 8 ? y : y + rise) + chip * 0.9, ao, moss]);
        });
        return [...blend(points, bearing), backing(bearing)];
      });
      // The first column starts on the ring's own points and the last ends on them: no side walls.
      const first = i === 0 && k === 0;
      const last = i === MARSH_SLABS.length - 1 && k === parts.length - 1;
      const left = first ? ringEnd(MARSH_WALL_FROM) : profiles[0];
      const right = last ? ringEnd(end) : profiles[2];
      if (!first) join(before, left);
      join(left, profiles[1]);
      join(profiles[1], right);
      before = right;
      if (!dress || kind === 'fall') return;
      // Moss hangs from the front edge of a shelf or the crown, never from the middle of a face.
      const lips = kind === 'over' ? [6, 8] : kind === 'step' ? [3, 5, 8] : [5, 8];
      for (const row of lips) {
        if (hash(n * 41 + row) < 0.35) continue;
        const [a, b] = hash(n + row) < 0.5 ? [left, profiles[1]] : [profiles[1], right];
        dress.lip(a[row], b[row], a[row - 1], b[row - 1]);
      }
      // pines in uneven stands: none on some crowns, a few close together on others
      const stand = [0, 1, 3, 0, 2][n % 5];
      const [a, b] = [left[8], profiles[1][8]];
      for (let p = 0; p < stand; p++) {
        const t = hash(n * 53 + p);
        dress.pine(
          { ...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t },
          n * 5 + p,
        );
      }
    });
    from = to;
  });
}
