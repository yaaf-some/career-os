import { describe, expect, it, vi } from 'vitest';
import { createBoatState } from '@/app/world/stage/engine/boatController';
import { CONTENT_TOWN, islandSdf, SETTINGS_TOWN } from '@/app/world/stage/engine/sdf';
import { createSonarState } from '@/app/world/stage/engine/sonar';
import {
  BATHY_RANGE_MAX,
  buildCoveSdfLutData,
  buildVoronoiLutData,
  SDF_LUT_MAX,
  SDF_LUT_MIN,
  SDF_LUT_SIZE,
  sampleCoveSdfLutCpu,
  VORONOI_LUT_SIZE,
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

describe('boot-time ocean LUT bakers (Cove SDF + tileable Voronoi)', () => {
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

      const exactRange = Math.min(
        BATHY_RANGE_MAX,
        Math.min(
          Math.hypot(wx - SETTINGS_TOWN.dockX, wz - SETTINGS_TOWN.dockZ),
          Math.hypot(wx - CONTENT_TOWN.dockX, wz - CONTENT_TOWN.dockZ),
        ),
      );
      expect(Math.abs(sampled.range - exactRange)).toBeLessThan(0.35);
    }
  });

  it('produces a seamless periodic Voronoi LUT with populated f1, edge, and cellVec channels', () => {
    const size = VORONOI_LUT_SIZE;
    const data = buildVoronoiLutData(size);
    expect(data.length).toBe(size * size * 4);

    let minEdge = 255;
    let maxEdge = 0;
    for (let i = 0; i < data.length; i += 4) {
      const edge = data[i + 1];
      if (edge < minEdge) minEdge = edge;
      if (edge > maxEdge) maxEdge = edge;
    }
    expect(minEdge).toBeLessThan(5);
    expect(maxEdge).toBeGreaterThan(120);

    // Adjacent opposite borders should be continuous (seamless RepeatWrapping)
    let maxSeamDelta = 0;
    for (let y = 0; y < size; y++) {
      const leftIdx = (y * size + 0) * 4;
      const rightIdx = (y * size + (size - 1)) * 4;
      maxSeamDelta = Math.max(maxSeamDelta, Math.abs(data[leftIdx] - data[rightIdx]));
      const top = y * 4;
      const bottom = ((size - 1) * size + y) * 4;
      maxSeamDelta = Math.max(maxSeamDelta, Math.abs(data[top] - data[bottom]));
    }
    expect(maxSeamDelta).toBeLessThan(28);
  });
});
