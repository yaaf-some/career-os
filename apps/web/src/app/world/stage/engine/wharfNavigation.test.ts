import { describe, expect, it } from 'vitest';
import { BUOY_SLOTS } from '../bay';
import { DOCK_APPROACH, DOCK_BOAT_POSE, FISHING_BOAT_POSE } from '../dockPose';
import { type BoatState, createBoatState, HULL_ENDS, HULL_RADIUS, stepBoat } from './boatController';
import {
  slideWharf,
  WHARF_BLOCK,
  WHARF_DECK,
  WHARF_HULL_MARGIN,
  wharfClear,
  wharfRoute,
  wharfSegmentClear,
} from './wharfNavigation';
import { DEFAULT_WORLD_TUNING } from './worldConfig';

describe('filled wharf collision', () => {
  it('keeps the berth outside the entire swept hull and rejects inside starts and targets', () => {
    expect(WHARF_HULL_MARGIN).toBeGreaterThanOrEqual(
      Math.max(HULL_RADIUS, ...HULL_ENDS.map(([offset, r]) => Math.abs(offset) + r)),
    );
    expect(wharfClear(DOCK_BOAT_POSE)).toBe(true);
    expect(wharfClear({ x: 0.3, z: 1.5 })).toBe(false);
    expect(wharfSegmentClear({ x: -8, z: 0 }, { x: 8, z: 0 })).toBe(false);
    expect(() => slideWharf({ x: 0, z: 0, vx: 0, vz: 0 }, { x: 0, z: 0 })).toThrow('inside');
  });
  it.each([
    [-6, -1, 1, 0],
    [6, -1, -1, 0],
    [0, -7, 0, 1],
    [0, 4, 0, -1],
    [-6, -7, 1, 1],
    [6, -7, -1, 1],
    [-6, 4, 1, -1],
    [6, 4, -1, -1],
  ])('sweeps each edge and corner under thrust and rotating helm (%d,%d)', (x, z, dx, dz) => {
    let boat = { ...createBoatState(), x, z, yaw: Math.atan2(-dz, dx) };
    for (let i = 0; i < 360; i++) {
      const prev = boat;
      const turn = i < 180 ? 0 : Math.PI / 3;
      boat = stepBoat(
        boat,
        { active: true, dx, dy: dz },
        null,
        turn,
        1 / 60,
        i / 60,
        0,
        undefined,
        [],
        false,
        true,
      );
      expect(wharfClear(boat)).toBe(true);
      expect(wharfSegmentClear(prev, boat)).toBe(true);
    }
  });
  it('can slide along an edge and exit without entering it', () => {
    const previous = { x: WHARF_BLOCK.minX, z: 0 };
    const next = { x: previous.x + 0.1, z: 0.1, vx: 6, vz: 6 };
    slideWharf(next, previous);
    expect(next.x).toBe(previous.x);
    expect(next.z).toBe(0.1);
  });
});

describe('wharf route controller', () => {
  it.each([...BUOY_SLOTS.map(({ x, z }) => [x, z]), [-5.3, -21.9], [5.3, -21.9], [14.5, 10.5]])(
    'sails from berth to %d,%d and back with alignment',
    (x, z) => {
      let boat: BoatState = { ...createBoatState(), ...DOCK_BOAT_POSE };
      const run = (target: { x: number; z: number }, yaw?: number) => {
        const route = wharfRoute(boat, target);
        expect(route).not.toBeNull();
        for (const waypoint of route ?? []) {
          const final = waypoint === target;
          const alignment = final ? yaw : undefined;
          let arrived = false;
          for (let i = 0; i < 7200; i++) {
            const previous = boat;
            boat = stepBoat(
              boat,
              { active: false, dx: 0, dy: 0 },
              waypoint,
              0,
              1 / 60,
              i / 60,
              0,
              undefined,
              [],
              false,
              true,
              alignment,
            );
            expect(wharfSegmentClear(previous, boat)).toBe(true);
            if (
              Math.hypot(boat.x - waypoint.x, boat.z - waypoint.z) <
                (alignment === undefined ? 0.18 : 0.004) &&
              (alignment === undefined ||
                (boat.speed < 0.025 &&
                  Math.abs(Math.atan2(Math.sin(boat.yaw - alignment), Math.cos(boat.yaw - alignment))) <
                    0.004))
            ) {
              arrived = true;
              break;
            }
          }
          expect(arrived, JSON.stringify({ boat, waypoint })).toBe(true);
        }
      };
      run({ x, z });
      run(DOCK_APPROACH);
      run(DOCK_BOAT_POSE, DOCK_BOAT_POSE.yaw);
      expect(Math.hypot(boat.x - DOCK_BOAT_POSE.x, boat.z - DOCK_BOAT_POSE.z)).toBeLessThan(0.004);
    },
  );
});

it('contains the published wharf geometry in the boat clearance band', async () => {
  const { readFileSync } = await import('node:fs');
  const { default: manifest } = await import('@career-os/assets/manifest.json');
  const { readKitPieces } = await import('../pipelineGlb');
  const file = manifest.assets['wheelhouse-dock'].export.file.split('/').pop();
  const bytes = readFileSync(`public/models/${file}`);
  const pieces = await readKitPieces(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  );
  let points = 0;
  for (const name of ['dock_shell', 'dock_station_desk', 'dock_station_haul', 'dock_station_board']) {
    const piece = pieces.get(name);
    if (!piece) throw new Error('missing ' + name);
    for (const part of Object.values(piece.parts)) {
      if (!part) continue;
      for (let i = 0; i < part.index.length; i += 3) {
        let polygon = Array.from({ length: 3 }, (_, j) =>
          Array.from(part.position.subarray(part.index[i + j] * 3, part.index[i + j] * 3 + 3)),
        );
        for (const y of [-0.25, 0.65]) {
          const clipped: number[][] = [];
          for (let j = 0; j < polygon.length; j++) {
            const a = polygon[j],
              b = polygon[(j + 1) % polygon.length];
            const ai = y < 0 ? a[1] >= y : a[1] <= y,
              bi = y < 0 ? b[1] >= y : b[1] <= y;
            if (ai) clipped.push(a);
            if (ai !== bi) {
              const t = (y - a[1]) / (b[1] - a[1]);
              clipped.push(a.map((v, k) => v + t * (b[k] - v)));
            }
          }
          polygon = clipped;
        }
        for (const [x, , z] of polygon) {
          points++;
          expect(x).toBeGreaterThanOrEqual(WHARF_DECK.minX);
          expect(x).toBeLessThanOrEqual(WHARF_DECK.maxX);
          expect(z).toBeGreaterThanOrEqual(WHARF_DECK.minZ);
          expect(z).toBeLessThanOrEqual(WHARF_DECK.maxZ);
        }
      }
    }
  }
  expect(points).toBeGreaterThan(8000);
});

it('does not tunnel at the maximum supported eight-unit helm speed', () => {
  let boat = { ...createBoatState(), x: -7, z: -6, yaw: 0, vx: 8, vz: 8, speed: 8 };
  const tuning = { ...DEFAULT_WORLD_TUNING.boat, topSpeed: 8 };
  for (let i = 0; i < 160; i++) {
    const prev = boat;
    boat = stepBoat(
      boat,
      { active: true, dx: 1, dy: 1 },
      null,
      i < 80 ? 0 : Math.PI * 0.5,
      0.05,
      i * 0.05,
      1,
      tuning,
      [],
      false,
      true,
    );
    expect(wharfClear(boat)).toBe(true);
    expect(wharfSegmentClear(prev, boat)).toBe(true);
  }
});

it('keeps the fishing fairway and all role slots safely separated from the solid wharf', () => {
  expect(wharfClear(FISHING_BOAT_POSE)).toBe(true);
  for (const [i, slot] of BUOY_SLOTS.entries()) {
    expect(wharfClear(slot)).toBe(true);
    expect(Math.hypot(slot.x - DOCK_BOAT_POSE.x, slot.z - DOCK_BOAT_POSE.z)).toBeGreaterThan(3.2);
    for (const other of BUOY_SLOTS.slice(i + 1))
      expect(Math.hypot(slot.x - other.x, slot.z - other.z)).toBeGreaterThanOrEqual(3.2);
  }
});
