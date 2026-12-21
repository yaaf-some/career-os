import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { describe, expect, it } from 'vitest';
import { BOTTLE_SLOTS, BUOY_SLOTS, CONTENT_ANCHOR, SETTINGS_ANCHOR } from '@/app/world/stage/bay';
import { BOAT_START } from '@/app/world/stage/engine/boatController';
import { COVE_WALL_RADIUS, islandSdf } from '@/app/world/stage/engine/sdf';
import {
  FLOATING_PROPS,
  isRock,
  SEA_PROP_KINDS,
  SEA_PROPS,
  seaPropBob,
} from '@/app/world/stage/engine/seaPropsLayout';
import { readKit } from '@/app/world/stage/pipelineGlb';
import { bakeSeaProps } from '@/app/world/stage/shaders/seaProps';

const glbPath = resolve(
  __dirname,
  '../../public/models',
  manifest.assets.seaprops.export.file.split('/').pop() ?? '',
);
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

describe('sea props layout', () => {
  it('keeps floating marks in open water and rocks against the shore', () => {
    for (const p of SEA_PROPS) {
      const sdf = islandSdf(p.x, p.z);
      if (isRock(p.kind)) {
        expect(sdf, `${p.kind} at ${p.x},${p.z}`).toBeGreaterThan(-1);
        expect(sdf, `${p.kind} at ${p.x},${p.z}`).toBeLessThan(2);
      } else if (p.kind !== 'mooring_dolphin') {
        expect(sdf, `${p.kind} at ${p.x},${p.z}`).toBeGreaterThan(1.2);
      }
      expect(Math.hypot(p.x, p.z)).toBeLessThan(COVE_WALL_RADIUS - 4);
    }
  });

  it('leaves room around the boat start, the job buoys, the bottles and both berths', () => {
    const keepClear = [BOAT_START, ...BUOY_SLOTS, ...BOTTLE_SLOTS];
    for (const p of SEA_PROPS) {
      for (const k of keepClear) expect(dist(p, k), `${p.kind} at ${p.x},${p.z}`).toBeGreaterThan(2);
      for (const berth of [SETTINGS_ANCHOR, CONTENT_ANCHOR]) {
        expect(dist(p, berth), `${p.kind} at ${p.x},${p.z}`).toBeGreaterThan(1.8);
      }
    }
  });

  it('lets only floating props ride the swell', () => {
    for (const p of SEA_PROPS) {
      const bob = seaPropBob(p);
      if (FLOATING_PROPS.has(p.kind)) expect(bob).toBeGreaterThan(0);
      else expect(bob).toBe(0);
    }
  });
});

describe('sea props kit GLB', () => {
  it('holds every kind and bakes the whole bay into one small mesh', async () => {
    const buf = readFileSync(glbPath);
    const kit = await readKit(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
    );
    const names = kit.primitives.map((p) => p.name.replace(/^sp_/, ''));
    for (const kind of SEA_PROP_KINDS) expect(names).toContain(kind);
    expect(kit.image?.mimeType).toBe('image/webp');

    // Lamp glass arrives on its own material and turns into the glow mask.
    expect(kit.primitives.some((p) => p.material === 'seaprops_lamp')).toBe(true);
    const baked = bakeSeaProps(kit);
    expect(baked.glow.some((g) => g === 1)).toBe(true);
    expect(baked.glow.filter((g) => g === 1).length).toBeLessThan(baked.glow.length / 10);
    expect(baked.triangles).toBeGreaterThan(1000);
    // One draw for the whole kit; stay well inside a phone's budget.
    expect(baked.triangles).toBeLessThan(10_000);
    expect(baked.index.length % 3).toBe(0);
    expect(Math.max(...baked.index)).toBeLessThan(baked.position.length / 3);
    for (const v of baked.position) expect(Number.isFinite(v)).toBe(true);
    // Every prop stands near sea level: nothing floats off or sinks out of sight.
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < baked.position.length; i += 3) {
      minY = Math.min(minY, baked.position[i]);
      maxY = Math.max(maxY, baked.position[i]);
    }
    expect(minY).toBeGreaterThan(-2);
    expect(maxY).toBeLessThan(4);
  });
});
