// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildFittings,
  FITTINGS_URL,
  type FittingTargets,
  fitOut,
  loadFittings,
} from '@/app/world/stage/shaders/fittingsGlb';

const shipped = () => new Uint8Array(readFileSync(resolve(__dirname, '../../public', FITTINGS_URL.slice(1))));

type Stand = { geometry: { type: string }; material: unknown; children: Stand[] };

/** A mesh as `fitOut` sees one, still wearing a primitive. Three stays inside `stage/`. */
function stand(type: string) {
  const children: Stand[] = [];
  const vector = { y: 0, set: () => {} };
  return {
    geometry: { type },
    material: null,
    children,
    position: vector,
    rotation: vector,
    add: (child: Stand) => children.push(child),
  };
}

const types = (o: Stand | ReturnType<typeof stand>): string[] => [
  ...(o.geometry ? [o.geometry.type] : []),
  ...o.children.flatMap(types),
];

describe('harbour fittings', () => {
  it('leaves no primitive on the buoy lamps, bottles or dock milestones', async () => {
    const buoy = { group: stand(''), beacon: stand('SphereGeometry') };
    const bottle = { cork: stand('CylinderGeometry'), note: stand('CylinderGeometry') };
    const dock = {
      crate: stand('CylinderGeometry'),
      lantern: stand('OctahedronGeometry'),
      mast: stand('CylinderGeometry'),
      pennant: stand('ConeGeometry'),
    };
    const boatPennant = stand('ConeGeometry');
    const targets = { buoys: [buoy], lampHeight: 0.8, bottles: [bottle], dock, boatPennant };

    fitOut(await buildFittings(shipped()), targets as unknown as FittingTargets, {} as never, {} as never);

    const dressed = [buoy.beacon, ...buoy.group.children, bottle.cork, bottle.note, ...Object.values(dock)];
    const found = [...dressed, boatPennant].flatMap(types);
    expect(buoy.group.children).toHaveLength(1); // the lamp's collar and hood
    expect(dock.lantern.children).toHaveLength(1); // the hurricane lamp's frame
    expect(found.filter((t) => t !== 'BufferGeometry')).toEqual([]);
  });

  it('resolves null when the kit cannot be fetched, so the primitives stay', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await loadFittings()).toBeNull();
    expect(warn).toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is applied by the scene to every one of those objects', () => {
    const scene = readFileSync(resolve(__dirname, '../app/world/stage/boatScene.ts'), 'utf8');
    for (const target of [
      'buoys: buoyPool',
      'bottlePool.map',
      'dock: arch.dockFittings',
      'boatPennant: pennant',
    ])
      expect(scene).toContain(target);
  });
});
