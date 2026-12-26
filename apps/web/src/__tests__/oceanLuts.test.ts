import { describe, expect, it, vi } from 'vitest';
import { createBoatState } from '@/app/world/stage/engine/boatController';
import { CONTENT_TOWN, islandSdf, SETTINGS_TOWN, shoreSdf } from '@/app/world/stage/engine/sdf';
import { createSonarState } from '@/app/world/stage/engine/sonar';
import {
  BATHY_RANGE_MAX,
  buildCoveSdfLutData,
  buildSeaNoiseLutData,
  SDF_LUT_MAX,
  SDF_LUT_MIN,
  SDF_LUT_SIZE,
  SEA_NOISE_LUT_SIZE,
  sampleCoveSdfLutCpu,
} from '@/app/world/stage/shaders/oceanLuts';
import { resolveDesiredSamples } from '@/app/world/stage/shaders/renderPipeline';
import { createWakeSonarSystem } from '@/app/world/stage/shaders/wakeSonarCompute';

it('dispatches one tiled step per tick and binds the last written texture at 100 Hz', () => {
  const wake = createWakeSonarSystem('webgpu', 0, 0);
  const initial = wake.texture;
  const sampler = { value: initial };
  wake.bindTextureNode(sampler);
  const compute = vi.fn();
  const renderer = { compute } as unknown as Parameters<typeof wake.update>[0];
  const boat = createBoatState();
  const sonar = createSonarState();
  for (let i = 1; i <= 100; i++) {
    wake.update(renderer, boat, sonar, 0.01);
    expect(sampler.value).toBe(wake.texture);
    if (i === 4) expect(sampler.value).not.toBe(initial);
    if (i === 7) expect(sampler.value).toBe(initial);
  }
  expect(compute).toHaveBeenCalledTimes(30);
  expect(compute.mock.calls[0][1]).toEqual([16, 16, 1]);
  expect(compute.mock.calls[0][0]).toBe(compute.mock.calls[2][0]);
  wake.dispose();
});

it('uses only supported sample counts on WebGPU', () => {
  expect(resolveDesiredSamples('webgpu', true, null)).toBe(0);
  expect(resolveDesiredSamples('webgpu', false, null)).toBe(4);
  expect(resolveDesiredSamples('webgpu', true, '2')).toBe(0);
  expect(resolveDesiredSamples('webgl2', true, '2')).toBe(2);
  expect(resolveDesiredSamples('webgpu', true, '4')).toBe(4);
});

describe('boot-time ocean LUT bakers (Cove SDF + smooth sea noise)', () => {
  it('matches analytical islandSdf and dock bathymetry range across docks, shoreline, and open water', () => {
    const data = buildCoveSdfLutData(SDF_LUT_SIZE);
    expect(data.length).toBe(SDF_LUT_SIZE * SDF_LUT_SIZE * 4);

    const probes: readonly [number, number][] = [
      [SETTINGS_TOWN.dockX, SETTINGS_TOWN.dockZ],
      [CONTENT_TOWN.dockX, CONTENT_TOWN.dockZ],
      [SETTINGS_TOWN.x, SETTINGS_TOWN.z],
      [CONTENT_TOWN.x, CONTENT_TOWN.z],
      [0, 0],
      [14.5, 11.0],
      [-23.2, 6.0], // near stack-nw shoreline
      [48.5, 0], // near outer cove cliff wall
      [51.8, 0], // right on cove cliff waterline
    ];

    for (const [wx, wz] of probes) {
      const sampled = sampleCoveSdfLutCpu(data, wx, wz, SDF_LUT_SIZE);
      const exactSdf = Math.max(SDF_LUT_MIN, Math.min(SDF_LUT_MAX, islandSdf(wx, wz)));
      expect(Math.abs(sampled.sdf - exactSdf)).toBeLessThan(0.06);
      const exactShore = Math.max(SDF_LUT_MIN, Math.min(SDF_LUT_MAX, shoreSdf(wx, wz)));
      expect(Math.abs(sampled.shore - exactShore)).toBeLessThan(0.06);

      const exactRange = Math.min(
        BATHY_RANGE_MAX,
        Math.min(
          Math.hypot(wx - SETTINGS_TOWN.dockX, wz - SETTINGS_TOWN.dockZ),
          Math.hypot(wx - CONTENT_TOWN.dockX, wz - CONTENT_TOWN.dockZ),
        ),
      );
      expect(Math.abs(sampled.range - exactRange)).toBeLessThan(0.35);
    }

    // Hidden placeholder town disks under Bellwatch & Millhaven pilings must NOT emit fake land/foam.
    expect(islandSdf(SETTINGS_TOWN.x, SETTINGS_TOWN.z)).toBeLessThan(0);
    expect(sampleCoveSdfLutCpu(data, SETTINGS_TOWN.x, SETTINGS_TOWN.z, SDF_LUT_SIZE).shore).toBeGreaterThan(
      0.5,
    );
    expect(
      sampleCoveSdfLutCpu(data, SETTINGS_TOWN.dockX, SETTINGS_TOWN.dockZ, SDF_LUT_SIZE).shore,
    ).toBeGreaterThan(1.1);
    expect(
      sampleCoveSdfLutCpu(data, CONTENT_TOWN.dockX, CONTENT_TOWN.dockZ, SDF_LUT_SIZE).shore,
    ).toBeGreaterThan(1.1);
    expect(sampleCoveSdfLutCpu(data, CONTENT_TOWN.x, CONTENT_TOWN.z, SDF_LUT_SIZE).shore).toBeGreaterThan(
      sampleCoveSdfLutCpu(data, CONTENT_TOWN.x, CONTENT_TOWN.z, SDF_LUT_SIZE).sdf + 1.0,
    );
    // Real rock islands still keep contact foam at their shoreline.
    expect(Math.abs(sampleCoveSdfLutCpu(data, -23.2, 6.0, SDF_LUT_SIZE).shore)).toBeLessThan(0.15);
  });

  it('bakes a seamless, smooth sea-noise LUT with no cell edges', () => {
    const size = SEA_NOISE_LUT_SIZE;
    const data = buildSeaNoiseLutData(size);
    expect(data.length).toBe(size * size * 4);

    // every channel varies across the tile, so the shader has something to threshold
    for (let ch = 0; ch < 4; ch++) {
      let lo = 255;
      let hi = 0;
      for (let i = ch; i < data.length; i += 4) {
        lo = Math.min(lo, data[i]);
        hi = Math.max(hi, data[i]);
      }
      expect(hi - lo, `channel ${ch} range`).toBeGreaterThan(90);
    }

    // smooth: no texel steps far from its neighbour (a Voronoi edge would jump by 100+)
    let maxStep = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const right = (y * size + ((x + 1) % size)) * 4;
        const down = (((y + 1) % size) * size + x) * 4;
        for (let ch = 0; ch < 4; ch++) {
          maxStep = Math.max(
            maxStep,
            Math.abs(data[i + ch] - data[right + ch]),
            Math.abs(data[i + ch] - data[down + ch]),
          );
        }
      }
    }
    expect(maxStep).toBeLessThan(24);

    // seamless wrap: the step across the border is as small as inside the tile
    let seam = 0;
    for (let y = 0; y < size; y++) {
      const left = y * size * 4;
      const right = (y * size + size - 1) * 4;
      seam = Math.max(seam, Math.abs(data[left] - data[right]));
    }
    expect(seam).toBeLessThan(24);
  });
});
