/** Solid edges projected through the boat's vertical clearance band. Cells keep
 * sailing cost local even when distant kit layouts contain thousands of faces. */
type Point = { x: number; z: number };
type Edge = { a: Point; b: Point; thickness: number };
export type HullMotion = Point & { vx: number; vz: number };

const cell = (v: number) => Math.floor(v / 3);

export class KitCollision {
  private cells = new Map<string, Edge[]>();

  addEdge(a: Point, b: Point, thickness = 0) {
    const edge = { a, b, thickness };
    for (let i = cell(Math.min(a.x, b.x) - thickness); i <= cell(Math.max(a.x, b.x) + thickness); i++) {
      for (let j = cell(Math.min(a.z, b.z) - thickness); j <= cell(Math.max(a.z, b.z) + thickness); j++) {
        const key = `${i},${j}`;
        const bucket = this.cells.get(key);
        if (bucket) bucket.push(edge);
        else this.cells.set(key, [edge]);
      }
    }
  }

  slide(hull: HullMotion, previous: Point, radius: number) {
    // Each fixed simulation step travels less than the hull radius. Resolve
    // the deepest contact first and then check adjoining corners.
    for (let pass = 0; pass < 4; pass++) {
      let depth = 0;
      let nx = 0;
      let nz = 0;
      for (let i = cell(hull.x - radius); i <= cell(hull.x + radius); i++) {
        for (let j = cell(hull.z - radius); j <= cell(hull.z + radius); j++) {
          const edges = this.cells.get(`${i},${j}`);
          if (!edges) continue;
          for (const { a, b, thickness } of edges) {
            const dx = b.x - a.x,
              dz = b.z - a.z;
            const u = Math.max(
              0,
              Math.min(1, ((hull.x - a.x) * dx + (hull.z - a.z) * dz) / (dx * dx + dz * dz || 1)),
            );
            const x = hull.x - a.x - u * dx,
              z = hull.z - a.z - u * dz;
            const d = Math.hypot(x, z);
            if (radius + thickness - d <= depth) continue;
            depth = radius + thickness - d;
            if (d > 1e-8) {
              nx = x / d;
              nz = z / d;
            } else {
              const px = previous.x - hull.x,
                pz = previous.z - hull.z;
              const length = Math.hypot(px, pz);
              nx = length ? px / length : 1;
              nz = length ? pz / length : 0;
            }
          }
        }
      }
      if (depth < 1e-8) break;
      hull.x += nx * depth;
      hull.z += nz * depth;
      const inward = Math.min(0, hull.vx * nx + hull.vz * nz);
      hull.vx -= inward * nx;
      hull.vz -= inward * nz;
    }
  }
}
