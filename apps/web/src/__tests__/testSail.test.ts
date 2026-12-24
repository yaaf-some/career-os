/** The `?testsail` Broken Coast marker-buoy test sail (S9-03). */
import { describe, expect, it } from 'vitest';
import {
  computeCameraPose,
  createBoatState,
  DEFAULT_ORBIT,
  DEFAULT_WORLD_TUNING,
  stepBoat,
} from '@/app/world/stage/bay';
import {
  allTestSailPairs,
  compassArrow,
  compassBearing,
  createTestSailState,
  formatSailDuration,
  formatTestSailReport,
  getTestSailMarker,
  stepTestSail,
  TEST_SAIL_ARRIVAL_RADIUS,
  TEST_SAIL_MARKERS,
  type TestSailState,
  testSailDistance,
  testSailPlannedSeconds,
} from '@/app/world/testSail';

const DT = 1 / 60;
const TOP_SPEED = DEFAULT_WORLD_TUNING.boat.topSpeed;

function driveBetween(
  fromId: (typeof TEST_SAIL_MARKERS)[number]['id'],
  toId: (typeof TEST_SAIL_MARKERS)[number]['id'],
) {
  const from = getTestSailMarker(fromId);
  const to = getTestSailMarker(toId);
  let boat = {
    ...createBoatState(),
    x: from.x,
    z: from.z,
    yaw: Math.atan2(-(to.z - from.z), to.x - from.x),
    vx: 0,
    vz: 0,
    speed: 0,
  };
  let sail: TestSailState = { ...createTestSailState(), lastMarkerId: from.id, targetId: to.id };
  let t = 0;

  // Cap at 3x planned time so a bug fails fast instead of hanging.
  const limit = testSailPlannedSeconds(from, to, TOP_SPEED) * 3 + 10;
  while (t < limit && sail.completed.length === 0) {
    t += DT;
    boat = stepBoat(
      boat,
      { active: false, dx: 0, dy: 0 },
      { x: to.x, z: to.z },
      DEFAULT_ORBIT.yaw,
      DT,
      t,
      0,
      DEFAULT_WORLD_TUNING.boat,
      [],
      true,
    );
    sail = stepTestSail(sail, boat.x, boat.z, t, TOP_SPEED).state;
  }

  return { boat, sail, elapsed: t };
}

describe('Broken Coast test sail markers and crossings (S9-03)', () => {
  it('places six distinct markers centered on Wheelhouse with ordinary legs 30-75 s and longest ~2 min', () => {
    expect(TEST_SAIL_MARKERS).toHaveLength(6);
    const hub = getTestSailMarker('wheelhouse');
    expect(hub.x).toBe(0);
    expect(hub.z).toBe(0);

    // Every spoke from the Wheelhouse hub is an ordinary 30-75 s crossing at today's boat speed.
    for (const m of TEST_SAIL_MARKERS) {
      if (m.id === 'wheelhouse') continue;
      const sec = testSailPlannedSeconds(hub, m, TOP_SPEED);
      expect(sec, `Wheelhouse -> ${m.name}`).toBeGreaterThanOrEqual(30);
      expect(sec, `Wheelhouse -> ${m.name}`).toBeLessThanOrEqual(75);
    }

    // Coastal neighbours stay in the ordinary 30-75 s window.
    const ordinary: Array<
      [(typeof TEST_SAIL_MARKERS)[number]['id'], (typeof TEST_SAIL_MARKERS)[number]['id']]
    > = [
      ['bell-marsh', 'millhaven'],
      ['bellwatch', 'millhaven'],
      ['bellwatch', 'last-watch'],
      ['millhaven', 'sunken-sun'],
      ['sunken-sun', 'bell-marsh'],
      ['last-watch', 'sunken-sun'],
    ];
    for (const [a, b] of ordinary) {
      const sec = testSailPlannedSeconds(getTestSailMarker(a), getTestSailMarker(b), TOP_SPEED);
      expect(sec, `${a} -> ${b}`).toBeGreaterThanOrEqual(30);
      expect(sec, `${a} -> ${b}`).toBeLessThanOrEqual(75);
    }

    // Longest crossing (Last Watch <-> Bell Marsh) is about 2 minutes.
    const pairs = allTestSailPairs(TOP_SPEED);
    const longest = pairs.reduce((best, cur) => (cur.plannedSec > best.plannedSec ? cur : best));
    expect(new Set([longest.from.id, longest.to.id])).toEqual(new Set(['last-watch', 'bell-marsh']));
    expect(longest.plannedSec).toBeGreaterThanOrEqual(110);
    expect(longest.plannedSec).toBeLessThanOrEqual(130);
  });

  it('drives the boat between every pair of buoys in empty water within 10% of the planned time', () => {
    const results: Array<{ pair: string; planned: number; actual: number; pct: number }> = [];

    for (const from of TEST_SAIL_MARKERS) {
      for (const to of TEST_SAIL_MARKERS) {
        if (from.id === to.id) continue;
        const { boat, sail } = driveBetween(from.id, to.id);
        expect(sail.completed, `${from.name} -> ${to.name} did not arrive`).toHaveLength(1);

        const leg = sail.completed[0];
        if (!leg) throw new Error('missing completed leg');
        const planned = testSailPlannedSeconds(from, to, TOP_SPEED);
        const pct = Math.abs(leg.elapsedSec - planned) / planned;
        expect(Math.hypot(boat.x - to.x, boat.z - to.z)).toBeLessThanOrEqual(TEST_SAIL_ARRIVAL_RADIUS);
        expect(
          pct,
          `${from.name} -> ${to.name}: actual ${leg.elapsedSec.toFixed(1)}s vs planned ${planned.toFixed(1)}s`,
        ).toBeLessThanOrEqual(0.1);
        results.push({
          pair: `${from.name} -> ${to.name}`,
          planned,
          actual: leg.elapsedSec,
          pct: pct * 100,
        });
      }
    }

    expect(results).toHaveLength(TEST_SAIL_MARKERS.length * (TEST_SAIL_MARKERS.length - 1));
  });

  it('keeps the camera at full boom distance outside the cove wall in open-sea mode', () => {
    const farMarker = getTestSailMarker('bell-marsh');
    // Cove wall clamping moved out of computeCameraPose into mesh-based clearCamera (#707);
    // open-sea mode still skips town framing and keeps full boom distance beyond the cove wall.
    const coveCam = computeCameraPose(farMarker.x, farMarker.z, 0, DEFAULT_ORBIT.pitch, 390 / 844, 1, false);
    const seaCam = computeCameraPose(farMarker.x, farMarker.z, 0, DEFAULT_ORBIT.pitch, 390 / 844, 1, true);
    expect(seaCam.distance).toBeGreaterThan(12);
    expect(seaCam.distance).toBe(coveCam.distance);
  });

  it('starts the clock when leaving a marker, resets if returning, and formats a copyable report', () => {
    let sail = createTestSailState();
    const hub = getTestSailMarker('wheelhouse');
    const mill = getTestSailMarker('millhaven');

    // Still inside Wheelhouse arrival ring.
    expect(stepTestSail(sail, hub.x + 1, hub.z, 5).changed).toBe(false);

    // Leave Wheelhouse -> active leg starts at t = 10.
    const left = stepTestSail(sail, hub.x + 5, hub.z, 10);
    expect(left.changed).toBe(true);
    expect(left.state.activeLeg).toEqual({ fromId: 'wheelhouse', startedAt: 10 });

    // Return to Wheelhouse before reaching another marker -> leg resets.
    const back = stepTestSail(left.state, hub.x, hub.z, 14);
    expect(back.changed).toBe(true);
    expect(back.state.activeLeg).toBeNull();

    // Depart again at t = 20, arrive at Millhaven at t = 60.
    sail = stepTestSail(back.state, hub.x + 6, hub.z, 20).state;
    const arrived = stepTestSail(sail, mill.x, mill.z, 60);
    expect(arrived.changed).toBe(true);
    expect(arrived.state.lastMarkerId).toBe('millhaven');
    expect(arrived.state.completed).toHaveLength(1);
    expect(arrived.state.completed[0]?.elapsedSec).toBe(40);
    expect(arrived.state.completed[0]?.distance).toBeCloseTo(testSailDistance(hub, mill), 5);

    const report = formatTestSailReport(arrived.state.completed, TOP_SPEED);
    expect(report).toContain('Wheelhouse -> Millhaven: 40.0 s');
    expect(formatSailDuration(38.6)).toBe('39 s');
    expect(formatSailDuration(118.3)).toBe('1:58');
    expect(formatSailDuration(72.4, true)).toBe('1:12.4');
    expect(compassBearing(0, 0, 0, -50)).toBe('N');
    expect(compassBearing(0, 0, 50, 0)).toBe('E');
    expect(compassArrow(0, -10)).toBe('↑');
    expect(compassArrow(10, 10)).toBe('↘');
  });
});
