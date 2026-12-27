import { readFileSync } from 'node:fs';
import manifest from '@career-os/assets/manifest.json';
import { uniform } from 'three/tsl';
import { Color, Mesh, Scene, Texture, Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONTENT_ANCHOR, SETTINGS_ANCHOR } from '../bay';
import { readKit } from '../pipelineGlb';
import { createTownBoats, TOWN_BOATS } from '../shaders/boatsGlb';
import { buildLandmarks } from '../shaders/landmarks';
import { createSeaProps } from '../shaders/seaProps';
import { createBoatState, stepBoat } from './boatController';
import { KitCollision } from './collision';
import { registerKitMesh } from './kitCollisionMesh';
import { CONTENT_TOWN, SETTINGS_TOWN } from './sdf';
import { FLOATING_PROPS, SEA_PROPS, SOLID_FLOATS } from './seaPropsLayout';

/**
 * Every shipped model is either solid to the trawler or listed here with the reason it is not. A new
 * asset fails this test until someone decides which it is.
 */
const ASSETS: Record<string, 'solid' | `passable: ${string}`> = {
  bellwatch: 'solid',
  boats: 'solid',
  cannery: 'solid',
  landscape: 'solid',
  lastwatch: 'solid',
  millhaven: 'solid',
  seaprops: 'solid',
  sunken: 'solid',
  fish: 'passable: under water',
  fittings: 'passable: small pieces carried by buoys, bottles and docks',
  leviathan: 'passable: solid only while breaching (engine/breaching.ts)',
  marshkit: 'passable: moss and ledges hanging on rock that is already solid',
  pines: 'passable: stand on rock that is already solid',
  receiving: 'passable: receiving table and fish are inside the already solid wheelhouse dock',
  'receiving-folio': 'passable: attached to receiving table inside the already solid wheelhouse dock',
  reeds: 'passable: reeds bend under a hull',
  trawler: 'passable: the player',
  'wheelhouse-dock': 'solid',
};

const bytes = (id: keyof typeof manifest.assets) => {
  const file = manifest.assets[id].export.file.split('/').pop() as string;
  const b = readFileSync('public/models/' + file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe('solid bodies', () => {
  it('decides for every shipped model whether a hull can pass through it', () => {
    expect(Object.keys(ASSETS).sort()).toEqual(Object.keys(manifest.assets).sort());
  });

  const field = new KitCollision();
  beforeAll(async () => {
    vi.stubGlobal('fetch', async () => new Response(bytes('boats')));
    const boats = await createTownBoats(new Scene(), {
      uLampColor: uniform(new Color()),
      uLampPower: uniform(1),
      uDay: uniform(1),
      uSunDir: uniform(new Vector3(0, 1, 0)),
      uSkyHor: uniform(new Color()),
      brushTex: new Texture(),
      collision: field,
    });
    expect(boats).not.toBeNull();
  });
  afterAll(() => vi.unstubAllGlobals());

  it.each(TOWN_BOATS.map((b) => [b.kind, b.x, b.z]))('stops a hull at the moored %s at %d, %d', (_, x, z) => {
    for (let quarter = 0; quarter < 4; quarter++) {
      const a = (quarter * Math.PI) / 2;
      const [cx, cz] = [Math.cos(a), Math.sin(a)];
      const hull = { x: x + cx * 3, z: z + cz * 3, vx: -cx, vz: -cz };
      for (let step = 0; step < 60; step++) {
        const previous = { x: hull.x, z: hull.z };
        hull.x -= cx * 0.05;
        hull.z -= cz * 0.05;
        field.slide(hull, previous, 0.72);
      }
      expect(Math.hypot(hull.x - x, hull.z - z), `from quarter ${quarter}`).toBeGreaterThan(0.75);
    }
  });

  it('keeps every large floating mark solid', async () => {
    const kit = await readKit(bytes('seaprops'));
    for (const kind of FLOATING_PROPS) {
      let [width, top] = [0, 0];
      for (const p of kit.primitives.filter((p) => p.name === `sp_${kind}`))
        for (let i = 0; i < p.position.length; i += 3) {
          width = Math.max(width, Math.hypot(p.position[i], p.position[i + 2]) * 2);
          top = Math.max(top, p.position[i + 1]);
        }
      expect(top, kind).toBeGreaterThan(0);
      const large = width > 0.5 && top > 0.5 && kind !== 'spar_marker';
      if (large) expect(SOLID_FLOATS[kind], kind).toBeGreaterThan(0.2);
    }
    expect(SEA_PROPS.some((p) => SOLID_FLOATS[p.kind])).toBe(true);
  });

  it('registers contact for the bell buoys when the sea props load', async () => {
    vi.stubGlobal('fetch', async () => new Response(bytes('seaprops')));
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1 }));
    const marks = new KitCollision();
    await createSeaProps(new Scene(), 'seaprops.glb', {
      collision: marks,
      uTime: uniform(0),
      uSwell: uniform(0),
      uDay: uniform(1),
      uLampColor: uniform(new Color()),
      uSunDir: uniform(new Vector3(0, 1, 0)),
      uSkyHor: uniform(new Color()),
      brushTex: new Texture(),
    });
    for (const { kind, x, z } of SEA_PROPS.filter((p) => SOLID_FLOATS[p.kind])) {
      const hull = { x: x + 0.5, z, vx: -1, vz: 0 };
      marks.slide(hull, hull, 0.72);
      expect(hull.x - x, `${kind} at ${x},${z}`).toBeGreaterThan(0.9);
    }
  });

  it('keeps the bow out of a wall, not only the middle of the hull', () => {
    const wall = new KitCollision();
    wall.addEdge({ x: 3, z: -5 }, { x: 3, z: 5 });
    let boat = { ...createBoatState(), x: 0, z: 0, yaw: 0 };
    for (let i = 0; i < 240; i++)
      boat = stepBoat(boat, { active: true, dx: 1, dy: 0 }, null, 0, 1 / 60, i / 60, 0, undefined, [wall]);
    // The trawler reaches about one unit ahead of its centre.
    expect(3 - boat.x).toBeGreaterThan(0.98);
    expect(3 - boat.x).toBeLessThan(1.05);
  });

  it.each([
    ['the start', 'Bellwatch', createBoatState(), SETTINGS_ANCHOR],
    ['the start', 'Millhaven', createBoatState(), CONTENT_ANCHOR],
    ['Bellwatch', 'Millhaven', SETTINGS_ANCHOR, CONTENT_ANCHOR],
    ['Millhaven', 'Bellwatch', CONTENT_ANCHOR, SETTINGS_ANCHOR],
  ])('can still sail from %s to the %s landing', async (_, __, from, to) => {
    const models = await buildLandmarks(
      new Uint8Array(bytes('bellwatch')),
      new Uint8Array(bytes('millhaven')),
    );
    const towns = new KitCollision();
    for (const [town, geometry] of [
      [SETTINGS_TOWN, models.bellwatch.paint],
      [CONTENT_TOWN, models.millhaven.paint],
    ] as const) {
      const mesh = new Mesh(geometry);
      mesh.position.set(town.x, 0, town.z);
      registerKitMesh(towns, mesh);
    }
    for (let quarter = 0; quarter < 4; quarter++) {
      let boat = { ...createBoatState(), x: from.x, z: from.z, yaw: (quarter * Math.PI) / 2 };
      for (let i = 0; i < 3600; i++)
        boat = stepBoat(boat, { active: false, dx: 0, dy: 0 }, to, 0, 1 / 60, i / 60, 0, undefined, [
          towns,
          field,
        ]);
      expect(Math.hypot(boat.x - to.x, boat.z - to.z), `heading ${quarter}`).toBeLessThan(0.6);
    }
  });
});
