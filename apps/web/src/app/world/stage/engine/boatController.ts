import type { CoastMotionResolver } from '../../content/expandedCoast';
import { BREAKER_Z, COVE_WALL_RADIUS, islandGradient, islandSdf, MOUTH_WIDTH } from './sdf';
import { waveHeight } from './swells';
import { slideWharf } from './wharfNavigation';
import { type BoatTuning, DEFAULT_WORLD_TUNING } from './worldConfig';

/**
 * Decoupled 2D planar boat kinematics + 2D Island SDF shoreline sliding + 3-point visual slope
 * tracking (`ADR-049`). Zero Wasm rigid-body overhead and zero sinking/twitching bugs.
 *
 * Pure TypeScript — zero `three` imports.
 */

export const HULL_RADIUS = 0.72;
/** Maximum radial position of the hull center on the enclosing shoreline. */
export const BAY_RADIUS = COVE_WALL_RADIUS - HULL_RADIUS;
/** The trawler is longer than its beam, so against solid things the bow and stern are probed too:
 * `[distance ahead of the centre, radius]`, matching the model's two ends. */
export const HULL_ENDS: readonly (readonly [number, number])[] = [
  [0.55, 0.45],
  [-0.45, 0.45],
];

export const BOAT_START = {
  x: 0.3,
  z: 1.5,
  yaw: -0.35,
} as const;

export type BoatState = {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  roll: number;
  bank: number;
  speed: number;
  returning?: boolean;
};

export type JoystickInput = {
  active: boolean;
  /** Screen-horizontal axis `-1..1` (right positive). */
  dx: number;
  /** Screen-vertical axis `-1..1` (down positive on screen -> forward away from camera is negative). */
  dy: number;
};

export function createBoatState(): BoatState {
  return {
    x: BOAT_START.x,
    z: BOAT_START.z,
    vx: 0,
    vz: 0,
    yaw: BOAT_START.yaw,
    pitch: 0,
    roll: 0,
    bank: 0,
    speed: 0,
  };
}

/** Shortest signed angle difference in `[-PI, PI]`. */
function angleDiff(target: number, current: number): number {
  let d = (target - current) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Samples the 3 hull points (bow, sternPort, sternStarboard) for wave slope tracking. */
function sampleThreeHullPoints(x: number, z: number, yaw: number, t: number, swell: number, amplitude = 1) {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const hBow = waveHeight(x + cosY * 0.68, z - sinY * 0.68, t, swell, amplitude);
  const hSternPort = waveHeight(
    x - cosY * 0.58 - sinY * 0.32,
    z + sinY * 0.58 - cosY * 0.32,
    t,
    swell,
    amplitude,
  );
  const hSternStbd = waveHeight(
    x - cosY * 0.58 + sinY * 0.32,
    z + sinY * 0.58 + cosY * 0.32,
    t,
    swell,
    amplitude,
  );
  return { hBow, hSternPort, hSternStbd };
}

/** How far the hull origin sits below the average water under it (the trawler's draft above its origin). */
export const BOAT_WATERLINE_OFFSET = -0.11;

/** Direct 3-point average water elevation under the hull + freeboard offset (zero vertical spring lag). */
export function boatWaterHeight(
  boat: Pick<BoatState, 'x' | 'z' | 'yaw'>,
  t: number,
  swell: number,
  amplitude = 1,
): number {
  const { hBow, hSternPort, hSternStbd } = sampleThreeHullPoints(
    boat.x,
    boat.z,
    boat.yaw,
    t,
    swell,
    amplitude,
  );
  return (hBow + hSternPort + hSternStbd) / 3 + BOAT_WATERLINE_OFFSET;
}

/** At a fixed dock berth, derive heave and tilt from the same three wave samples. */
export function dockBoatWaterPose(
  boat: Pick<BoatState, 'x' | 'z' | 'yaw'>,
  t: number,
  swell: number,
  amplitude: number,
) {
  const { hBow, hSternPort, hSternStbd } = sampleThreeHullPoints(
    boat.x,
    boat.z,
    boat.yaw,
    t,
    swell,
    amplitude,
  );
  return {
    y: (hBow + hSternPort + hSternStbd) / 3 + BOAT_WATERLINE_OFFSET,
    pitch: Math.atan2(hBow - (hSternPort + hSternStbd) * 0.5, 1.26),
    roll: Math.atan2(hSternPort - hSternStbd, 0.64),
  };
}

/** Advances planar boat velocity, SDF shoreline sliding, and damped 3-point visual pitch/roll. */
export function stepBoat(
  state: BoatState,
  joy: JoystickInput,
  autoTarget: { x: number; z: number } | null,
  camYaw: number,
  dt: number,
  t: number,
  swell: number,
  tuning: BoatTuning = DEFAULT_WORLD_TUNING.boat,
  fields: readonly import('./collision').KitCollision[] = [],
  openSea = false,
  wharfSolid = false,
  arrivalYaw?: number,
  coastMotion?: CoastMotionResolver,
): BoatState {
  // The internal authored-coast resolver owns all planar contact for its domain.
  // Legacy kit/wharf fields and empty-test-sail semantics must not silently mix with it.
  if (coastMotion && (openSea || wharfSolid || fields.length))
    throw Error('incompatible coast motion fields');
  const legacyCove = !openSea && !coastMotion;
  const clampDt = Math.min(0.05, Math.max(0, dt));
  let wantVx = 0;
  let wantVz = 0;
  let wantMove = false;

  if (joy.active) {
    const mag = Math.min(1, Math.hypot(joy.dx, joy.dy));
    if (mag > 0.08) {
      wantMove = true;
      const sx = joy.dx / mag;
      const sz = joy.dy / mag;
      const cy = Math.cos(camYaw);
      const sy = Math.sin(camYaw);
      const wx = sx * cy + sz * sy;
      const wz = -sx * sy + sz * cy;
      const topSpeed = tuning.topSpeed * mag;
      wantVx = wx * topSpeed;
      wantVz = wz * topSpeed;
    }
  } else if (autoTarget) {
    const dx = autoTarget.x - state.x;
    const dz = autoTarget.z - state.z;
    const dist = Math.hypot(dx, dz);
    if (dist > (arrivalYaw === undefined ? 0.16 : 0.002)) {
      wantMove = true;
      // Keep the approach overdamped so release inside the arrival radius
      // leaves less than one arrival radius of coasting distance.
      const topSpeed = Math.min(
        arrivalYaw === undefined ? tuning.topSpeed : 0.65,
        dist * Math.min(tuning.accel / 4, tuning.drag),
      );
      wantVx = (dx / dist) * topSpeed;
      wantVz = (dz / dist) * topSpeed;
    } else if (arrivalYaw !== undefined) {
      wantMove = true;
    }
  }

  let { x, z, vx, vz, yaw, pitch, roll, bank } = state;

  // A shoreward surge takes the helm as the crest arrives. Preserve lateral
  // steering and let a returning vessel ride the current back into the bay.
  const returning =
    legacyCove && Math.abs(x) < MOUTH_WIDTH + 1 && z >= BREAKER_Z - (state.returning ? 12 : 5);
  if (returning) {
    wantVz = -Math.max(3.6, tuning.topSpeed);
    wantMove = true;
  }

  if (wantMove) {
    const wantYaw =
      arrivalYaw !== undefined && autoTarget && Math.hypot(autoTarget.x - x, autoTarget.z - z) < 0.3
        ? arrivalYaw
        : Math.atan2(-wantVz, wantVx);
    const bearing = angleDiff(wantYaw, yaw);
    const manual = joy.active && !returning;
    const reverse = manual && Math.abs(bearing) > Math.PI * 0.78;
    const diff = reverse ? angleDiff(wantYaw + Math.PI, yaw) : bearing;
    const speedFactor = 0.55 + 0.45 * Math.min(1, Math.hypot(vx, vz) / Math.max(0.5, tuning.topSpeed));
    const turn = diff * Math.min(1, clampDt * tuning.turnRate * speedFactor);
    yaw += turn;
    const targetBank = Math.max(-0.24, Math.min(0.24, diff * tuning.bankAmount));
    bank += (targetBank - bank) * Math.min(1, clampDt * 6);
    if (manual) {
      const thrust = Math.hypot(wantVx, wantVz) * (reverse ? -0.42 : 1);
      wantVx = Math.cos(yaw) * thrust;
      wantVz = -Math.sin(yaw) * thrust;
    }
    const accel = 1 - Math.exp(-clampDt * (returning ? 4 : tuning.accel));
    vx += (wantVx - vx) * accel;
    vz += (wantVz - vz) * accel;
  } else {
    const drag = Math.exp(-clampDt * tuning.drag);
    vx *= drag;
    vz *= drag;
    if (Math.hypot(vx, vz) < 0.025) vx = vz = 0;
    bank *= Math.exp(-clampDt * 5.5);
  }

  x += vx * clampDt;
  z += vz * clampDt;

  // Analytical 2D Island SDF collision sliding: push out along gradient & cancel inward velocity only.
  if (legacyCove) {
    const d = islandSdf(x, z);
    if (d < HULL_RADIUS) {
      const { nx, nz } = islandGradient(x, z);
      const push = HULL_RADIUS - d;
      x += nx * push;
      z += nz * push;
      const vn = vx * nx + vz * nz;
      if (vn < 0) {
        vx -= vn * nx;
        vz -= vn * nz;
      }
    }
  }

  const hull = { x, z, vx, vz };
  const fx = Math.cos(yaw);
  const fz = -Math.sin(yaw);
  for (const field of fields) {
    field.slide(hull, state, HULL_RADIUS);
    for (const [ahead, radius] of HULL_ENDS) {
      const end = { x: hull.x + fx * ahead, z: hull.z + fz * ahead, vx: hull.vx, vz: hull.vz };
      const before = { x: end.x, z: end.z };
      field.slide(end, { x: state.x + fx * ahead, z: state.z + fz * ahead }, radius);
      hull.x += end.x - before.x;
      hull.z += end.z - before.z;
      hull.vx = end.vx;
      hull.vz = end.vz;
    }
  }
  if (wharfSolid) slideWharf(hull, state);
  ({ x, z, vx, vz } = coastMotion ? coastMotion(state, hull) : hull);

  // 3-point visual slope-tracking (zero vertical spring lag, smoothly damped tilt).
  const { hBow, hSternPort, hSternStbd } = sampleThreeHullPoints(x, z, yaw, t, swell);
  const sternMid = (hSternPort + hSternStbd) * 0.5;
  const targetPitch = Math.atan2(hBow - sternMid, 1.26);
  const targetRoll = Math.atan2(hSternPort - hSternStbd, 0.64) + bank;

  const tiltMix = clampDt > 0 ? 1 - Math.exp(-tuning.tiltDamp * clampDt) : 1;
  pitch += (targetPitch - pitch) * tiltMix;
  roll += (targetRoll - roll) * tiltMix;

  return {
    x,
    z,
    vx,
    vz,
    yaw,
    pitch,
    roll,
    bank,
    speed: Math.hypot(vx, vz),
    returning,
  };
}
