import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { describe, expect, it } from 'vitest';
import { checkKitBudget, LANDSCAPE_BUDGET } from '@/app/world/stage/engine/kitWorld';
import { islandSdf } from '@/app/world/stage/engine/sdf';
import { buildLandscape, LANDSCAPE_LAYOUT } from '@/app/world/stage/shaders/landscapeGlb';

const bytes = () =>
  new Uint8Array(
    readFileSync(
      resolve(
        __dirname,
        '../../public/models',
        manifest.assets.landscape.export.file.split('/').pop() as string,
      ),
    ),
  );

describe('landscape kit', () => {
  it('places boulders as instances, merges the rest into culled chunks and fits the budget', async () => {
    const plan = await buildLandscape(bytes());
    expect(checkKitBudget(plan, LANDSCAPE_BUDGET)).toEqual([]);
    expect(plan.instanced.length).toBeGreaterThanOrEqual(2);
    expect(plan.instanced.every((i) => i.piece.startsWith('rock_'))).toBe(true);
    expect(plan.chunks.length).toBeGreaterThan(1);
    expect(plan.chunks.every((c) => c.sphere[3] > 0)).toBe(true);
  });

  it('keeps every boulder and sea stack in the water and off the islands', () => {
    for (const e of LANDSCAPE_LAYOUT.pieces) {
      if (!/^(rock_|sea_stack)/.test(e.piece)) continue;
      expect(islandSdf(e.at[0], e.at[2])).toBeGreaterThan(0.2);
    }
  });
});
