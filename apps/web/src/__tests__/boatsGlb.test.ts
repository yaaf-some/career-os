import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { islandSdf } from '@/app/world/stage/engine/sdf';
import { BOATS_URL, TOWN_BOATS } from '@/app/world/stage/shaders/boatsGlb';

describe('town boats', () => {
  it('points at a file that ships in public/models', () => {
    expect(existsSync(resolve(__dirname, '../../public', BOATS_URL.slice(1)))).toBe(true);
  });

  it('lies every hull in open water, away from the cliffs and docks', () => {
    expect(TOWN_BOATS.length).toBeGreaterThanOrEqual(5);
    for (const b of TOWN_BOATS)
      expect(islandSdf(b.x, b.z), `${b.kind} at ${b.x},${b.z}`).toBeGreaterThan(0.2);
  });
});
