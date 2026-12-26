import { expect, it } from 'vitest';
import { BAY_ISLANDS, CONTENT_TOWN } from '../app/world/stage/engine/sdf';
import { buildSculptedIslandGeometry } from '../app/world/stage/shaders/archipelago';
import { buildCoveSdfLutData } from '../app/world/stage/shaders/oceanLuts';
import { BEACON, buildWaterfront, buildWaterwheel, WHEEL } from '../app/world/stage/shaders/waterfront';

it('batches each street separately from its two independent lighting circuits', () => {
  for (const west of [true, false]) {
    const street = buildWaterfront(west);
    try {
      for (const geometry of Object.values(street)) {
        expect(geometry.groups).toHaveLength(0);
        const position = geometry.getAttribute('position');
        expect(position.count).toBeGreaterThan(0);
        expect(geometry.getAttribute('aPaint').count).toBe(position.count);
        expect(position.array.every(Number.isFinite)).toBe(true);
      }
      street.windows.computeBoundingBox();
      const top = street.windows.boundingBox?.max.y ?? 0;
      if (west) expect(top).toBeGreaterThan(BEACON[1]);
      else expect(top).toBeLessThan(BEACON[1]);
    } finally {
      for (const geometry of Object.values(street)) geometry.dispose();
    }
  }
});

it('centres the wheel on its axle and lets its paddles reach the tide', () => {
  const wheel = buildWaterwheel();
  try {
    wheel.computeBoundingBox();
    const bounds = wheel.boundingBox;
    if (!bounds) throw new Error('Missing wheel geometry');
    expect(bounds.min.y + bounds.max.y).toBeCloseTo(0);
    expect(WHEEL[1] + bounds.min.y).toBeLessThan(0);
    for (const island of BAY_ISLANDS.filter((i) => i.kind === 'content')) {
      const rock = buildSculptedIslandGeometry(island);
      rock.computeBoundingBox();
      const front = rock.boundingBox?.max.z ?? Infinity;
      rock.dispose();
      expect(front - CONTENT_TOWN.z).toBeLessThan(WHEEL[2] + bounds.min.z);
    }
  } finally {
    wheel.dispose();
  }
});

it('bakes a reproducible SDF LUT with visible-shoreline SDF in the blue channel', () => {
  const data = buildCoveSdfLutData(128);
  expect(buildCoveSdfLutData(128).every((v, i) => v === data[i])).toBe(true);
  // Blue channel stores smooth visible-shoreline SDF (excludes hidden town placeholder disks).
  expect(data.some((v, i) => i % 4 === 2 && v > 0)).toBe(true);
});
