export type Point = { x: number; y: number };
export type FolioProjection = {
  paper: readonly [Point, Point, Point, Point];
  keep: Point;
  release: Point;
  putBack: Point;
};
export const FOLIO_WIDTH = 340;
export const FOLIO_HEIGHT = 360;

/** Exact homography from the four authored paper inset corners. No nearest-point approximation. */
export function paperTransform(
  p: FolioProjection['paper'],
  w = FOLIO_WIDTH,
  h = FOLIO_HEIGHT,
): string | null {
  if (w <= 0 || h <= 0 || p.some((v) => !Number.isFinite(v.x) || !Number.isFinite(v.y))) return null;
  const [a, b, c, d] = p;
  const cross = (u: Point, v: Point, z: Point) => (v.x - u.x) * (z.y - v.y) - (v.y - u.y) * (z.x - v.x);
  if ([cross(a, b, c), cross(b, c, d), cross(c, d, a), cross(d, a, b)].some((v) => v < 1)) return null;
  const dx1 = b.x - c.x,
    dx2 = d.x - c.x,
    dx3 = a.x - b.x + c.x - d.x;
  const dy1 = b.y - c.y,
    dy2 = d.y - c.y,
    dy3 = a.y - b.y + c.y - d.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-7) return null;
  const g = (dx3 * dy2 - dx2 * dy3) / det,
    j = (dx1 * dy3 - dx3 * dy1) / det;
  if ([1, 1 + g, 1 + j, 1 + g + j].some((v) => v <= 0.01)) return null;
  const values = [
    (b.x - a.x + g * b.x) / w,
    (b.y - a.y + g * b.y) / w,
    0,
    g / w,
    (d.x - a.x + j * d.x) / h,
    (d.y - a.y + j * d.y) / h,
    0,
    j / h,
    0,
    0,
    1,
    0,
    a.x,
    a.y,
    0,
    1,
  ];
  return `matrix3d(${values.join(',')})`;
}

export function createFolioProjectionSignal() {
  let current: FolioProjection | null = null;
  const listeners = new Set<(p: FolioProjection | null) => void>();
  return {
    publish(p: FolioProjection | null) {
      current = p;
      for (const listener of listeners) listener(p);
    },
    subscribe(listener: (p: FolioProjection | null) => void) {
      listeners.add(listener);
      listener(current);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type FolioProjectionSignal = ReturnType<typeof createFolioProjectionSignal>;
