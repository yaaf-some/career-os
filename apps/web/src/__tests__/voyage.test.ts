import { describe, expect, it } from 'vitest';
import {
  BAY_RADIUS,
  BOAT_START,
  type BoatState,
  CONTENT_ANCHOR,
  computeCameraPose,
  createBoatState,
  DEFAULT_ORBIT,
  HULL_RADIUS,
  islandSdf,
  projectWorldPoint,
  SETTINGS_ANCHOR,
  stepBoat,
  TOWN_BUILDINGS,
} from '../app/world/stage/bay';
import { BAY_ISLANDS, waterDepth } from '../app/world/stage/engine/sdf';

describe('Bay at Dusk', () => {
  it('brakes through zero into weaker reverse thrust with the bow steady', () => {
    let boat = { ...createBoatState(), yaw: 0, vx: 3, speed: 3 };
    const reverse = { active: true, dx: -1, dy: 0 };
    boat = stepBoat(boat, reverse, null, 0, 1 / 60, 0, 0);
    expect(boat.vx).toBeGreaterThan(2);
    for (let i = 1; i < 150; i++) boat = stepBoat(boat, reverse, null, 0, 1 / 60, i / 60, 0);
    expect(boat.vx).toBeLessThan(-1);
    expect(boat.speed).toBeLessThan(1.6);
    expect(boat.yaw).toBeCloseTo(0);
  });

  it('settles at the Bellwatch berth after a short approach', () => {
    let boat: BoatState = { ...createBoatState(), x: SETTINGS_ANCHOR.x, z: SETTINGS_ANCHOR.z + 6 };
    for (let i = 0; i < 900; i++) {
      boat = stepBoat(boat, { active: false, dx: 0, dy: 0 }, SETTINGS_ANCHOR, 0, 1 / 60, i / 60, 0);
    }
    expect(Math.hypot(boat.x - SETTINGS_ANCHOR.x, boat.z - SETTINGS_ANCHOR.z)).toBeLessThan(0.16);
    expect(boat.speed).toBe(0);
  });

  it.each([SETTINGS_ANCHOR, CONTENT_ANCHOR])('sails out and back from $x without a false shelf', (dock) => {
    let boat: BoatState = { ...createBoatState(), ...dock };
    let previous = 0;
    const far = { x: dock.x, z: 42 };
    for (const target of [far, dock]) {
      let steps = 0;
      while (Math.hypot(boat.x - target.x, boat.z - target.z) > 0.2 && steps < 1500) {
        boat = stepBoat(boat, { active: false, dx: 0, dy: 0 }, target, 0, 1 / 60, steps / 60, 0);
        const { deep, abyss } = waterDepth(boat.x, boat.z);
        expect(islandSdf(boat.x, boat.z)).toBeGreaterThan(HULL_RADIUS);
        expect((deep + abyss - previous) * (target === far ? 1 : -1)).toBeGreaterThanOrEqual(0);
        previous = deep + abyss;
        steps++;
      }
      expect(steps).toBeLessThan(1500);
      expect(previous).toBe(target === far ? 2 : 0);
    }
  });

  it.each([
    [393, 852],
    [390, 844],
    [412, 915],
    [1024, 1366],
    [1366, 1024],
    [1440, 900],
  ])('frames both destinations at %i × %i', (w, h) => {
    const pose = computeCameraPose(BOAT_START.x, BOAT_START.z, DEFAULT_ORBIT.yaw, DEFAULT_ORBIT.pitch, w / h);
    for (const b of TOWN_BUILDINGS) {
      const point = projectWorldPoint(b.x, b.y, b.z, pose, w, h);
      expect(point.visible).toBe(true);
      expect(point.x).toBeGreaterThan(0);
      expect(point.x).toBeLessThan(w);
      expect(point.y).toBeGreaterThan(0);
      expect(point.y).toBeLessThan(h);
    }
    expect(projectWorldPoint(BOAT_START.x, 0.3, BOAT_START.z, pose, w, h).y).toBeGreaterThan(h * 0.55);
  });

  it.each([-15, 0, 15])('turns sustained full throttle back at the visible southern breaker at x=%i', (x) => {
    let boat = { ...createBoatState(), x, z: 42 };
    let peak = boat.z;
    expect(islandSdf(x, 55)).toBeGreaterThan(HULL_RADIUS);
    for (let i = 0; i < 480; i++) {
      boat = stepBoat(boat, { active: true, dx: 0, dy: 1 }, null, 0, 1 / 60, i / 60, 0);
      peak = Math.max(peak, boat.z);
      if (peak > 50 && boat.z < 44) break;
    }
    expect(peak).toBeGreaterThan(50);
    expect(peak).toBeLessThan(53);
    expect(boat.z).toBeLessThan(44);
  });

  it('preserves the requested pitch when an island is between the camera and hull', () => {
    for (const island of BAY_ISLANDS) {
      const z = island.z - island.radius - HULL_RADIUS;
      const pose = computeCameraPose(island.x, z, 0, 0.22, 0.46);
      expect(pose.pitch).toBeCloseTo(0.22);
    }
  });

  it('keeps the boat in frame through full turns at the perimeter', () => {
    for (let angle = 0; angle < Math.PI * 2; angle += 0.05) {
      for (const yaw of [-Math.PI, -Math.PI / 2, 0, Math.PI / 2, Math.PI, 2 * Math.PI]) {
        const pose = computeCameraPose(
          BAY_RADIUS * Math.cos(angle),
          BAY_RADIUS * Math.sin(angle),
          yaw,
          0.16,
          0.46,
        );
        expect(pose.yaw).toBe(yaw);
        expect(pose.pitch).toBeCloseTo(0.16);
        expect(projectWorldPoint(pose.targetX, 0.3, pose.targetZ, pose, 393, 852).visible).toBe(true);
      }
    }
  });
});
