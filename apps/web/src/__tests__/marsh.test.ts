import { describe, expect, it } from 'vitest';
import { islandSdf } from '@/app/world/stage/engine/sdf';
import { marshSpots } from '@/app/world/stage/shaders/marsh';
import { MARSH_ZONE } from '@/app/world/stage/shaders/marshZone';

describe('bell marsh', () => {
  it('stands reeds in the shallows, spaced out, the same every time', () => {
    const a = marshSpots();
    expect(a.length).toBeGreaterThanOrEqual(20);
    expect(marshSpots()).toEqual(a);
    for (const s of a) {
      expect(s.x).toBeLessThanOrEqual(0);
      const d = islandSdf(s.x, s.z);
      expect(d).toBeGreaterThanOrEqual(0.35);
      expect(d).toBeLessThanOrEqual(4.2);
    }
  });

  it('crowds the thicket into the Bell Marsh zone', () => {
    const inside = marshSpots().filter(
      (s) => Math.hypot(s.x - MARSH_ZONE.x, s.z - MARSH_ZONE.z) <= MARSH_ZONE.outer,
    );
    expect(inside.length).toBeGreaterThanOrEqual(50);
  });
});
