import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCoveSdfLutData, SDF_LUT_MAX, sampleCoveSdfLutCpu } from '../shaders/oceanLuts';
import {
  crestGeometryMask,
  crestOffshoreAdmission,
  crestRidgeMetrics,
  STORM_CREST,
  sampleCrestGeometry,
} from './stormCrestMath';
import { NIGHT_WAVE_BOOST, WAVE_COMPONENTS } from './swells';

/** Invert the actual horizontal displacement, independently of the analytic Hessian. */
function worldHeight(x: number, z: number, t: number, scale: number) {
  let px = x;
  let pz = z;
  let y = 0;
  for (let i = 0; i < 16; i++) {
    let dx = 0;
    let dz = 0;
    y = 0;
    for (const w of WAVE_COMPONENTS) {
      const k = Math.hypot(w.kx, w.kz);
      const phase = px * w.kx + pz * w.kz + t * w.speed;
      dx -= w.amp * scale * w.steepness * Math.cos(phase) * (w.kx / k);
      dz -= w.amp * scale * w.steepness * Math.cos(phase) * (w.kz / k);
      y += w.amp * scale * Math.sin(phase);
    }
    px = x - dx;
    pz = z - dz;
  }
  return y;
}

describe('physical storm crest ribbons', () => {
  it('matches independent world-coordinate finite differences (including horizontal displacement)', () => {
    const h = 0.001;
    const maxScale = (1 + 1.45) * NIGHT_WAVE_BOOST;
    const jacBound = WAVE_COMPONENTS.reduce(
      (sum, w) => sum + maxScale * w.amp * w.steepness * Math.hypot(w.kx, w.kz),
      0,
    );
    expect((1 - jacBound) ** 2).toBeGreaterThan(0.5);
    for (let i = 0; i < 64; i++) {
      const t = i * 1.73;
      const scale = 1 + ((i % 17) / 16) * (maxScale - 1);
      const sample = sampleCrestGeometry(Math.sin(i * 3.17) * 35, Math.cos(i * 2.19) * 35, t, scale);
      const { x, z, y, geometry, determinant } = sample;
      expect(determinant).toBeGreaterThan(0.5);
      const height = (dx: number, dz: number) => worldHeight(x + dx, z + dz, t, scale);
      const xp = height(h, 0);
      const xm = height(-h, 0);
      const zp = height(0, h);
      const zm = height(0, -h);
      const oracle = [
        (xp - xm) / (2 * h),
        (zp - zm) / (2 * h),
        -(xp + xm - 2 * y) / (h * h),
        -(height(h, h) - height(h, -h) - height(-h, h) + height(-h, -h)) / (4 * h * h),
        -(zp + zm - 2 * y) / (h * h),
      ];
      for (let k = 0; k < 5; k++) expect(Math.abs(geometry[k] - oracle[k])).toBeLessThan(1e-5);
    }
  });

  it('admits a thin crest but rejects wide flanks, troughs, round peaks and calm weather', () => {
    const crest = [0, 0, 0.22, 0, 0.01] as const;
    const flank = [0.18, 0, 0.22, 0, 0.01] as const;
    expect(crestGeometryMask(crest, 1)).toBeGreaterThan(0.9);
    expect(crestGeometryMask(flank, 1)).toBe(0);
    expect(crestGeometryMask([0, 0, -0.22, 0, -0.01], 1)).toBe(0);
    expect(crestGeometryMask([0, 0, 0.22, 0, 0.22], 1)).toBe(0);
    expect(crestGeometryMask(crest, 0.35)).toBe(0);
    expect(crestRidgeMetrics(flank).distance).toBeCloseTo(0.18 / 0.22, 10);
    // A 90-degree world-axis rotation preserves the geometry and eligibility.
    expect(crestGeometryMask([0, 0.18, 0.01, 0, 0.22], 1)).toBe(crestGeometryMask(flank, 1));
  });

  it('admits the saturated offshore LUT and excludes mixed-shelter triangles', () => {
    expect(STORM_CREST.offshoreHigh).toBeLessThanOrEqual(SDF_LUT_MAX);
    expect(crestOffshoreAdmission(SDF_LUT_MAX, 1)).toBe(1);
    expect(crestOffshoreAdmission(SDF_LUT_MAX, 0.9)).toBe(0);
    expect(crestOffshoreAdmission(8.5, 1)).toBe(0);
  });

  it('has real eligible water in the shipped storm scene, not a vacuous offshore guard', () => {
    const lut = buildCoveSdfLutData();
    let active = 0;
    for (let z = -4; z <= 30; z += 0.5) {
      for (let x = -4; x <= 32; x += 0.5) {
        const sample = sampleCrestGeometry(x, z, 12, (1 + 1.45) * (NIGHT_WAVE_BOOST - 0.55 * 0.22));
        const vertex = sampleCoveSdfLutCpu(lut, x, z).sdf;
        const water = sampleCoveSdfLutCpu(lut, sample.x, sample.z).sdf;
        if (
          crestOffshoreAdmission(water, vertex >= 8.5 ? 1 : 0) * crestGeometryMask(sample.geometry, 1) >
          0.1
        )
          active++;
      }
    }
    expect(active).toBeGreaterThan(50);
  });

  it('uses one shared fine-noise sample with separate crest/wake channels', () => {
    const source = readFileSync(resolve('src/app/world/stage/shaders/oceanMaterial.ts'), 'utf8');
    expect(source.match(/const wakeGrain = texture\(/g)).toHaveLength(1);
    expect(source).toContain(
      'smoothstep(STORM_CREST.fineBreakupLow, STORM_CREST.fineBreakupHigh, wakeGrain.z)',
    );
    expect(source).toContain('smoothstep(float(0.32), float(0.72), wakeGrain.y)');
  });

  it('retains nonzero storm crests without turning a large fraction of the water into foam', () => {
    for (const t of [0, 12, 24, 45, 90]) {
      let active = 0;
      let count = 0;
      for (let z = -24; z <= 24; z += 0.5) {
        for (let x = -24; x <= 24; x += 0.5) {
          const { geometry } = sampleCrestGeometry(x, z, t, (1 + 1.45) * (NIGHT_WAVE_BOOST - 0.55 * 0.22));
          if (crestGeometryMask(geometry, 1) > 0.1) active++;
          count++;
        }
      }
      expect(active / count).toBeGreaterThan(0.01);
      expect(active / count).toBeLessThan(0.07);
    }
  });
});
