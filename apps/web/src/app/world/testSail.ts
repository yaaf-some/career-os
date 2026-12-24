/**
 * The `?testsail` mode (S9-03): marker buoys in empty water placed at the planned Broken Coast
 * distances from `docs/design/notes-menus/data.js` (`viewBox 100 x 130`), centered on the
 * Wheelhouse at `(0, 0)`. At today's boat speed (`3.6` world units/sec), ordinary crossings run
 * 37 to 73 seconds and the longest end-to-end leg (`Last Watch` <-> `Bell Marsh`) is ~1:58.
 *
 * Pure TypeScript — zero `three` imports.
 */
import { DEFAULT_WORLD_TUNING } from './stage/engine/worldConfig';

export type TestSailMarkerId =
  'wheelhouse' | 'last-watch' | 'bellwatch' | 'millhaven' | 'sunken-sun' | 'bell-marsh';

export type TestSailMarker = {
  id: TestSailMarkerId;
  name: string;
  /** World X (east positive), scaled from the Broken Coast map with Wheelhouse at `0`. */
  x: number;
  /** World Z (south positive), scaled from the Broken Coast map with Wheelhouse at `0`. */
  z: number;
  /** Marker tint hex for buoy band and beacon lamp. */
  color: number;
  home?: boolean;
};

/** World units per Broken Coast SVG map unit (`100 x 130`). */
export const BROKEN_COAST_SCALE = 4;

/** Wheelhouse origin on the Broken Coast SVG map (`docs/design/notes-menus/data.js`). */
const MAP_ORIGIN = { x: 48, y: 56 } as const;

const place = (
  id: TestSailMarkerId,
  name: string,
  mapX: number,
  mapY: number,
  color: number,
  home = false,
): TestSailMarker => ({
  id,
  name,
  x: (mapX - MAP_ORIGIN.x) * BROKEN_COAST_SCALE,
  z: (mapY - MAP_ORIGIN.y) * BROKEN_COAST_SCALE,
  color,
  ...(home ? { home: true } : {}),
});

/** Six Broken Coast markers in empty water (Wheelhouse hub at `(0, 0)`). */
export const TEST_SAIL_MARKERS: readonly TestSailMarker[] = [
  place('wheelhouse', 'Wheelhouse', 48, 56, 0xf3a73c, true),
  place('last-watch', 'Last Watch', 70, 12, 0xe8d9b8),
  place('bellwatch', 'Bellwatch', 19, 29, 0x8cc8c0),
  place('millhaven', 'Millhaven', 19, 75, 0x8caed0),
  place('sunken-sun', 'Sunken Sun', 77, 77, 0xe08256),
  place('bell-marsh', 'Bell Marsh', 24, 108, 0x98b878),
] as const;

/** Boat starts right beside the Wheelhouse marker (still inside its arrival ring), facing north. */
export const TEST_SAIL_START = {
  x: -2.2,
  z: 1.0,
  yaw: Math.PI / 2,
} as const;

/** Safe offset beside any marker buoy so the boat sits clear of the buoy hull when jumping to it. */
export const TEST_SAIL_BERTH_OFFSET = { x: -2.2, z: 1.0 } as const;

/** Distance from a marker center that counts as arriving (matches `CAST_RANGE`). */
export const TEST_SAIL_ARRIVAL_RADIUS = 3.2;

export function getTestSailMarker(id: TestSailMarkerId): TestSailMarker {
  return TEST_SAIL_MARKERS.find((m) => m.id === id) ?? TEST_SAIL_MARKERS[0];
}

export function testSailDistance(
  a: Pick<TestSailMarker, 'x' | 'z'>,
  b: Pick<TestSailMarker, 'x' | 'z'>,
): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

export function testSailPlannedSeconds(
  a: Pick<TestSailMarker, 'x' | 'z'>,
  b: Pick<TestSailMarker, 'x' | 'z'>,
  topSpeed = DEFAULT_WORLD_TUNING.boat.topSpeed,
): number {
  return testSailDistance(a, b) / Math.max(0.1, topSpeed);
}

/** Formats seconds for compact buoy tags (`39 s`, `1:58`) or live stopwatch (`0:12.4`). */
export function formatSailDuration(seconds: number, tenths = false): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (safe < 60 && !tenths) {
    return `${Math.round(safe)} s`;
  }
  if (tenths) {
    const mins = Math.floor(safe / 60);
    const rem = safe - mins * 60;
    return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
  }
  const total = Math.round(safe);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** Compass bearing from `(fromX, fromZ)` toward `(toX, toZ)` (`-z` is north, `+x` is east). */
export function compassBearing(fromX: number, fromZ: number, toX: number, toZ: number): string {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  if (Math.hypot(dx, dz) < 0.01) return '•';
  // 0 deg = north (0, -1), clockwise to east (1, 0) = 90 deg.
  const deg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
  return CARDINALS[Math.round(deg / 45) % 8] ?? 'N';
}

/** Directional arrow glyph pointing from `(fromX, fromZ)` toward `(toX, toZ)` on screen. */
const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'] as const;
export function compassArrow(dx: number, dy: number): string {
  if (Math.hypot(dx, dy) < 0.01) return '•';
  const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  return ARROWS[Math.round(deg / 45) % 8] ?? '↑';
}

export type CompletedCrossing = {
  fromId: TestSailMarkerId;
  toId: TestSailMarkerId;
  distance: number;
  plannedSec: number;
  elapsedSec: number;
};

export type ActiveLeg = {
  fromId: TestSailMarkerId;
  startedAt: number;
};

export type TestSailState = {
  lastMarkerId: TestSailMarkerId;
  targetId: TestSailMarkerId | null;
  activeLeg: ActiveLeg | null;
  completed: CompletedCrossing[];
};

export function createTestSailState(): TestSailState {
  return {
    lastMarkerId: 'wheelhouse',
    targetId: null,
    activeLeg: null,
    completed: [],
  };
}

/** Advances the crossing stopwatch from the boat's current position and elapsed seconds. */
export function stepTestSail(
  state: TestSailState,
  boatX: number,
  boatZ: number,
  elapsedSec: number,
  topSpeed = DEFAULT_WORLD_TUNING.boat.topSpeed,
): { state: TestSailState; changed: boolean } {
  const origin = getTestSailMarker(state.lastMarkerId);
  const distFromOrigin = Math.hypot(boatX - origin.x, boatZ - origin.z);

  // Leaving the origin marker's arrival ring starts the crossing clock.
  if (!state.activeLeg && distFromOrigin > TEST_SAIL_ARRIVAL_RADIUS) {
    return {
      state: { ...state, activeLeg: { fromId: state.lastMarkerId, startedAt: elapsedSec } },
      changed: true,
    };
  }

  // Returning to the origin marker before reaching another marker resets the leg cleanly.
  if (state.activeLeg && distFromOrigin <= TEST_SAIL_ARRIVAL_RADIUS) {
    return {
      state: { ...state, activeLeg: null },
      changed: true,
    };
  }

  // Entering any other marker's arrival ring finishes the crossing and logs the real time.
  const legNow = state.activeLeg;
  if (legNow) {
    const reached = TEST_SAIL_MARKERS.find(
      (m) => m.id !== legNow.fromId && Math.hypot(boatX - m.x, boatZ - m.z) <= TEST_SAIL_ARRIVAL_RADIUS,
    );
    if (reached) {
      const from = getTestSailMarker(legNow.fromId);
      const leg: CompletedCrossing = {
        fromId: from.id,
        toId: reached.id,
        distance: testSailDistance(from, reached),
        plannedSec: testSailPlannedSeconds(from, reached, topSpeed),
        elapsedSec: Math.max(0, elapsedSec - legNow.startedAt),
      };
      return {
        state: {
          lastMarkerId: reached.id,
          targetId: state.targetId === reached.id ? null : state.targetId,
          activeLeg: null,
          completed: [leg, ...state.completed].slice(0, 30),
        },
        changed: true,
      };
    }
  }

  return { state, changed: false };
}

/** Plain text summary for the Copy button. */
export function formatTestSailReport(
  completed: readonly CompletedCrossing[],
  topSpeed = DEFAULT_WORLD_TUNING.boat.topSpeed,
): string {
  const header = `WaterLine Broken Coast test sail (boat speed ${topSpeed.toFixed(1)} u/s)`;
  if (completed.length === 0) {
    return `${header}\nNo crossings recorded yet.`;
  }
  const lines = completed.map((leg) => {
    const from = getTestSailMarker(leg.fromId).name;
    const to = getTestSailMarker(leg.toId).name;
    const diffPct = leg.plannedSec > 0 ? ((leg.elapsedSec - leg.plannedSec) / leg.plannedSec) * 100 : 0;
    const sign = diffPct >= 0 ? '+' : '';
    return `${from} -> ${to}: ${leg.elapsedSec.toFixed(1)} s (planned ${leg.plannedSec.toFixed(1)} s, ${sign}${diffPct.toFixed(1)}%, ${leg.distance.toFixed(0)} u)`;
  });
  return [header, ...lines].join('\n');
}

/** All 15 unordered marker pairs with their straight-line distance and planned crossing time. */
export function allTestSailPairs(topSpeed = DEFAULT_WORLD_TUNING.boat.topSpeed) {
  const pairs: Array<{
    from: TestSailMarker;
    to: TestSailMarker;
    distance: number;
    plannedSec: number;
  }> = [];
  for (let i = 0; i < TEST_SAIL_MARKERS.length; i++) {
    const from = TEST_SAIL_MARKERS[i];
    if (!from) continue;
    for (let j = i + 1; j < TEST_SAIL_MARKERS.length; j++) {
      const to = TEST_SAIL_MARKERS[j];
      if (!to) continue;
      pairs.push({
        from,
        to,
        distance: testSailDistance(from, to),
        plannedSec: testSailPlannedSeconds(from, to, topSpeed),
      });
    }
  }
  return pairs;
}
