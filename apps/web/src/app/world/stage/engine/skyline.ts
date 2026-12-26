/**
 * How high the solid scenery stands, as a sparse grid read from the meshes themselves, so it holds
 * for any shape of map. The camera uses it to stay out of rock and buildings.
 *
 * Pure TypeScript — zero `three` imports.
 */

const CELL = 0.5;
/** Cells to a side of one coarse block, which lets open water and low ground be passed over fast. */
const BLOCK = 8;
const MARGIN = CELL * Math.SQRT2;
type Point = { x: number; y: number; z: number };

const key = (i: number, j: number) => i * 65536 + j;

export class Skyline {
  private tops = new Map<number, number>();
  private blocks = new Map<number, number>();

  addTriangle(a: Point, b: Point, c: Point) {
    // Sampled over its surface, not its plan area: a cliff face has no plan area at all.
    const longest = Math.max(
      Math.hypot(b.x - a.x, b.z - a.z),
      Math.hypot(c.x - a.x, c.z - a.z),
      Math.hypot(c.x - b.x, c.z - b.z),
    );
    const n = Math.max(1, Math.ceil(longest / CELL));
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n - i; j++) {
        const u = i / n;
        const v = j / n;
        const w = 1 - u - v;
        this.add(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
      }
  }

  private add(x: number, y: number, z: number) {
    if (y <= 0.6) return;
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    if (y <= (this.tops.get(k) ?? 0)) return;
    this.tops.set(k, y);
    const b = key(Math.floor(x / CELL / BLOCK), Math.floor(z / CELL / BLOCK));
    if (y > (this.blocks.get(b) ?? 0)) this.blocks.set(b, y);
  }

  /** The highest thing in the cell at (x, z) or beside it; 0 over open water. */
  heightAt(x: number, z: number): number {
    const i = Math.floor(x / CELL);
    const j = Math.floor(z / CELL);
    let top = 0;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) top = Math.max(top, this.tops.get(key(i + di, j + dj)) ?? 0);
    return top;
  }

  /**
   * The lowest an eye may be at (x, z): `clearance` over whatever stands there, falling away at
   * `slope` with distance from it, so coming up to a wall raises the floor gradually, never in a step.
   * Returns `least` when nothing near asks for more.
   */
  floorAt(x: number, z: number, clearance: number, slope: number, least: number): number {
    const i = Math.floor(x / CELL);
    const j = Math.floor(z / CELL);
    // The tallest thing anywhere near decides how far out it is worth looking.
    let tallest = 0;
    const bi = Math.floor(i / BLOCK);
    const bj = Math.floor(j / BLOCK);
    for (let di = -3; di <= 3; di++)
      for (let dj = -3; dj <= 3; dj++)
        tallest = Math.max(tallest, this.blocks.get(key(bi + di, bj + dj)) ?? 0);
    const reach = (tallest + clearance - least) / slope;
    if (tallest === 0 || reach <= 0) return least;
    const n = Math.ceil(reach / CELL) + 1;
    let floor = least;
    for (let di = -n; di <= n; di++)
      for (let dj = -n; dj <= n; dj++) {
        const top = this.tops.get(key(i + di, j + dj));
        if (top === undefined || top + clearance <= floor) continue;
        const dx = Math.max((i + di) * CELL - x, x - (i + di + 1) * CELL, 0);
        const dz = Math.max((j + dj) * CELL - z, z - (j + dj + 1) * CELL, 0);
        // The margin takes in all the cells `heightAt` looks at around (x, z), corners too.
        floor = Math.max(floor, top + clearance - slope * Math.max(0, Math.hypot(dx, dz) - MARGIN));
      }
    return floor;
  }
}
