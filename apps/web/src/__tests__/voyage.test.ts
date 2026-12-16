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
import { COVE_WALL_RADIUS, waterDepth } from '../app/world/stage/engine/sdf';

describe('Bay at Dusk', () => {
  it.each([SETTINGS_ANCHOR, CONTENT_ANCHOR])('sails out and back from $x without a false shelf', (dock) => {
    let boat: BoatState = { ...createBoatState(), ...dock };
    let previous = 0;
    const far = { x: dock.x, z: 50 };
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

  it('keeps the orbit inside the rock around the full perimeter', () => {
    for (let angle = 0; angle < Math.PI * 2; angle += 0.05) {
      for (const yaw of [-0.85, 0, 0.65]) {
        const pose = computeCameraPose(
          BAY_RADIUS * Math.cos(angle),
          BAY_RADIUS * Math.sin(angle),
          yaw,
          0.16,
          0.46,
        );
        expect(Math.hypot(pose.eyeX, pose.eyeZ)).toBeLessThan(COVE_WALL_RADIUS);
      }
    }
  });
});
