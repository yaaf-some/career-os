// Small deterministic helpers shared by both engines, so both draw the same world.

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise(x: number, z: number, seed = 1): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi, seed);
  const b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed);
  const d = hash2(xi + 1, zi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x: number, z: number, octaves = 4, seed = 1): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * f, z * f, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : Math.min(v, hi));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Column-major 4x4 matrix from translation, Y rotation and non-uniform scale (both engines read this). */
export function trs(
  out: Float32Array,
  o: number,
  x: number,
  y: number,
  z: number,
  ry: number,
  sx: number,
  sy: number,
  sz: number,
  rx = 0,
  rz = 0,
): void {
  // R = Ry * Rx * Rz
  const cy = Math.cos(ry);
  const sny = Math.sin(ry);
  const cx = Math.cos(rx);
  const snx = Math.sin(rx);
  const cz = Math.cos(rz);
  const snz = Math.sin(rz);
  const m00 = cy * cz + sny * snx * snz;
  const m01 = -cy * snz + sny * snx * cz;
  const m02 = sny * cx;
  const m10 = cx * snz;
  const m11 = cx * cz;
  const m12 = -snx;
  const m20 = -sny * cz + cy * snx * snz;
  const m21 = sny * snz + cy * snx * cz;
  const m22 = cy * cx;
  out[o] = m00 * sx;
  out[o + 1] = m10 * sx;
  out[o + 2] = m20 * sx;
  out[o + 3] = 0;
  out[o + 4] = m01 * sy;
  out[o + 5] = m11 * sy;
  out[o + 6] = m21 * sy;
  out[o + 7] = 0;
  out[o + 8] = m02 * sz;
  out[o + 9] = m12 * sz;
  out[o + 10] = m22 * sz;
  out[o + 11] = 0;
  out[o + 12] = x;
  out[o + 13] = y;
  out[o + 14] = z;
  out[o + 15] = 1;
}

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}
