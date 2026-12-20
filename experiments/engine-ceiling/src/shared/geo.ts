// Engine-neutral geometry: flat arrays both engines wrap in their own mesh types.
// Flat-shaded, vertex-coloured, with box-projected UVs for the shared brush texture.

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array; // rgb
  uvs: Float32Array;
  indices: Uint32Array;
}

type V3 = [number, number, number];

export class GeoBuilder {
  p: number[] = [];
  n: number[] = [];
  c: number[] = [];
  u: number[] = [];
  i: number[] = [];

  get vertexCount(): number {
    return this.p.length / 3;
  }

  /** Flat triangle with a face normal and box-projected UVs. */
  tri(a: V3, b: V3, d: V3, col: V3): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vy = d[1] - a[1];
    const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const base = this.vertexCount;
    const ax = Math.abs(nx);
    const ay = Math.abs(ny);
    const az = Math.abs(nz);
    for (const v of [a, b, d]) {
      this.p.push(v[0], v[1], v[2]);
      this.n.push(nx, ny, nz);
      this.c.push(col[0], col[1], col[2]);
      if (ay >= ax && ay >= az) this.u.push(v[0] * 0.5, v[2] * 0.5);
      else if (ax >= az) this.u.push(v[2] * 0.5, v[1] * 0.5);
      else this.u.push(v[0] * 0.5, v[1] * 0.5);
    }
    this.i.push(base, base + 1, base + 2);
  }

  quad(a: V3, b: V3, c: V3, d: V3, col: V3): void {
    this.tri(a, b, c, col);
    this.tri(a, c, d, col);
  }

  /** Axis-aligned box centred on (x, y, z) with optional lean, coloured per face for a painted look. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, col: V3, shade = true): void {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const y0 = y - h / 2;
    const y1 = y + h / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const k = shade ? 0.82 : 1;
    const side: V3 = [col[0] * k, col[1] * k, col[2] * k];
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], col); // top
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], side); // bottom
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col); // +z
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], side); // -z
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], side); // +x
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col); // -x
  }

  /** Gable roof over a w x d footprint at height y, ridge along x. */
  gable(x: number, y: number, z: number, w: number, d: number, h: number, col: V3): void {
    const o = 0.25; // overhang
    const x0 = x - w / 2 - o;
    const x1 = x + w / 2 + o;
    const z0 = z - d / 2 - o;
    const z1 = z + d / 2 + o;
    const r: V3 = [x0, y + h, z];
    const r1: V3 = [x1, y + h, z];
    this.quad([x0, y, z1], [x1, y, z1], r1, r, col);
    this.quad([x1, y, z0], [x0, y, z0], r, r1, [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8]);
    const gc: V3 = [col[0] * 0.7, col[1] * 0.7, col[2] * 0.7];
    this.tri([x0 + o, y, z0 + o], [x0 + o, y, z1 - o], [x0 + o, y + h - 0.1, z], gc);
    this.tri([x1 - o, y, z1 - o], [x1 - o, y, z0 + o], [x1 - o, y + h - 0.1, z], gc);
  }

  /** Faceted cylinder/cone between y0 and y1. */
  cyl(
    x: number,
    z: number,
    y0: number,
    y1: number,
    r0: number,
    r1: number,
    seg: number,
    col: V3,
    cap = true,
  ): void {
    for (let s = 0; s < seg; s++) {
      const a0 = (s / seg) * Math.PI * 2;
      const a1 = ((s + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const k = 0.75 + 0.25 * Math.max(0, Math.cos(a0 - 0.8));
      const cc: V3 = [col[0] * k, col[1] * k, col[2] * k];
      if (r1 > 0.0001) {
        this.quad(
          [x + c0 * r0, y0, z + s0 * r0],
          [x + c0 * r1, y1, z + s0 * r1],
          [x + c1 * r1, y1, z + s1 * r1],
          [x + c1 * r0, y0, z + s1 * r0],
          cc,
        );
        if (cap) this.tri([x, y1, z], [x + c1 * r1, y1, z + s1 * r1], [x + c0 * r1, y1, z + s0 * r1], col);
      } else {
        this.tri([x + c0 * r0, y0, z + s0 * r0], [x, y1, z], [x + c1 * r0, y0, z + s1 * r0], cc);
      }
    }
  }

  merge(o: GeoBuilder): void {
    const base = this.vertexCount;
    this.p.push(...o.p);
    this.n.push(...o.n);
    this.c.push(...o.c);
    this.u.push(...o.u);
    for (const idx of o.i) this.i.push(idx + base);
  }

  build(): MeshData {
    return {
      positions: new Float32Array(this.p),
      normals: new Float32Array(this.n),
      colors: new Float32Array(this.c),
      uvs: new Float32Array(this.u),
      indices: new Uint32Array(this.i),
    };
  }
}

export function triangleCount(m: MeshData): number {
  return m.indices.length / 3;
}
