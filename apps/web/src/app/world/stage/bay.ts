import type { Job } from '@/api/api';
import { HIGH_FIT } from '../scene';

/**
 * Continuous 3D Bay simulation, shared CPU/GPU Gerstner wave parameters, joystick steering physics,
 * zoomed-out ~28° camera framing, buoy slot layout, Dredge timing-ring catch state, and articulated
 * abyssal leviathan spline (`ADR-048`, #526). Pure math — zero `three` imports so tests run
 * without WebGL and `three.js` stays isolated in `boatScene.ts`.
 */

export const HARBOUR = {
  x: -6.8,
  z: -5.2,
  dockX: -4.2,
  dockZ: -3.2,
  radius: 3.1,
} as const;

export const OPEN_WATER_ANCHOR = { x: 7.4, z: -3.4 } as const;
export const BELOW_ANCHOR = { x: 0.4, z: 2.2, y: -1.3 } as const;

export const BOAT_START = {
  x: 0.3,
  z: 1.5,
  yaw: -0.35,
} as const;

export const BAY_RADIUS = 15.5;
export const CAST_RANGE = 3.0;
export const RING_PERIOD_SEC = 1.55;

/** Exact Gerstner/sine wave terms shared 1:1 between CPU hull/buoy physics and the TSL ocean vertex shader. */
export const WAVE_COMPONENTS = [
  { kx: 0.52, kz: 0.22, amp: 0.068, speed: 1.15 },
  { kx: -0.24, kz: 0.64, amp: 0.048, speed: 0.88 },
  { kx: 0.44, kz: -0.58, amp: 0.028, speed: 1.52 },
] as const;

/** Wave elevation (world units) at `(x, z)` at time `t` (seconds) and weather `swell` (0..1). */
export function waveHeight(x: number, z: number, t: number, swell: number): number {
  const scale = 1 + Math.max(0, Math.min(1, swell)) * 1.45;
  let y = 0;
  for (const w of WAVE_COMPONENTS) {
    y += Math.sin(x * w.kx + z * w.kz + t * w.speed) * w.amp;
  }
  return y * scale;
}

/** Wave partial derivatives `(dhdx, dhdz)` at `(x, z)` for analytical hull tilt and shading. */
export function waveSlope(x: number, z: number, t: number, swell: number): { dx: number; dz: number } {
  const scale = 1 + Math.max(0, Math.min(1, swell)) * 1.45;
  let dx = 0;
  let dz = 0;
  for (const w of WAVE_COMPONENTS) {
    const c = Math.cos(x * w.kx + z * w.kz + t * w.speed) * w.amp;
    dx += c * w.kx;
    dz += c * w.kz;
  }
  return { dx: dx * scale, dz: dz * scale };
}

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

/** Advances boat position, turn banking, Harbour cliff collision avoidance, and wave pitch/roll. */
export function stepBoat(
  state: BoatState,
  joy: JoystickInput,
  autoTarget: { x: number; z: number } | null,
  camYaw: number,
  dt: number,
  t: number,
  swell: number,
): BoatState {
  const clampDt = Math.min(0.05, Math.max(0, dt));
  let wantVx = 0;
  let wantVz = 0;
  let wantMove = false;

  if (joy.active) {
    const mag = Math.min(1, Math.hypot(joy.dx, joy.dy));
    if (mag > 0.08) {
      wantMove = true;
      // Map screen-space thumb stick vector into camera-aligned XZ sea plane.
      const sx = joy.dx / mag;
      const sz = joy.dy / mag;
      const cy = Math.cos(camYaw);
      const sy = Math.sin(camYaw);
      const wx = sx * cy + sz * sy;
      const wz = -sx * sy + sz * cy;
      const topSpeed = 4.3 * mag;
      wantVx = wx * topSpeed;
      wantVz = wz * topSpeed;
    }
  } else if (autoTarget) {
    const dx = autoTarget.x - state.x;
    const dz = autoTarget.z - state.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.16) {
      wantMove = true;
      const topSpeed = Math.min(4.2, Math.max(1.4, dist * 1.85));
      wantVx = (dx / dist) * topSpeed;
      wantVz = (dz / dist) * topSpeed;
    }
  }

  let { x, z, vx, vz, yaw, bank } = state;

  if (wantMove) {
    const wantYaw = Math.atan2(-wantVz, wantVx);
    const diff = angleDiff(wantYaw, yaw);
    const turn = diff * Math.min(1, clampDt * 4.4);
    yaw += turn;
    const targetBank = Math.max(-0.24, Math.min(0.24, diff * 0.42));
    bank += (targetBank - bank) * Math.min(1, clampDt * 6);
    const accel = Math.min(1, clampDt * 5.2);
    vx += (wantVx - vx) * accel;
    vz += (wantVz - vz) * accel;
  } else {
    const drag = Math.exp(-clampDt * 3.8);
    vx *= drag;
    vz *= drag;
    bank *= Math.exp(-clampDt * 5.5);
  }

  x += vx * clampDt;
  z += vz * clampDt;

  // Slide cleanly outside Harbour headland & keep within the outer bay radius.
  const hx = x - HARBOUR.x;
  const hz = z - HARBOUR.z;
  const hd = Math.hypot(hx, hz) || 0.001;
  if (hd < HARBOUR.radius) {
    x = HARBOUR.x + (hx / hd) * HARBOUR.radius;
    z = HARBOUR.z + (hz / hd) * HARBOUR.radius;
  }

  const bd = Math.hypot(x, z);
  if (bd > BAY_RADIUS) {
    x = (x / bd) * BAY_RADIUS;
    z = (z / bd) * BAY_RADIUS;
  }

  // Sample bow/stern and port/starboard wave heights for authentic buoyant pitch and roll.
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const hBow = waveHeight(x + cosY * 0.65, z - sinY * 0.65, t, swell);
  const hStern = waveHeight(x - cosY * 0.65, z + sinY * 0.65, t, swell);
  const hPort = waveHeight(x - sinY * 0.34, z - cosY * 0.34, t, swell);
  const hStbd = waveHeight(x + sinY * 0.34, z + cosY * 0.34, t, swell);

  const pitch = Math.atan2(hBow - hStern, 1.3);
  const roll = Math.atan2(hPort - hStbd, 0.68) + bank;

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
  };
}

/** Well-spaced mid-bay fishing anchors (`>= 2.8` world units apart, clear of Harbour rocks). */
const BUOY_SLOTS: readonly { x: number; z: number }[] = [
  { x: -1.8, z: 3.1 },
  { x: 2.9, z: 2.3 },
  { x: 3.8, z: -1.4 },
  { x: -1.2, z: -2.4 },
  { x: 1.0, z: -3.2 },
  { x: 0.4, z: 4.3 },
];

export type BayBuoy = {
  id: string;
  job: Job;
  x: number;
  z: number;
  highFit: boolean;
  slotIndex: number;
};

/** Maps the up to 4 active `lineJobs` floats into separated 3D bay anchors. */
export function placeBuoys(floats: readonly Job[]): BayBuoy[] {
  return floats.slice(0, BUOY_SLOTS.length).map((job, idx) => {
    const slot = BUOY_SLOTS[idx % BUOY_SLOTS.length];
    return {
      id: job.id,
      job,
      x: slot.x,
      z: slot.z,
      highFit: (job.matchScore ?? 0) >= HIGH_FIT,
      slotIndex: idx,
    };
  });
}

export const DEFAULT_ORBIT = { yaw: -0.22, pitch: 0.49 } as const; // ~28° elevated 3/4 view

export type CameraPose = {
  targetX: number;
  targetY: number;
  targetZ: number;
  yaw: number;
  pitch: number;
  distance: number;
  fov: number;
  eyeX: number;
  eyeY: number;
  eyeZ: number;
};

/**
 * Computes the zoomed-out ~28° 3/4 portrait/desktop camera pose, pulling slightly back on narrow
 * phones so the boat, surrounding buoys, Harbour headland, and open water all fit comfortably,
 * and smoothly diving beneath the water surface as `belowMix` -> 1.
 */
export function computeCameraPose(
  boatX: number,
  boatZ: number,
  orbitYaw: number,
  orbitPitch: number,
  belowMix: number,
  aspect: number,
): CameraPose {
  const bMix = Math.max(0, Math.min(1, belowMix));
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 0.46;
  const portraitPull = safeAspect < 0.85 ? (0.85 - safeAspect) * 9.5 : 0;

  const yaw = Math.max(-0.85, Math.min(0.65, orbitYaw));
  const pitch = Math.max(0.28, Math.min(0.75, orbitPitch)) * (1 - bMix) + -0.06 * bMix;

  // Frame slightly ahead of boat & toward Harbour-to-bay balance at rest.
  const targetX = boatX * 0.55 - 0.55 * (1 - bMix);
  const targetY = -0.25 * (1 - bMix) + -1.45 * bMix;
  const targetZ = boatZ * 0.55 - 0.45 * (1 - bMix);

  const aboveDist = 13.4 + portraitPull;
  const belowDist = 8.4 + portraitPull * 0.45;
  const distance = aboveDist * (1 - bMix) + belowDist * bMix;
  const fov = safeAspect < 0.75 ? 46 : 42;

  const horiz = Math.cos(pitch) * distance;
  const eyeX = targetX + Math.sin(yaw) * horiz;
  const eyeY = targetY + Math.sin(pitch) * distance;
  const eyeZ = targetZ + Math.cos(yaw) * horiz;

  return { targetX, targetY, targetZ, yaw, pitch, distance, fov, eyeX, eyeY, eyeZ };
}

/** Projects a 3D world point `(wx, wy, wz)` onto 2D CSS pixels matching `PerspectiveCamera`. */
export function projectWorldPoint(
  wx: number,
  wy: number,
  wz: number,
  cam: CameraPose,
  width: number,
  height: number,
): { x: number; y: number; visible: boolean; depth: number } {
  if (width <= 0 || height <= 0) return { x: 0, y: 0, visible: false, depth: 0 };

  // Camera forward, right, up basis vectors (Three.js right-handed lookAt).
  let fx = cam.targetX - cam.eyeX;
  let fy = cam.targetY - cam.eyeY;
  let fz = cam.targetZ - cam.eyeZ;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;

  // right = normalize(cross(f, worldUp(0,1,0))) = normalize((-fz, 0, fx))? Wait: f x (0,1,0) = (-fz, 0, fx).
  let rx = -fz;
  const ry = 0;
  let rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl;
  rz /= rl;

  // up = cross(right, f)
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const vx = wx - cam.eyeX;
  const vy = wy - cam.eyeY;
  const vz = wz - cam.eyeZ;

  const cx = vx * rx + vy * ry + vz * rz;
  const cy = vx * ux + vy * uy + vz * uz;
  const cz = vx * fx + vy * fy + vz * fz;

  if (cz <= 0.25) return { x: 0, y: 0, visible: false, depth: cz };

  const f = 1 / Math.tan(((cam.fov * Math.PI) / 180) * 0.5);
  const aspect = width / height;
  const ndcX = (cx * f) / (aspect * cz);
  const ndcY = (cy * f) / cz;

  const x = (ndcX * 0.5 + 0.5) * width;
  const y = (0.5 - ndcY * 0.5) * height;
  return { x, y, visible: cz > 0.25 && ndcX > -1.3 && ndcX < 1.3 && ndcY > -1.3 && ndcY < 1.3, depth: cz };
}

export type ScreenPill = {
  id: string;
  x: number;
  y: number;
};

/**
 * Nudges projected buoy tags vertically/horizontally inside safe viewport bounds so no two job pills
 * stack over each other or collide with the top HUD header on narrow screens.
 */
export function deconflictPills<T extends ScreenPill>(
  pills: readonly T[],
  width: number,
  height: number,
  pillW = 144,
  pillH = 54,
  anchors: readonly ScreenPill[] = [],
): T[] {
  const padX = pillW / 2 + 10;
  const topFloor = 136;
  const bottomCeil = Math.max(topFloor + pillH, height - 34);
  const out = pills.map((p) => ({
    ...p,
    x: Math.max(padX, Math.min(Math.max(padX, width - padX), p.x)),
    y: Math.max(topFloor, Math.min(bottomCeil, p.y)),
  }));

  for (let pass = 0; pass < 3; pass++) {
    for (const a of out) {
      for (const anchor of anchors) {
        const ox = pillW - Math.abs(a.x - anchor.x);
        const oy = pillH - Math.abs(a.y - anchor.y);
        if (ox > 0 && oy > 0) {
          const push = oy + 8;
          a.y = a.y >= anchor.y ? Math.min(bottomCeil, a.y + push) : Math.max(topFloor, a.y - push);
        }
      }
    }
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const ox = pillW - Math.abs(dx);
        const oy = pillH - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          // Separate along vertical axis cleanly to preserve horizontal world reading.
          const push = (oy + 8) / 2;
          if (dy >= 0) {
            a.y = Math.max(topFloor, a.y - push);
            b.y = Math.min(bottomCeil, b.y + push);
          } else {
            a.y = Math.min(bottomCeil, a.y + push);
            b.y = Math.max(topFloor, b.y - push);
          }
        }
      }
    }
  }
  return out;
}

export type CatchRing = {
  job: Job;
  angle: number;
  targetStart: number;
  targetSpan: number;
  state: 'active' | 'hit' | 'miss';
  flashLeft: number;
};

/** Starts a non-punishing *Dredge*-style timing ring (wider sweet spot for high-fit jobs). */
export function createCatchRing(job: Job, highFit: boolean): CatchRing {
  return {
    job,
    angle: 0,
    targetStart: Math.PI * 1.12,
    targetSpan: highFit ? 1.48 : 1.08, // ~85° vs ~62° arc
    state: 'active',
    flashLeft: 0,
  };
}

/** True when `angle` falls inside the ring's target sweet spot arc. */
export function isCatchSweetSpot(ring: CatchRing): boolean {
  const norm = ((ring.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return norm >= ring.targetStart && norm <= ring.targetStart + ring.targetSpan;
}

/** Advances the catch ring sweep (~1.55s per full rotation). */
export function stepCatchRing(ring: CatchRing, dt: number): CatchRing {
  const clamped = Math.min(0.05, Math.max(0, dt));
  if (ring.state !== 'active') {
    const left = Math.max(0, ring.flashLeft - clamped);
    if (left === 0 && ring.state === 'miss') {
      return { ...ring, state: 'active', angle: 0, flashLeft: 0 };
    }
    return { ...ring, flashLeft: left };
  }
  return { ...ring, angle: (ring.angle + (clamped * Math.PI * 2) / RING_PERIOD_SEC) % (Math.PI * 2) };
}

export type LeviathanSegment = {
  x: number;
  y: number;
  z: number;
  radius: number;
  yaw: number;
};

/**
 * Computes the articulated deep abyssal leviathan spine segments at time `t` and search `swell`
 * (`y = -2.35` calm deep trench rising gently toward `-1.75` under overdue follow-up swell).
 */
export function leviathanPose(t: number, swell: number, count = 10): LeviathanSegment[] {
  const s = Math.max(0, Math.min(1, swell));
  const baseDepth = -2.35 + s * 0.55;
  const speed = 0.16 + s * 0.04;
  const segs: LeviathanSegment[] = [];
  for (let i = 0; i < count; i++) {
    const u = t * speed - i * 0.145;
    const x = Math.cos(u) * 6.2 + Math.sin(u * 2) * 0.6;
    const z = Math.sin(u) * 4.4 + 0.6;
    const waveOffset = Math.sin(t * 1.4 - i * 0.55) * 0.16;
    const tx = -Math.sin(u) + Math.cos(u * 2) * 1.2 * 0.2;
    const tz = Math.cos(u);
    const tl = Math.hypot(tx, tz) || 1;
    const nx = -tz / tl;
    const nz = tx / tl;
    const p = i / (count - 1);
    // Tapered sleek silhouette: thicker forward torso tapering to slender tail fluke.
    const radius = Math.max(0.08, Math.sin(p ** 0.72 * Math.PI) * 0.46 + (i === count - 1 ? 0.14 : 0));
    segs.push({
      x: x + nx * waveOffset,
      y: baseDepth + Math.sin(t * 0.7 + i * 0.3) * 0.08,
      z: z + nz * waveOffset,
      radius,
      yaw: Math.atan2(-tz, tx),
    });
  }
  return segs;
}
