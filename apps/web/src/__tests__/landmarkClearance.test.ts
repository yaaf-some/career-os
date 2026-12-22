import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { expect, it } from 'vitest';
import {
  checkLandmarkClearance,
  quayHeights,
  villagePaths,
} from '@/app/world/stage/shaders/landmarkClearance';

function bytes(id: 'lastwatch' | 'sunken' | 'bellwatch') {
  const file = manifest.assets[id].export.file.split('/').pop() as string;
  return new Uint8Array(readFileSync(resolve(__dirname, '../../public/models', file)));
}

it('keeps occupied buildings clear of the rendered rock faces at both levels of detail', async () => {
  expect(
    await checkLandmarkClearance({
      lastwatch: bytes('lastwatch'),
      sunken: bytes('sunken'),
      bellwatch: bytes('bellwatch'),
    }),
  ).toEqual([]);
});

it.each([false, true])(
  'joins the waterfront quay, seven front doors and the belfry at distant=%s',
  async (distant) => {
    const { doors, paths } = await villagePaths(bytes('sunken'), distant);
    expect(doors).toHaveLength(10);
    expect(paths).toHaveLength(20);
    // Follow adjoining endpoints, allowing only the overlap of the paving at a bend.
    const seen = new Set([paths[0]]);
    for (const current of seen) {
      for (const next of paths) {
        if (
          [current.start, current.end].some(
            (p) => p.distanceTo(next.start) < 0.05 || p.distanceTo(next.end) < 0.05,
          )
        )
          seen.add(next);
      }
    }
    expect(seen.size).toBe(paths.length);
    // Check the actual height along each inclined lane at the threshold.
    for (const door of doors) {
      const served = paths.some(({ start, end, halfWidth }) => {
        const run = end.clone().sub(start);
        const t = Math.max(0, Math.min(1, door.clone().sub(start).dot(run) / run.lengthSq()));
        const nearest = start.clone().addScaledVector(run, t);
        return (
          Math.abs(nearest.y - door.y) < 0.04 &&
          Math.hypot(nearest.x - door.x, nearest.z - door.z) <= halfWidth
        );
      });
      expect(served, door.toArray().join(',')).toBe(true);
    }
  },
);

it('stands the quay in the water with its deck just above it', async () => {
  const runs = await quayHeights(bytes('sunken'));
  expect(runs).toHaveLength(3);
  for (const { foot, deck } of runs) {
    expect(foot).toBeLessThan(-0.2);
    expect(deck).toBeGreaterThan(0.2);
    expect(deck).toBeLessThan(0.6);
  }
});
