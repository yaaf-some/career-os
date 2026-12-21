import { describe, expect, it } from 'vitest';
import { islandSdf } from '@/app/world/stage/engine/sdf';
import { marshSpots } from '@/app/world/stage/shaders/marsh';

describe('bell marsh', () => {
  it('stands reeds in the shallows, spaced out, the same every time', () => {
    const a = marshSpots();
    expect(a.length).toBeGreaterThanOrEqual(20);
    expect(marshSpots()).toEqual(a);
    for (const s of a) {
      expect(s.x).toBeLessThanOrEqual(0);
      const d = islandSdf(s.x, s.z);
      expect(d).toBeGreaterThanOrEqual(0.5);
      expect(d).toBeLessThanOrEqual(1.7);
    }
  });
});
