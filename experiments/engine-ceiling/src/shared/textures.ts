// Procedural textures shared by both engines: a painterly brush grain and two water depth maps.
import { fbm, mulberry32 } from './util';
import { CHUNK, WORLD_CHUNKS, worldHeight } from './world';

export interface TexData {
  width: number;
  height: number;
  data: Uint8Array; // RGBA8
}

/** Greyscale brush-stroke grain around 1.0 (stored as 0.5 = 1.0) used to break up flat colours. */
export function brushTexture(size = 256): TexData {
  const data = new Uint8Array(size * size * 4);
  const rnd = mulberry32(3);
  const acc = new Float32Array(size * size).fill(0.5);
  // Short directional strokes, tiled.
  for (let s = 0; s < 1400; s++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const ang = -0.5 + rnd() * 0.35;
    const len = 6 + rnd() * 22;
    const w = 1 + rnd() * 2.5;
    const v = (rnd() - 0.5) * 0.22;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    for (let t = 0; t < len; t += 0.5)
      for (let o = -w; o <= w; o += 0.5) {
        const px = Math.floor(x + dx * t - dy * o + size) % size;
        const py = Math.floor(y + dy * t + dx * o + size) % size;
        const fade = 1 - Math.abs(o) / (w + 0.5);
        acc[py * size + px] += v * fade * 0.25;
      }
  }
  for (let i = 0; i < size * size; i++) {
    const x = i % size;
    const y = Math.floor(i / size);
    const n = fbm((x / size) * 8, (y / size) * 8, 3, 4) - 0.5;
    const v = Math.max(0, Math.min(255, Math.round((acc[i] + n * 0.18) * 255)));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { width: size, height: size, data };
}

/** The brush grain pressed flatter for walls, decks and roofs, so surfaces read as painted, not marbled. */
export function surfaceGrain(size = 256, strength = 0.35): TexData {
  const src = brushTexture(size);
  const data = src.data;
  for (let i = 0; i < data.length; i += 4) {
    const v = Math.round(128 + (data[i] - 128) * strength);
    data[i] = data[i + 1] = data[i + 2] = v;
  }
  return src;
}

export interface DepthMap {
  tex: TexData;
  originX: number;
  originZ: number;
  size: number; // metres covered
}

/**
 * Water depth below sea level in R (0 = shore, 1 = 12 m or deeper) and a foam mask in G
 * (shoreline band plus a ring around every piling, painted like Dredge's contact foam).
 */
export function depthMap(
  originX: number,
  originZ: number,
  size: number,
  res: number,
  pilings: [number, number][],
): DepthMap {
  const data = new Uint8Array(res * res * 4);
  const step = size / res;
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++) {
      const x = originX + (i + 0.5) * step;
      const z = originZ + (j + 0.5) * step;
      const h = worldHeight(x, z);
      const depth = Math.max(0, Math.min(1, -h / 12));
      const k = (j * res + i) * 4;
      data[k] = Math.round(depth * 255);
      data[k + 1] = 0;
      data[k + 2] = h > 0 ? 255 : 0;
      data[k + 3] = 255;
    }
  for (const [px, pz] of pilings) {
    const ci = Math.floor((px - originX) / step);
    const cj = Math.floor((pz - originZ) / step);
    const rad = Math.ceil(1.2 / step);
    for (let dj = -rad; dj <= rad; dj++)
      for (let di = -rad; di <= rad; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= res || j >= res) continue;
        const d = Math.hypot(di * step, dj * step);
        const v = Math.max(0, 1 - d / 1.2);
        const k = (j * res + i) * 4 + 1;
        data[k] = Math.max(data[k], Math.round(v * 255));
      }
  }
  return { tex: { width: res, height: res, data }, originX, originZ, size };
}

export const BAY_MAP = { originX: -128, originZ: -128, size: 256, res: 256 };
export const WORLD_MAP = {
  originX: (-WORLD_CHUNKS / 2) * CHUNK,
  originZ: (-WORLD_CHUNKS / 2) * CHUNK,
  size: WORLD_CHUNKS * CHUNK,
  res: 256,
};
