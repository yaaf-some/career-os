/**
 * How high the solid scenery stands, as a sparse grid read from the meshes themselves, so it holds
 * for any shape of map. The camera uses it to stay out of rock and buildings.
 *
 * Pure TypeScript — zero `three` imports.
 */

const CELL = 0.5;
type Point = { x: number; y: number; z: number };

const key = (i: number, j: number) => i * 65536 + j;

export class Skyline {
  private tops = new Map<number, number>();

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
    if (y > (this.tops.get(k) ?? 0)) this.tops.set(k, y);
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
}
