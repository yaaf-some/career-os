import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const shader = readFileSync(resolve('src/app/world/stage/shaders/skyAndBeams.ts'), 'utf8');

/** Match the production threshold and both shader inputs, not an unrelated CPU approximation. */
function horizonStart() {
  const match = shader.match(/const CLOUD_HORIZON_FADE_START\s*=\s*([\d.]+);/);
  expect(match).not.toBeNull();
  return Number(match?.[1]);
}

// Resolve the shader's actual max() operand, including the original hard-coded mutant.
function projectionFloor() {
  const match = shader.match(/\.div\(max\(skyDir\.y,\s*(?:float\(([\d.]+)\)|(horizonStart))\)\)/);
  expect(match).not.toBeNull();
  return match?.[1] !== undefined ? Number(match[1]) : horizonStart();
}

function projectedRadius(y: number, floor: number) {
  return (1.18 * Math.sqrt(1 - y * y)) / Math.max(y, floor);
}

describe('cloud horizon projection', () => {
  it('clamps the planar projection only at the existing zero-mask elevation', () => {
    expect(horizonStart()).toBe(0.03);
    expect(shader).toMatch(/const horizonStart = float\(CLOUD_HORIZON_FADE_START\)/);
    expect(shader).toMatch(/\.div\(max\(skyDir\.y, horizonStart\)\)/);
    expect(shader).toMatch(/smoothstep\(horizonStart, float\(0\.24\), skyDir\.y\)/);
  });

  it('retains perspective across the visible low band instead of flattening it into a vertical curtain', () => {
    const floor = projectionFloor();
    // Distance along the projected cloud plane, at a fixed azimuth. The old .16 floor
    // nearly froze the low-band radius; the actual ray now continues through that elevation.
    expect(projectedRadius(0.08, floor) - projectedRadius(0.12, floor)).toBeGreaterThan(4);
    const center = projectedRadius(0.16, floor);
    const left = projectedRadius(0.1599, floor) - center;
    const right = center - projectedRadius(0.1601, floor);
    expect(Math.abs(left - right)).toBeLessThan(0.00002);
    expect(left).toBeGreaterThan(0.004);
  });

  it('keeps projection above the old floor unchanged and below the fade finite', () => {
    const floor = projectionFloor();
    for (let y = 0.16; y <= 1; y += 0.01) {
      expect(projectedRadius(y, floor)).toBe(projectedRadius(y, 0.16));
    }
    for (const y of [-1, -0.1, 0, floor]) expect(Number.isFinite(projectedRadius(y, floor))).toBe(true);
  });
});
