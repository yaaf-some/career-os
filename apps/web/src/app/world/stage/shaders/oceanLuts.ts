import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three/webgpu';
import { CONTENT_TOWN, COVE_WALL_RADIUS, islandSdf, SETTINGS_TOWN, WATER_BANDS } from '../engine/sdf';

/**
 * Boot-Time Procedural LUT Generators for `oceanMaterial.ts` (`exp/ocean-lut-gpu-opt`):
 * - `createCoveSdfLut`: bakes static `islandSdf(x, z)` (R), dock range (G) and submerged rock (B) into a
 *   `512x512` `RGBA8` `DataTexture` (`0.234u` texel spacing, `0.047u` quantization steps across the
 *   `[-1.5, 10.5]` shoreline/shelter window). Replaces the per-fragment `BAY_ISLANDS` SDF loop with
 *   1 hardware bilinear fetch.
 * - `createVoronoiLut`: bakes a seamless tileable `256x256` `8x8`-cell Voronoi field
 *   (`R = f1`, `G = f2 - f1` edge, `B/A = cellVec.xy * 0.5 + 0.5`). Replaces the live 3x3
 *   per-fragment `tslVoronoi()` (36 `sin()` calls/pixel) with 2 scrolling texture fetches.
 */

export const SDF_LUT_SIZE = 512;
export const SDF_LUT_HALF_EXTENT = COVE_WALL_RADIUS + 8; // [-60, 60] => 120u span
export const SDF_LUT_SPAN_WORLD = SDF_LUT_HALF_EXTENT * 2;
export const SDF_LUT_MIN = -1.5;
export const SDF_LUT_MAX = 10.5;
export const SDF_LUT_RANGE = SDF_LUT_MAX - SDF_LUT_MIN;
export const BATHY_RANGE_MAX = Math.max(56, WATER_BANDS.abyss);

export const VORONOI_LUT_SIZE = 256;
export const VORONOI_CELLS = 8;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Pure CPU baker for the static Cove SDF & dock-distance bathymetry LUT.
 * Row `iy = 0` maps to `v = 0` (`z = -SDF_LUT_HALF_EXTENT`), matching Three.js `DataTexture`
 * (`flipY = false`).
 */
export function buildCoveSdfLutData(size = SDF_LUT_SIZE): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const invSize = 1 / size;

  for (let iy = 0; iy < size; iy++) {
    const vz = (iy + 0.5) * invSize;
    const wz = vz * SDF_LUT_SPAN_WORLD - SDF_LUT_HALF_EXTENT;
    for (let ix = 0; ix < size; ix++) {
      const ux = (ix + 0.5) * invSize;
      const wx = ux * SDF_LUT_SPAN_WORLD - SDF_LUT_HALF_EXTENT;

      const sdf = islandSdf(wx, wz);
      const sdfNorm = clamp01((sdf - SDF_LUT_MIN) / SDF_LUT_RANGE);

      const dSettings = Math.hypot(wx - SETTINGS_TOWN.dockX, wz - SETTINGS_TOWN.dockZ);
      const dContent = Math.hypot(wx - CONTENT_TOWN.dockX, wz - CONTENT_TOWN.dockZ);
      const rangeNorm = clamp01(Math.min(dSettings, dContent) / BATHY_RANGE_MAX);

      const idx = (iy * size + ix) * 4;
      data[idx] = Math.round(sdfNorm * 255);
      data[idx + 1] = Math.round(rangeNorm * 255);
      data[idx + 2] = 0;
      data[idx + 3] = 255;
    }
  }
  // Stamp irregular, tilted slabs in small clusters on the two shallow shelves.
  // The blue channel travels with the existing distance fetch at no extra bandwidth.
  let seed = 3719;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const scale = size / SDF_LUT_SPAN_WORLD;
  for (const town of [SETTINGS_TOWN, CONTENT_TOWN]) {
    for (let cluster = 0; cluster < 40; cluster++) {
      const x = town.dockX + random() * 23 - 11.5;
      const z = town.dockZ + random() * 19 - 6;
      const angle = random() * Math.PI;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      for (let rock = 0; rock < 7; rock++) {
        const cx = (x + random() * 3 - 1.5) * scale + size / 2;
        const cz = (z + random() * 3 - 1.5) * scale + size / 2;
        const r = (0.35 + random() * 0.95) * scale;
        const light = 0.42 + random() * 0.58;
        for (let j = Math.max(0, Math.floor(cz - r)); j < Math.min(size, cz + r); j++) {
          for (let i = Math.max(0, Math.floor(cx - r)); i < Math.min(size, cx + r); i++) {
            const dx = (i + 0.5 - cx) / r;
            const dz = (j + 0.5 - cz) / r;
            const a = c * dx + s * dz;
            const b = c * dz - s * dx;
            if (Math.abs(a) + Math.abs(b) * 0.65 > 1 || Math.abs(b) > 0.57) continue;
            const idx = (j * size + i) * 4 + 2;
            data[idx] = Math.max(data[idx], Math.round(255 * light * (0.73 + 0.26 * a)));
          }
        }
      }
    }
  }
  return data;
}

/** Bilinear CPU sampler matching GPU `LinearFilter` + `ClampToEdgeWrapping` for unit testing. */
export function sampleCoveSdfLutCpu(
  data: Uint8Array,
  wx: number,
  wz: number,
  size = SDF_LUT_SIZE,
): { sdf: number; range: number } {
  const u = clamp01((wx + SDF_LUT_HALF_EXTENT) / SDF_LUT_SPAN_WORLD);
  const v = clamp01((wz + SDF_LUT_HALF_EXTENT) / SDF_LUT_SPAN_WORLD);
  const fx = Math.max(0, Math.min(size - 1, u * size - 0.5));
  const fy = Math.max(0, Math.min(size - 1, v * size - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(size - 1, x0 + 1);
  const y1 = Math.min(size - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const sampleChan = (ch: number) => {
    const i00 = (y0 * size + x0) * 4 + ch;
    const i10 = (y0 * size + x1) * 4 + ch;
    const i01 = (y1 * size + x0) * 4 + ch;
    const i11 = (y1 * size + x1) * 4 + ch;
    const top = data[i00] * (1 - tx) + data[i10] * tx;
    const bot = data[i01] * (1 - tx) + data[i11] * tx;
    return (top * (1 - ty) + bot * ty) / 255;
  };

  return {
    sdf: sampleChan(0) * SDF_LUT_RANGE + SDF_LUT_MIN,
    range: sampleChan(1) * BATHY_RANGE_MAX,
  };
}

/** Creates the boot-baked `512x512` Cove SDF + Bathymetry `DataTexture`. */
export function createCoveSdfLut(size = SDF_LUT_SIZE): DataTexture {
  const data = buildCoveSdfLutData(size);
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pure CPU baker for a seamless periodic `cells x cells` cellular Voronoi field.
 * Encodes `R = f1`, `G = edge (f2 - f1)`, `B = cellVec.x * 0.5 + 0.5`, `A = cellVec.y * 0.5 + 0.5`.
 */
export function buildVoronoiLutData(size = VORONOI_LUT_SIZE, cells = VORONOI_CELLS): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const ptsX = new Float32Array(cells * cells);
  const ptsY = new Float32Array(cells * cells);

  // Deterministic LCG PRNG for reproducible painterly cellular ripples
  let seed = 0x2f6e2b1;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const idx = cy * cells + cx;
      ptsX[idx] = 0.14 + nextRand() * 0.72;
      ptsY[idx] = 0.14 + nextRand() * 0.72;
    }
  }

  for (let py = 0; py < size; py++) {
    const gy = ((py + 0.5) / size) * cells;
    const iy = Math.floor(gy);
    const fy = gy - iy;
    for (let px = 0; px < size; px++) {
      const gx = ((px + 0.5) / size) * cells;
      const ix = Math.floor(gx);
      const fx = gx - ix;

      let f1 = 8.0;
      let f2 = 8.0;
      let bestRx = 0;
      let bestRy = 0;

      for (let oy = -1; oy <= 1; oy++) {
        const ny = (((iy + oy) % cells) + cells) % cells;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (((ix + ox) % cells) + cells) % cells;
          const cIdx = ny * cells + nx;
          const rx = ox + ptsX[cIdx] - fx;
          const ry = oy + ptsY[cIdx] - fy;
          const d2 = rx * rx + ry * ry;
          if (d2 < f1) {
            f2 = f1;
            f1 = d2;
            bestRx = rx;
            bestRy = ry;
          } else if (d2 < f2) {
            f2 = d2;
          }
        }
      }

      const d1 = Math.sqrt(f1);
      const d2 = Math.sqrt(f2);
      const edge = Math.max(0, d2 - d1);

      const idx = (py * size + px) * 4;
      data[idx] = Math.round(clamp01(d1) * 255);
      data[idx + 1] = Math.round(clamp01(edge) * 255);
      data[idx + 2] = Math.round(clamp01(bestRx * 0.5 + 0.5) * 255);
      data[idx + 3] = Math.round(clamp01(bestRy * 0.5 + 0.5) * 255);
    }
  }
  return data;
}

// A single patch spans the pool. Scatter pinpoints along curling filaments
// with broad dim halos, leaving pockets of clear water between colonies.
export function planktonPatch() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  let seed = 731;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  function dab(x: number, y: number, radius: number, light: number, channel: number) {
    for (let j = Math.max(0, Math.floor(y - radius)); j <= Math.min(size - 1, y + radius); j++) {
      for (let i = Math.max(0, Math.floor(x - radius)); i <= Math.min(size - 1, x + radius); i++) {
        const falloff = Math.max(0, 1 - ((i - x) ** 2 + (j - y) ** 2) / (radius * radius));
        const idx = (j * size + i) * 4 + channel;
        data[idx] = Math.min(255, data[idx] + light * falloff * falloff);
      }
    }
  }
  for (let k = 0; k < 24; k++) {
    let x = 42 + random() * 172,
      y = 42 + random() * 172;
    let angle = random() * Math.PI * 2;
    const turn = (random() - 0.5) * 0.22;
    for (let j = 0; j < 44; j++) {
      x += Math.cos(angle) * 1.7;
      y += Math.sin(angle) * 1.7;
      angle += turn + (random() - 0.5) * 0.13;
      dab(x, y, 5 + random() * 7, 8, 1);
      dab(x + (random() - 0.5) * 12, y + (random() - 0.5) * 12, 1 + random() * 1.65, 55 + random() * 200, 0);
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Creates the boot-baked seamless `256x256` cellular Voronoi `DataTexture`. */
export function createVoronoiLut(size = VORONOI_LUT_SIZE, cells = VORONOI_CELLS): DataTexture {
  const data = buildVoronoiLutData(size, cells);
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}
