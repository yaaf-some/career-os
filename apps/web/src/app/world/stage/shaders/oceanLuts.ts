import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three/webgpu';
import {
  CONTENT_TOWN,
  COVE_WALL_RADIUS,
  islandSdf,
  SETTINGS_TOWN,
  shoreSdf,
  WATER_BANDS,
} from '../engine/sdf';

/**
 * Boot-Time Procedural LUT Generators for `oceanMaterial.ts` (`exp/ocean-lut-gpu-opt`):
 * - `createCoveSdfLut`: bakes static `islandSdf(x, z)` (R), dock range (G) and visible-shoreline
 *   `shoreSdf(x, z)` (B, excluding hidden placeholder disks under Bellwatch & Millhaven pilings) into a
 *   `512x512` `RGBA8` `DataTexture` (`0.234u` texel spacing, `0.047u` quantization steps across the
 *   `[-1.5, 10.5]` shoreline/shelter window). Replaces the per-fragment `BAY_ISLANDS` SDF loop with
 *   1 hardware bilinear fetch.
 * - `createSeaNoiseLut`: bakes a seamless tileable `256x256` four-octave smooth value-noise field
 *   (one independent field per channel) that the ocean domain-warps for colour, caustics and foam
 *   lace. No cell edges, so the sea reads as one continuous surface.
 */

export const SDF_LUT_SIZE = 512;
export const SDF_LUT_HALF_EXTENT = COVE_WALL_RADIUS + 8; // [-60, 60] => 120u span
export const SDF_LUT_SPAN_WORLD = SDF_LUT_HALF_EXTENT * 2;
export const SDF_LUT_MIN = -1.5;
export const SDF_LUT_MAX = 10.5;
export const SDF_LUT_RANGE = SDF_LUT_MAX - SDF_LUT_MIN;
export const BATHY_RANGE_MAX = Math.max(56, WATER_BANDS.abyss);

export const SEA_NOISE_LUT_SIZE = 256;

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
      const visibleShore = shoreSdf(wx, wz);
      const shoreNorm = clamp01((visibleShore - SDF_LUT_MIN) / SDF_LUT_RANGE);

      const dSettings = Math.hypot(wx - SETTINGS_TOWN.dockX, wz - SETTINGS_TOWN.dockZ);
      const dContent = Math.hypot(wx - CONTENT_TOWN.dockX, wz - CONTENT_TOWN.dockZ);
      const rangeNorm = clamp01(Math.min(dSettings, dContent) / BATHY_RANGE_MAX);

      const idx = (iy * size + ix) * 4;
      data[idx] = Math.round(sdfNorm * 255);
      data[idx + 1] = Math.round(rangeNorm * 255);
      data[idx + 2] = Math.round(shoreNorm * 255);
      data[idx + 3] = 255;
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
): { sdf: number; range: number; shore: number } {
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
    shore: sampleChan(2) * SDF_LUT_RANGE + SDF_LUT_MIN,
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

/** Seamless periodic value noise with a quintic fade: lattice `period` cells across a unit torus. */
function periodicNoise(lat: Float32Array, period: number, x: number, y: number): number {
  const gx = x * period;
  const gy = y * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const at = (cx: number, cy: number) =>
    lat[(((cy % period) + period) % period) * period + (((cx % period) + period) % period)];
  const a = at(ix, iy);
  const b = at(ix + 1, iy);
  const c = at(ix, iy + 1);
  const d = at(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Pure CPU baker for the seamless smooth sea-noise field that replaces the old cellular Voronoi cells.
 * Four independent fractal fields (4 octaves, periods 3 to 24 across the tile), all smooth, none with
 * cell edges: `R`, `G` and `B` carry colour/caustic/whitecap variation, `A` carries the domain warp.
 */
export function buildSeaNoiseLutData(size = SEA_NOISE_LUT_SIZE): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  let seed = 0x51ea7c3;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const octaves = [3, 6, 12, 24];
  const weights = [0.5, 0.28, 0.15, 0.07];
  const lattices = Array.from({ length: 4 }, () =>
    octaves.map((p) => Float32Array.from({ length: p * p }, () => rand())),
  );
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) / size;
      const y = (py + 0.5) / size;
      const idx = (py * size + px) * 4;
      for (let ch = 0; ch < 4; ch++) {
        let v = 0;
        for (let o = 0; o < octaves.length; o++)
          v += weights[o] * periodicNoise(lattices[ch][o], octaves[o], x, y);
        // fractal value noise clusters near 0.5; stretch it so the shader can threshold it
        data[idx + ch] = Math.round(clamp01((v - 0.5) * 1.7 + 0.5) * 255);
      }
    }
  }
  return data;
}

/** Creates the boot-baked seamless `256x256` sea-noise `DataTexture`. */
export function createSeaNoiseLut(size = SEA_NOISE_LUT_SIZE): DataTexture {
  const data = buildSeaNoiseLutData(size);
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
