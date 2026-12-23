import { readFileSync } from 'node:fs';
import manifest from '@career-os/assets/manifest.json';
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { buildLandmarks } from '../shaders/landmarks';
import { createBoatState, HULL_RADIUS, stepBoat } from './boatController';
import { surfacedBody } from './breaching';
import { KitCollision } from './collision';
import { registerKitMesh } from './kitCollisionMesh';
import { BAY_ISLANDS, CONTENT_TOWN, SETTINGS_TOWN } from './sdf';

describe('kit contact', () => {
  it('stops at the exposed eastern island shore under sustained thrust', () => {
    const island = BAY_ISLANDS.find((site) => site.id === 'stack-e');
    if (!island) throw new Error('missing eastern island');
    let boat = { ...createBoatState(), x: island.x - island.radius - 4, z: island.z, yaw: 0 };
    for (let i = 0; i < 240; i++) {
      boat = stepBoat(boat, { active: true, dx: 1, dy: 0 }, null, 0, 1 / 60, i / 60, 0);
      expect(boat.x).toBeLessThanOrEqual(island.x - island.radius - HULL_RADIUS + 0.001);
    }
    expect(boat.x).toBeCloseTo(island.x - island.radius - HULL_RADIUS);
  });

  it('keeps a boat-width approach into both town docking zones', async () => {
    const bytes = (town: 'bellwatch' | 'millhaven') =>
      new Uint8Array(readFileSync('public/models/' + manifest.assets[town].export.file.split('/').pop()));
    const models = await buildLandmarks(bytes('bellwatch'), bytes('millhaven'));
    for (const [town, geometry] of [
      [SETTINGS_TOWN, models.bellwatch.paint],
      [CONTENT_TOWN, models.millhaven.paint],
    ] as const) {
      const mesh = new Mesh(geometry);
      mesh.position.set(town.x, 0, town.z);
      const field = new KitCollision();
      registerKitMesh(field, mesh);
      // Sail from the fairway to the chart anchor, two units off the dock face.
      for (let step = 0; step <= 50; step++) {
        const offset = 7 - step / 10;
        const hull = { x: town.dockX, z: town.dockZ + offset, vx: 0, vz: -2 };
        field.slide(hull, { x: hull.x, z: hull.z + 0.1 }, 0.72);
        expect(hull.x).toBeCloseTo(town.dockX);
        expect(hull.z).toBeCloseTo(town.dockZ + offset);
      }
    }
  });

  it('lets a hull slide the whole length of the Millhaven front while pushing in', async () => {
    const bytes = (town: 'bellwatch' | 'millhaven') =>
      new Uint8Array(readFileSync('public/models/' + manifest.assets[town].export.file.split('/').pop()));
    const models = await buildLandmarks(bytes('bellwatch'), bytes('millhaven'));
    const mesh = new Mesh(models.millhaven.paint);
    mesh.position.set(CONTENT_TOWN.x, 0, CONTENT_TOWN.z);
    const field = new KitCollision();
    registerKitMesh(field, mesh);
    // Head straight in at several places, then hold sideways: the hull must run on past either end.
    for (const offset of [-1.5, 0, 1.5, 3, 4.5, 7, 9]) {
      for (const way of [-1, 1]) {
        let boat = { ...createBoatState(), x: CONTENT_TOWN.dockX + offset, z: CONTENT_TOWN.dockZ + 5 };
        const sail = (dx: number, dy: number, ticks: number) => {
          for (let i = 0; i < ticks; i++)
            boat = stepBoat(boat, { active: true, dx, dy }, null, 0, 1 / 60, i / 60, 0, undefined, [field]);
        };
        sail(0, -1, 180);
        sail(way, 0, 420);
        const local = boat.x - CONTENT_TOWN.x;
        expect(way < 0 ? local : -local, `from ${offset} heading ${way}`).toBeLessThan(way < 0 ? -7.5 : -9);
      }
    }
  });

  it('takes the transformed near mesh of each instance and ignores raised spans', () => {
    const field = new KitCollision();
    const group = new Group();
    group.position.set(8, 0, -5);
    group.rotation.y = Math.PI / 2;
    const mesh = new InstancedMesh(new BoxGeometry(1, 2, 4), undefined, 2);
    mesh.setMatrixAt(0, new Matrix4().makeTranslation(3, 0, 0));
    mesh.setMatrixAt(1, new Matrix4().makeTranslation(3, 4, 6));
    group.add(mesh);
    registerKitMesh(field, group);
    const hull = { x: 10.6, z: -8, vx: -3, vz: 0 };
    field.slide(hull, { x: 10.75, z: -8 }, 0.72);
    expect(hull.x).toBeCloseTo(10.72);
    expect(hull.vx).toBe(0);
    hull.x = 16.6;
    field.slide(hull, hull, 0.72);
    expect(hull.x).toBe(16.6);
    mesh.geometry.dispose();
  });

  it('only blocks the leviathan where the rendered spine reaches hull depth', () => {
    const segments = [{ x: 4, y: -2.45, z: 10, yaw: 0, radius: 0.5 }];
    const hull = { x: 4, z: 11.4, vx: 0, vz: -2 };
    surfacedBody(segments, 0, 0).slide(hull, hull, 0.72);
    expect(hull.vz).toBe(-2);
    surfacedBody(segments, 0, 1).slide(hull, hull, 0.72);
    expect(hull.z).toBeCloseTo(11.495);
    expect(hull.vz).toBe(0);
  });

  it('slides along a pier and preserves outward velocity', () => {
    const field = new KitCollision();
    field.addEdge({ x: 0, z: -6 }, { x: 0, z: 6 });
    const hull = { x: 0.6, z: 3.1, vx: -2, vz: 1 };
    field.slide(hull, { x: 0.72, z: 3 }, 0.72);
    expect(hull).toEqual({ x: 0.72, z: 3.1, vx: 0, vz: 1 });
    hull.vx = 2;
    field.slide(hull, hull, 0.72);
    expect(hull.vx).toBe(2);
  });

  it('leaves water between separate berth piles open', () => {
    const field = new KitCollision();
    for (const x of [-1, 1]) field.addEdge({ x, z: -3 }, { x, z: 3 });
    const hull = { x: 0, z: 0, vx: 0, vz: 2 };
    field.slide(hull, { x: 0, z: -0.1 }, 0.72);
    expect(hull).toEqual({ x: 0, z: 0, vx: 0, vz: 2 });
  });
});
