import { describe, expect, it } from 'vitest';
import { COVE_WALL_RADIUS } from '../app/world/stage/engine/sdf';
import { buildCoveCliffRingGeometry } from '../app/world/stage/shaders/archipelago';
import { FALLS, type Lip, lipDrapes, marshLedges } from '../app/world/stage/shaders/marshCliffs';

describe('Bell Marsh cliff dressing', () => {
  const lips: Lip[] = [];
  const wall = buildCoveCliffRingGeometry(undefined, lips);

  it('hangs drapes only on the western wall, above the water and clear of the sailing water', () => {
    const drapes = lipDrapes(lips);
    expect(drapes.length).toBeGreaterThan(10);
    for (const { top } of drapes) {
      expect(top.x).toBeLessThan(0);
      expect(top.y).toBeGreaterThan(3);
      expect(Math.hypot(top.x, top.z)).toBeGreaterThan(COVE_WALL_RADIUS - 1);
    }
  });

  it('leaves the western falls uncovered', () => {
    for (const { top } of lipDrapes(lips)) {
      for (const [bearing, width] of FALLS) {
        expect(Math.abs(top.x * Math.sin(bearing) - top.z * Math.cos(bearing))).toBeGreaterThan(width);
      }
    }
  });

  it('keeps whatever overhangs the water well above the boat', () => {
    const { matrices, drapes, pines } = marshLedges(wall);
    expect(matrices).toHaveLength(8);
    expect(pines.length).toBeGreaterThan(0);
    for (const { top, matrix } of drapes) {
      // The second column is the drape's own length, pointing up from its hem.
      const hem = top.y - Math.hypot(matrix.elements[4], matrix.elements[5], matrix.elements[6]);
      if (Math.hypot(top.x, top.z) < COVE_WALL_RADIUS) expect(hem).toBeGreaterThan(3);
    }
  });
});
