import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { describe, expect, it } from 'vitest';
import { checkKitBudget, LANDSCAPE_BUDGET } from '@/app/world/stage/engine/kitWorld';
import { BAY_ISLANDS, islandSdf } from '@/app/world/stage/engine/sdf';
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
  it('places boulders and small pines as instances, merges the rest into culled chunks and fits the budget', async () => {
    const plan = await buildLandscape(bytes());
    expect(checkKitBudget(plan, LANDSCAPE_BUDGET)).toEqual([]);
    expect(plan.instanced.length).toBeGreaterThanOrEqual(3);
    expect(plan.instanced.every((i) => /^(rock_|pine_)/.test(i.piece))).toBe(true);
    expect(plan.chunks.length).toBeGreaterThan(1);
    expect(plan.chunks.every((c) => c.sphere[3] > 0)).toBe(true);
    expect(plan.lodTriangles).toBeLessThan(plan.triangles);
    for (const [name, info] of Object.entries(plan.perPiece)) {
      expect(info.triangles, `${name} triangle cap`).toBeLessThanOrEqual(600);
    }
    for (const required of [
      'cliff_face_a',
      'cliff_face_b',
      'cliff_corner',
      'beach_strip',
      'pine_small',
      'pine_tall',
    ]) {
      expect(plan.perPiece[required]?.count ?? 0, `${required} placed`).toBeGreaterThan(0);
    }
  });

  it('keeps every boulder and sea stack in the water and off the islands', () => {
    for (const e of LANDSCAPE_LAYOUT.pieces) {
      if (!/^(rock_|sea_stack)/.test(e.piece)) continue;
      expect(islandSdf(e.at[0], e.at[2])).toBeGreaterThan(0.2);
    }
  });

  it('keeps landscape placements off Last Watch (bell-rise) and Sunken Sun (stack-e)', () => {
    const reserved = BAY_ISLANDS.filter((i) => i.id === 'bell-rise' || i.id === 'stack-e');
    for (const e of LANDSCAPE_LAYOUT.pieces) {
      for (const isl of reserved) {
        const dist = Math.hypot(e.at[0] - isl.x, e.at[2] - isl.z);
        expect(dist, `${e.piece} at (${e.at[0]}, ${e.at[2]}) near ${isl.id}`).toBeGreaterThan(isl.radius);
      }
    }
  });
});
