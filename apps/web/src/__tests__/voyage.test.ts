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
  PASSAGE,
  projectWorldPoint,
  SETTINGS_ANCHOR,
  stepBoat,
  TOWN_BUILDINGS,
} from '../app/world/stage/bay';
import { EAST_LANDING, WEST_LANDING } from '../app/world/stage/engine/landings';
import { BAY_ISLANDS, waterDepth } from '../app/world/stage/engine/sdf';

import {
  DRIFT_APPROACH,
  seesMoonJellies,
  seesTideEye,
  surfacing,
  workCycle,
} from '../app/world/stage/engine/voyageLife';

it('keeps the moon jellies in open water south of the pool after dark', () => {
  const { x, z } = DRIFT_APPROACH;
  expect(islandSdf(x, z)).toBeGreaterThan(4);
  expect(seesMoonJellies(x, z, 0)).toBe(true);
  expect(seesMoonJellies(x, z, 0.32)).toBe(false);
  expect(seesMoonJellies(-11, 12, 0)).toBe(false);
});

it('reveals the eye at the southern stop only in twilight', () => {
  for (const light of [0.32, 0.45]) {
    expect(seesTideEye(PASSAGE.x, PASSAGE.z, light)).toBe(true);
    expect(seesTideEye(0, 25, light)).toBe(false);
  }
  for (const light of [0, 1]) expect(seesTideEye(PASSAGE.x, PASSAGE.z, light)).toBe(false);
});

it('leads the spine with a disturbance and shadow, then lets the trench settle', () => {
  const start = surfacing(12, -Infinity, true, false).started;
  expect(surfacing(13, start, true, false)).toMatchObject({ ripple: 1, shadow: 0, rise: 0 });
  expect(surfacing(14, start, true, false).shadow).toBeGreaterThan(0);
  expect(surfacing(17, start, true, false).rise).toBe(1);
  expect(surfacing(40, start, true, false)).toMatchObject({ started: start, ripple: 0, shadow: 0, rise: 0 });
  expect(surfacing(90, start, true, false).started).toBe(90);
  expect(surfacing(0, -Infinity, false, false).rise).toBe(0);
});

it('keeps keeper pulls and paired hammer blows in time', () => {
  expect(workCycle(19).pull).toBeCloseTo(1);
  for (const time of [0.65, 1.45, 4.25]) expect(workCycle(time).stroke).toBeCloseTo(1);
});

describe('Bay at Dusk', () => {
  it.each([SETTINGS_ANCHOR, CONTENT_ANCHOR])(
    'keeps the hull clear of the landing at $x and lets it leave',
    (dock) => {
      const { town, boxes } = dock.x < 0 ? WEST_LANDING : EAST_LANDING;
      // Sample the actual bow, rail, tyre and stern corners independently of the solver's discs.
      const outline = [
        [1.08, 0],
        [0.54, 0.31],
        [0.08, 0.48],
        [-0.45, 0.47],
        [-0.82, 0.3],
      ];
      for (const target of boxes) {
        let boat: BoatState = { ...createBoatState(), ...dock, yaw: Math.PI / 2 };
        let gap = Infinity;
        for (let i = 0; i < 240; i++) {
          const angle = Math.atan2(town.z + target.z - boat.z, town.x + target.x - boat.x);
          boat = stepBoat(
            boat,
            { active: true, dx: Math.cos(angle), dy: Math.sin(angle) },
            null,
            0,
            1 / 60,
            i / 60,
            0,
          );
          const c = Math.cos(boat.yaw),
            s = Math.sin(boat.yaw);
          for (const [along, width] of outline)
            for (const across of [-width, width]) {
              const x = boat.x - town.x + c * along + s * across;
              const z = boat.z - town.z - s * along + c * across;
              for (const b of boxes) {
                const u = (x - b.x) * b.c - (z - b.z) * b.s;
                const v = (x - b.x) * b.s + (z - b.z) * b.c;
                gap = Math.min(gap, Math.max(Math.abs(u) - b.w, Math.abs(v) - b.h));
              }
            }
        }
        expect(gap).toBeGreaterThan(0);
        for (let i = 0; i < 120; i++)
          boat = stepBoat(boat, { active: true, dx: 0, dy: 1 }, null, 0, 1 / 60, i / 60, 0);
        expect(boat.z).toBeGreaterThan(dock.z + 1);
      }
    },
  );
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
