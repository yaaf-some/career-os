import { expect, it } from 'vitest';
import { BAY_ISLANDS, CONTENT_TOWN } from '../app/world/stage/engine/sdf';
import { buildSculptedIslandGeometry } from '../app/world/stage/shaders/archipelago';
import { buildCoveSdfLutData } from '../app/world/stage/shaders/oceanLuts';
import { BEACON, buildWaterfront, buildWaterwheel, WHEEL } from '../app/world/stage/shaders/waterfront';

import { bellwatchHeights, deckGear, millhavenSlip } from '../app/world/stage/shaders/workingHarbour';

it('keeps showcase fittings batched, finite and clear of the turning wheel', () => {
  const yard = millhavenSlip();
  const gear = deckGear();
  const heights = bellwatchHeights();
  for (const g of [yard, gear, heights.wood, heights.lights]) {
    const p = g.getAttribute('position');
    expect(p.array.every(Number.isFinite)).toBe(true);
    expect(g.getAttribute('aPaint').count).toBe(p.count);
    expect(g.groups).toHaveLength(0);
    if (g === yard) {
      for (let i = 0; i < p.count; i++) {
        if (
          Math.abs(p.getZ(i) - WHEEL[2]) < 0.24 &&
          Math.hypot(p.getX(i) - WHEEL[0], p.getY(i) - WHEEL[1]) < 1.04
        )
          throw new Error('Slipway intrudes into wheel');
      }
    }
    g.dispose();
  }
});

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

it('bakes reproducible shallow rocks on both shelves without marking the abyss', () => {
  const data = buildCoveSdfLutData(128);
  const rocks = data.filter((_, i) => i % 4 === 2);
  expect(buildCoveSdfLutData(128).every((v, i) => v === data[i])).toBe(true);
  expect(rocks.some((v, i) => v > 0 && i % 128 < 64)).toBe(true);
  expect(rocks.some((v, i) => v > 0 && i % 128 >= 64)).toBe(true);
  expect(rocks.slice(128 * 64).every((v) => v === 0)).toBe(true);
});
