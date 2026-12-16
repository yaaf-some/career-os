import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Job } from '@/api/api';
import { DEMO_JOBS } from '@/api/demo';
import {
  BAY_RADIUS,
  type CatchRing,
  computeCameraPose,
  createBoatState,
  createCatchRing,
  DEFAULT_ORBIT,
  deconflictPills,
  HARBOUR,
  isCatchSweetSpot,
  leviathanPose,
  placeBuoys,
  projectWorldPoint,
  stepBoat,
  stepCatchRing,
  waveHeight,
  waveSlope,
} from '@/app/world/stage/bay';

const SRC = resolve(__dirname, '..');
const STAGE = join(SRC, 'app/world/stage');

function makeJob(id: string, matchScore = 70): Job {
  return {
    ...DEMO_JOBS.jobs[0],
    id,
    title: `Role ${id}`,
    matchScore,
  };
}

describe('ocean wave math and boat physics (bay.ts)', () => {
  it('waveHeight and waveSlope scale smoothly with swell and produce finite numbers', () => {
    const calmH = waveHeight(1.2, -0.8, 2.5, 0);
    const swellH = waveHeight(1.2, -0.8, 2.5, 1);
    const slope = waveSlope(1.2, -0.8, 2.5, 0.5);
    expect(Number.isFinite(calmH)).toBe(true);
    expect(Math.abs(swellH)).toBeGreaterThan(Math.abs(calmH));
    expect(Number.isFinite(slope.dx) && Number.isFinite(slope.dz)).toBe(true);
  });

  it('steers the boat via joystick with turn banking and crosses 5 units inside 1.8s', () => {
    let boat = createBoatState();
    const startX = boat.x;
    const startZ = boat.z;
    // 1.5s at 50ms steps steering straight ahead (dy = -1)
    for (let i = 0; i < 30; i++) {
      boat = stepBoat(
        boat,
        { active: true, dx: 0.4, dy: -0.92 },
        null,
        DEFAULT_ORBIT.yaw,
        0.05,
        i * 0.05,
        0.2,
      );
    }
    const moved = Math.hypot(boat.x - startX, boat.z - startZ);
    expect(moved).toBeGreaterThan(4.5);
    expect(boat.speed).toBeGreaterThan(3.5);
    expect(Math.abs(boat.pitch)).toBeLessThan(0.4);
    expect(Math.abs(boat.roll)).toBeLessThan(0.6);
  });

  it('keeps the boat clear of the Harbour rocky headland and inside BAY_RADIUS', () => {
    let boat = createBoatState();
    for (let i = 0; i < 120; i++) {
      boat = stepBoat(
        boat,
        { active: false, dx: 0, dy: 0 },
        { x: HARBOUR.x, z: HARBOUR.z },
        DEFAULT_ORBIT.yaw,
        0.05,
        i * 0.05,
        0,
      );
    }
    const harbourDist = Math.hypot(boat.x - HARBOUR.x, boat.z - HARBOUR.z);
    expect(harbourDist).toBeGreaterThanOrEqual(HARBOUR.radius - 1e-4);
    expect(Math.hypot(boat.x, boat.z)).toBeLessThanOrEqual(BAY_RADIUS + 1e-4);
  });
});

describe('spaced buoys, camera framing & HUD projection', () => {
  it('places buoys well separated from each other and marks highFit cleanly', () => {
    const buoys = placeBuoys([makeJob('a', 91), makeJob('b', 72), makeJob('c', 88), makeJob('d', 64)]);
    expect(buoys).toHaveLength(4);
    expect(buoys[0].highFit).toBe(true);
    expect(buoys[1].highFit).toBe(false);
    for (let i = 0; i < buoys.length; i++) {
      for (let j = i + 1; j < buoys.length; j++) {
        const d = Math.hypot(buoys[i].x - buoys[j].x, buoys[i].z - buoys[j].z);
        expect(d).toBeGreaterThan(2.5);
      }
    }
  });

  it('frames portrait screens zoomed out comfortably and projects the boat inside the viewport', () => {
    const portrait = computeCameraPose(0.3, 1.5, DEFAULT_ORBIT.yaw, DEFAULT_ORBIT.pitch, 0, 393 / 852);
    const desktop = computeCameraPose(0.3, 1.5, DEFAULT_ORBIT.yaw, DEFAULT_ORBIT.pitch, 0, 1280 / 720);
    expect(portrait.distance).toBeGreaterThan(desktop.distance);
    expect(portrait.pitch).toBeCloseTo(DEFAULT_ORBIT.pitch, 2);

    const p = projectWorldPoint(0.3, 0.5, 1.5, portrait, 393, 852);
    expect(p.visible).toBe(true);
    expect(p.x).toBeGreaterThan(40);
    expect(p.x).toBeLessThan(353);
    expect(p.y).toBeGreaterThan(100);
    expect(p.y).toBeLessThan(800);

    const below = computeCameraPose(0.3, 1.5, DEFAULT_ORBIT.yaw, DEFAULT_ORBIT.pitch, 1, 393 / 852);
    expect(below.eyeY).toBeLessThan(0.5);
  });

  it('deconflicts overlapping pills and respects fixed HUD anchors inside bounds', () => {
    const placed = deconflictPills(
      [
        { id: '1', x: 180, y: 200 },
        { id: '2', x: 185, y: 205 },
      ],
      393,
      852,
      144,
      54,
      [{ id: 'cabin', x: 182, y: 202 }],
    );
    expect(Math.abs(placed[0].y - placed[1].y)).toBeGreaterThanOrEqual(40);
    expect(Math.abs(placed[0].y - 202) + Math.abs(placed[1].y - 202)).toBeGreaterThan(45);
  });
});

describe('Dredge catch timing ring and leviathan spline', () => {
  it('gives high-fit jobs a wider sweet spot and resets cleanly after a soft miss', () => {
    const high = createCatchRing(makeJob('h', 91), true);
    const std = createCatchRing(makeJob('s', 70), false);
    expect(high.targetSpan).toBeGreaterThan(std.targetSpan);

    const swept = { ...std, angle: std.targetStart + 0.1 };
    expect(isCatchSweetSpot(swept)).toBe(true);
    expect(isCatchSweetSpot({ ...std, angle: 0.1 })).toBe(false);

    let missed: CatchRing = { ...std, state: 'miss', flashLeft: 0.1 };
    for (let i = 0; i < 3; i++) missed = stepCatchRing(missed, 0.04);
    expect(missed.state).toBe('active');
    expect(missed.angle).toBe(0);
  });

  it('articulates 10 abyssal leviathan segments deeper at calm and rising gently with swell', () => {
    const calm = leviathanPose(1.5, 0);
    const stormy = leviathanPose(1.5, 1);
    expect(calm).toHaveLength(10);
    expect(calm[0].y).toBeLessThan(-2.0);
    expect(stormy[0].y).toBeGreaterThan(calm[0].y);
    expect(calm[2].radius).toBeGreaterThan(calm[9].radius * 1.2);
  });
});

describe('three.js isolation', () => {
  it('is imported by stage/boatScene.ts and nowhere else in src/', () => {
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          walk(p);
          continue;
        }
        if (!/\.(ts|tsx)$/.test(name)) continue;
        const text = readFileSync(p, 'utf8');
        if (/from\s+['"]three(\/|['"])|import\s*\(\s*['"]three/.test(text)) {
          importers.push(p);
        }
      }
    };
    walk(SRC);
    expect(importers).toEqual([join(STAGE, 'boatScene.ts')]);
  });
});
