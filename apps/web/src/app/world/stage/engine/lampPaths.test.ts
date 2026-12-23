import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { Mesh, MeshBasicNodeMaterial, Scene } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { collectLampEmitters } from '../shaders/lampReflections';
import { buildLandmarks } from '../shaders/landmarks';
import {
  buildLampColumns,
  LAMP_PLACES,
  LAMPS_PER_PLACE,
  lampNight,
  litColumns,
  withOpenings,
} from './lampPaths';
import { BAY_ISLANDS, CONTENT_TOWN, SETTINGS_TOWN } from './sdf';

const MODELS = resolve(__dirname, '../../../../../public/models');
const glb = (id: 'bellwatch' | 'millhaven') =>
  new Uint8Array(readFileSync(resolve(MODELS, manifest.assets[id].export.file.split('/').pop() as string)));

describe('lamp light on the water', () => {
  it('lays columns from the windows the two towns really have', async () => {
    const towns = await buildLandmarks(glb('bellwatch'), glb('millhaven'));
    const glass = new MeshBasicNodeMaterial();
    const scene = new Scene();
    for (const [model, site] of [
      [towns.bellwatch, SETTINGS_TOWN],
      [towns.millhaven, CONTENT_TOWN],
    ] as const) {
      const mesh = new Mesh(model.glow ?? undefined, glass);
      mesh.position.set(site.x, 0, site.z);
      scene.add(mesh);
    }
    const places = buildLampColumns(collectLampEmitters(scene, new Set([glass])));
    for (const id of ['bellwatch', 'millhaven']) {
      const columns = places[LAMP_PLACES.findIndex((p) => p.id === id)];
      expect(columns.length).toBeGreaterThan(2);
      expect(litColumns(columns, 0, 0).columns.length).toBeLessThanOrEqual(LAMPS_PER_PLACE);
      for (const c of columns) expect(Math.hypot(c.outX, c.outZ)).toBeCloseTo(1);
    }
  });

  it('has a place for each of the five, and gives a lit window there a path', () => {
    expect(LAMP_PLACES.map((p) => p.id)).toEqual([
      'last-watch',
      'sunken-sun',
      'bell-marsh',
      'bellwatch',
      'millhaven',
    ]);
    const places = buildLampColumns(LAMP_PLACES.map((p) => ({ x: p.x + 1, y: 1, z: p.z + 1, area: 0.1 })));
    expect(places.map((c) => c.length)).toEqual([1, 1, 1, 1, 1]);
    const sun = BAY_ISLANDS.find((i) => i.id === 'stack-e');
    // The path clears the rock under the village before it fades.
    expect(places[1][0].length).toBeGreaterThan((sun?.radius ?? 0) - Math.SQRT2);
  });

  it('draws only the few columns that face the camera', () => {
    const column = (x: number, outZ: number) => ({ x, z: 0, length: 3, gain: 1, outX: 0, outZ });
    const row = Array.from({ length: 8 }, (_, i) => column(i, i < 7 ? 1 : -1));
    const front = litColumns(row, 3, 20);
    expect(front.columns).toHaveLength(LAMPS_PER_PLACE);
    expect(front.columns.every((c) => c.outZ === 1)).toBe(true);
    for (const c of front.columns)
      expect(Math.hypot(c.x - front.x, c.z - front.z) + c.length).toBeLessThanOrEqual(front.radius);
    expect(litColumns(row, 3, -20).columns).toHaveLength(1);
  });

  it('is gone by day and full from dusk to dawn', () => {
    expect(lampNight(0)).toBe(1);
    expect(lampNight(0.4)).toBe(1);
    expect(lampNight(0.75)).toBe(0);
    expect(lampNight(1)).toBe(0);
  });

  it('adds the lit shed openings only where the place has a lamp', () => {
    const yard = LAMP_PLACES.find((p) => p.id === 'millhaven');
    expect(withOpenings([])).toEqual([]);
    const lamp = { x: yard?.x ?? 0, y: 1, z: yard?.z ?? 0, area: 0.02 };
    expect(withOpenings([lamp])).toEqual([lamp, ...(yard?.openings ?? [])]);
  });
});
