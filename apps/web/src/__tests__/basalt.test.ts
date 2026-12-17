import { expect, it } from 'vitest';
import { COVE_WALL_RADIUS } from '../app/world/stage/engine/sdf';
import { buildCoveCliffRingGeometry } from '../app/world/stage/shaders/archipelago';

it('keeps the layered wall and hanging moss clear of the sailing area', () => {
  const pines: [number, number, number, number][] = [];
  const wall = buildCoveCliffRingGeometry(pines);
  try {
    const positions = wall.getAttribute('position');
    const moss = wall.getAttribute('aMoss');
    expect(moss.count).toBe(positions.count);
    expect(positions.count / 3).toBeLessThanOrEqual(17000);
    let nearest = Infinity;
    let farthest = 0;
    let mossyVertices = 0;
    let west = 0;
    let east = 0;
    for (let i = 0; i < positions.count; i++) {
      if (positions.getY(i) <= 0) continue;
      const radius = Math.hypot(positions.getX(i), positions.getZ(i));
      // Compare the exposed formations flanking the falls, excluding the
      // receding cliff and the distant skyline behind them.
      const bearing = positions.getX(i) / radius;
      if (positions.getZ(i) < 0 && radius < COVE_WALL_RADIUS + 3) {
        if (bearing > -0.38 && bearing < -0.18) west = Math.max(west, positions.getY(i));
        if (bearing > 0.18 && bearing < 0.38) east = Math.max(east, positions.getY(i));
      }
      nearest = Math.min(nearest, radius);
      farthest = Math.max(farthest, radius);
      if (moss.getX(i) > 0.5) mossyVertices++;
    }
    expect(nearest).toBeGreaterThan(COVE_WALL_RADIUS);
    expect(farthest).toBeGreaterThan(80);
    expect(mossyVertices).toBeGreaterThan(0);
    expect(east).toBeGreaterThan(0);
    expect(west - east).toBeGreaterThan(5);
    expect(pines.length).toBeGreaterThan(0);
    expect(pines.length).toBeLessThanOrEqual(500);
  } finally {
    wall.dispose();
  }
});
