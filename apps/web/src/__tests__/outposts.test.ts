import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { describe, expect, it } from 'vitest';
import { islandSdf } from '@/app/world/stage/engine/sdf';
import { buildOutposts, OUTPOST_LAYOUT } from '@/app/world/stage/shaders/outpostGlb';

const glb = (id: 'bellwatch' | 'millhaven' | 'landscape') =>
  new Uint8Array(
    readFileSync(
      resolve(__dirname, '../../public/models', manifest.assets[id].export.file.split('/').pop() as string),
    ),
  );

describe('outposts', () => {
  it('are built from existing kit pieces alone and stay small', async () => {
    const plan = await buildOutposts({ bw: glb('bellwatch'), mh: glb('millhaven'), ls: glb('landscape') });
    expect(OUTPOST_LAYOUT.pieces.length).toBeGreaterThan(15);
    expect(new Set(OUTPOST_LAYOUT.pieces.map((e) => e.piece.split(':')[0]))).toEqual(
      new Set(['bw', 'mh', 'ls']),
    );
    expect(plan.triangles).toBeLessThan(8_000);
    expect(plan.chunks.length).toBe(1);
  });

  it('stand in the shallows, clear of the islands', () => {
    for (const e of OUTPOST_LAYOUT.pieces) {
      if (e.piece.startsWith('bw:stilts')) expect(islandSdf(e.at[0], e.at[2])).toBeGreaterThan(0.4);
    }
  });
});
