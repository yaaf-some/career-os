import { describe, expect, it } from 'vitest';
import { createBoatState, HULL_RADIUS, stepBoat } from '../app/world/stage/engine/boatController';
import { BREAKER_Z, COVE_WALL_RADIUS, islandSdf, MOUTH_WIDTH } from '../app/world/stage/engine/sdf';
import { buildCoveCliffRingGeometry } from '../app/world/stage/shaders/archipelago';

describe('enclosing cove cliffs', () => {
  it('places the inward-facing waterline on the SDF shoreline', () => {
    const geometry = buildCoveCliffRingGeometry();
    try {
      const positions = geometry.getAttribute('position');
      const normals = geometry.getAttribute('normal');
      let shoreVertices = 0;
      let westReach = 0;
      let eastReach = 0;
      for (let i = 0; i < positions.count; i++) {
        if (positions.getY(i) !== 0) continue;
        const x = positions.getX(i);
        const z = positions.getZ(i);
        // The western ridge overlaps the rim to make Bellwatch part of the coast.
        if (x < -22 && z < -29) {
          expect(islandSdf(x, z)).toBeLessThan(0.0001);
          continue;
        }
        expect(islandSdf(x, z)).toBeCloseTo(0, 4);
        if (z > COVE_WALL_RADIUS) {
          expect(Math.abs(x)).toBeCloseTo(MOUTH_WIDTH, 4);
          if (x < 0) westReach = Math.max(westReach, z);
          else eastReach = Math.max(eastReach, z);
        }
        expect(normals.getX(i) * x + normals.getZ(i) * z).toBeLessThan(0);
        shoreVertices++;
      }
      expect(shoreVertices).toBeGreaterThan(0);
      expect(Math.min(westReach, eastReach)).toBeGreaterThan(BREAKER_Z);
    } finally {
      geometry.dispose();
    }
  });

  it.each([0, Math.PI / 3, Math.PI, -Math.PI / 2])(
    'lets the boat reach hull clearance at angle %f and slides along the wall',
    (angle) => {
      const nx = Math.cos(angle);
      const nz = Math.sin(angle);
      const reach = COVE_WALL_RADIUS - 1.5;
      const state = { ...createBoatState(), x: reach * nx, z: reach * nz, vx: 4 * nx, vz: 4 * nz };
      const target = { x: COVE_WALL_RADIUS * 2 * nx - 8 * nz, z: COVE_WALL_RADIUS * 2 * nz + 8 * nx };
      let boat = state;
      for (let i = 0; i < 12; i++) {
        boat = stepBoat(boat, { active: false, dx: 0, dy: 0 }, target, 0, 0.05, i * 0.05, 0);
      }
      expect(islandSdf(boat.x, boat.z)).toBeCloseTo(HULL_RADIUS, 4);
      expect(boat.x * boat.vx + boat.z * boat.vz).toBeCloseTo(0, 3);
      expect(-nz * boat.vx + nx * boat.vz).toBeGreaterThan(0.1);
    },
  );
});
