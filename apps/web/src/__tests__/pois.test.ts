import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { describe, expect, it } from 'vitest';
import { checkKitBudget } from '@/app/world/stage/engine/kitWorld';
import { POI_LANDMARKS, type PoiId } from '@/app/world/stage/engine/pois';
import { islandSdf } from '@/app/world/stage/engine/sdf';
import { checkPoiClearance, checkPoiSeating } from '@/app/world/stage/shaders/landmarkClearance';
import { OUTPOST_LAYOUT } from '@/app/world/stage/shaders/outpostGlb';
import { buildPoi, POI_KITS, POI_LAYOUTS, type PoiKitPrefix } from '@/app/world/stage/shaders/poiGlb';

const glb = (prefix: PoiKitPrefix) => {
  const assetId = POI_KITS[prefix];
  const file = manifest.assets[assetId].export.file.split('/').pop() as string;
  return new Uint8Array(readFileSync(resolve(__dirname, '../../public/models', file)));
};

const ALL_BYTES: Record<PoiKitPrefix, Uint8Array> = {
  bw: glb('bw'),
  mh: glb('mh'),
  lw: glb('lw'),
  ss: glb('ss'),
  ls: glb('ls'),
  cn: glb('cn'),
};

describe('kit-built archipelago POIs', () => {
  it('build from kit pieces and fit the iPhone town budget', async () => {
    for (const landmark of POI_LANDMARKS) {
      const built = await buildPoi(landmark.id as PoiId, ALL_BYTES);
      expect(checkKitBudget(built.plan), landmark.id).toEqual([]);
      expect(built.problems, landmark.id).toEqual([]);
      expect(built.plan.chunks.length, `${landmark.id} chunk count`).toBe(1);
      expect(built.plan.instanced.length, `${landmark.id} instanced types`).toBe(0);
      expect(Object.keys(built.plan.chunks[0].parts).length, `${landmark.id} draws`).toBeLessThanOrEqual(2);
      const prefixes = new Set(POI_LAYOUTS[landmark.id].pieces.map((e) => e.piece.split(':')[0]));
      expect([...prefixes].every((k) => landmark.kits.includes(k as PoiKitPrefix))).toBe(true);
    }
  });

  it('sit in empty parts of the bay, clear of all procedural islands, outer cliffs, and outposts', () => {
    const outpostCenters = [
      { name: "Netters' Camp", x: -21.4, z: 5.0 },
      { name: 'Drift Jetty', x: 16.3, z: 21.4 },
    ];
    for (const landmark of POI_LANDMARKS) {
      expect(OUTPOST_LAYOUT.pieces.length).toBeGreaterThan(0);
      for (const other of outpostCenters) {
        expect(
          Math.hypot(landmark.x - other.x, landmark.z - other.z),
          `${landmark.id} vs ${other.name}`,
        ).toBeGreaterThan(14);
      }
      for (const e of POI_LAYOUTS[landmark.id].pieces) {
        expect(
          islandSdf(e.at[0], e.at[2]),
          `${landmark.id} ${e.piece} at (${e.at[0]}, ${e.at[2]})`,
        ).toBeGreaterThan(4);
      }
    }
  });

  it('have zero bounding-box clipping against any rendered BAY_ISLANDS terrain mesh', async () => {
    expect(await checkPoiClearance(ALL_BYTES)).toEqual([]);
  });

  it('seat foundations into the waterline and keep deck-supported buildings level with no floating', async () => {
    expect(await checkPoiSeating(ALL_BYTES)).toEqual([]);
  });
});
