import type { Job } from '@/api/api';
import { type Drift, HIGH_FIT, type Sunk, type Weight } from '../scene';
import {
  BAY_RADIUS,
  BOAT_START,
  type BoatState,
  boatWaterHeight,
  createBoatState,
  HULL_RADIUS,
  type JoystickInput,
  stepBoat,
} from './engine/boatController';
import {
  BAY_ISLANDS,
  coveShelter,
  HARBOUR,
  type IslandDisk,
  islandGradient,
  islandSdf,
  SDF_SMOOTH_K,
  smin,
} from './engine/sdf';
import { WAVE_COMPONENTS, waveHeight, waveSlope } from './engine/swells';
import {
  type BoatTuning,
  DEFAULT_WORLD_TUNING,
  getLookdevPreset,
  LOOKDEV_PRESETS,
  type LookdevConfig,
  type LookdevPreset,
  type LookdevPresetId,
  mergeWorldTuning,
  type OceanTuning,
  parseLookdevParams,
  type WorldTuning,
  type WorldTuningPatch,
} from './engine/worldConfig';

/**
 * Continuous 3D Bay pure simulation re-exports (`sdf.ts`, `swells.ts`, `boatController.ts`,
 * `worldConfig.ts`), zoomed-out ~28° camera framing, buoy/bottle/underwater slot layouts, Dredge
 * timing-ring catch state, and articulated abyssal leviathan spline (`ADR-048`, `ADR-049`, `W4`, `W6`).
 *
 * Pure math — zero `three` imports so tests run without WebGL/WebGPU.
 */

export {
  BAY_ISLANDS,
  BAY_RADIUS,
  BOAT_START,
  type BoatState,
  type BoatTuning,
  boatWaterHeight,
  coveShelter,
  createBoatState,
  DEFAULT_WORLD_TUNING,
  getLookdevPreset,
  HARBOUR,
  HULL_RADIUS,
  type IslandDisk,
  islandGradient,
  islandSdf,
  type JoystickInput,
  LOOKDEV_PRESETS,
  type LookdevConfig,
  type LookdevPreset,
  type LookdevPresetId,
  mergeWorldTuning,
  type OceanTuning,
  parseLookdevParams,
  SDF_SMOOTH_K,
  smin,
  stepBoat,
  WAVE_COMPONENTS,
  type WorldTuning,
  type WorldTuningPatch,
  waveHeight,
  waveSlope,
};

export const HARBOUR_ANCHOR = { x: -3.5, z: -2.4 } as const;
export const OPEN_WATER_ANCHOR = { x: 6.8, z: -2.2 } as const;
export const BELOW_ANCHOR = { x: 0.4, z: 2.2, y: -1.3 } as const;
export const SEABED_ANCHOR = { x: 0.4, z: 2.2, y: -2.85 } as const;

export const CAST_RANGE = 3.0;
export const RING_PERIOD_SEC = 1.55;

/** Seaward threshold (`x >= 3.8`) where the boat enters Open water. */
export const OPEN_WATER_THRESHOLD_X = 3.8;

/** Returns true when the boat is moored in the Harbour cove (`x <= -2.2 && z <= -1.2`). */
export function isInHarbourZone(x: number, z: number): boolean {
  return x <= -2.2 && z <= -1.2;
}

export type HarbourBuildingAnchor = {
  id: 'lighthouse' | 'boathouse' | 'office';
  name: string;
  x: number;
  y: number;
  z: number;
};

/** 3D world-space label anchors on the Harbour headland and wooden dock (`W5 #450`). */
export const HARBOUR_BUILDINGS: readonly HarbourBuildingAnchor[] = [
  { id: 'lighthouse', name: 'Lighthouse', x: HARBOUR.x - 0.35, y: 2.8, z: HARBOUR.z - 0.35 },
  { id: 'boathouse', name: 'Boathouse', x: HARBOUR.x + 1.2, y: 1.05, z: HARBOUR.z + 0.9 },
  { id: 'office', name: 'Harbour office', x: HARBOUR.x + 2.05, y: 0.95, z: HARBOUR.z + 2.0 },
];

/** Well-spaced mid-bay fishing anchors (`>= 2.8` world units apart, clear of Harbour & sea stacks). */
const BUOY_SLOTS: readonly { x: number; z: number }[] = [
  { x: -1.8, z: 3.1 },
  { x: 2.9, z: 2.3 },
  { x: 3.8, z: -1.4 },
  { x: -1.2, z: -2.4 },
  { x: 1.0, z: -3.2 },
  { x: 0.4, z: 4.3 },
];

/** Seaward Open water bottle anchors (4 drifting bottles + 1 furthest 28-day edge bottle). */
const BOTTLE_SLOTS: readonly { x: number; z: number }[] = [
  { x: 5.2, z: -1.4 },
  { x: 6.4, z: -3.6 },
  { x: 7.2, z: 0.2 },
  { x: 4.9, z: 1.6 },
];
const EDGE_BOTTLE_SLOT = { x: 8.6, z: -2.6 } as const;

/** Upper underwater reef stone shelves where near-miss jobs (`fit 50..64`) rest (`W6 #451`). */
export const REEF_STONE_SLOTS: readonly { x: number; y: number; z: number }[] = [
  { x: -1.35, y: -0.9, z: 1.4 },
  { x: 1.65, y: -0.96, z: 1.2 },
  { x: -0.55, y: -1.06, z: 2.8 },
  { x: 0.95, y: -0.88, z: 2.7 },
];

/** Lower seabed ledge slots where skill weights (`fit 1..49`) pull jobs down (`W6 #451`). */
export const SKILL_WEIGHT_SLOTS: readonly { x: number; y: number; z: number }[] = [
  { x: -1.45, y: -2.08, z: 1.8 },
  { x: 1.55, y: -2.14, z: 1.6 },
  { x: -0.35, y: -2.26, z: 0.6 },
  { x: 0.75, y: -2.2, z: 3.1 },
];

/** Seabed resting slots near the sunken wreck where passed/closed jobs settle (`W6 #451`). */
export const SEABED_REST_SLOTS: readonly { x: number; y: number; z: number }[] = [
  { x: -1.35, y: -2.95, z: 1.6 },
  { x: 1.55, y: -3.02, z: 1.3 },
  { x: -0.45, y: -3.12, z: 2.8 },
  { x: 0.95, y: -3.16, z: 2.6 },
];

export type BayBuoy = {
  id: string;
  job: Job;
  x: number;
  z: number;
  highFit: boolean;
  slotIndex: number;
};

export type BayBottle = {
  id: string;
  kind: 'drift' | 'edge';
  drift: Drift;
  x: number;
  z: number;
  due: boolean;
  slotIndex: number;
};

export type BayReefStone = {
  id: string;
  job: Job;
  x: number;
  y: number;
  z: number;
  slotIndex: number;
};

export type BayWeight = {
  id: string;
  weight: Weight;
  x: number;
  y: number;
  z: number;
  slotIndex: number;
};

export type BaySeabedItem = {
  id: string;
  sunk: Sunk;
  x: number;
  y: number;
  z: number;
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

/** Maps active sent bottles and the oldest 28-day edge bottle into seaward Open water anchors. */
export function placeBottles(bottles: readonly Drift[], edge: Drift | null): BayBottle[] {
  const out: BayBottle[] = bottles.slice(0, BOTTLE_SLOTS.length).map((drift, idx) => {
    const slot = BOTTLE_SLOTS[idx];
    return {
      id: drift.app.applicationId,
      kind: 'drift',
      drift,
      x: slot.x,
      z: slot.z,
      due: drift.due,
      slotIndex: idx,
    };
  });
  if (edge) {
    out.push({
      id: edge.app.applicationId,
      kind: 'edge',
      drift: edge,
      x: EDGE_BOTTLE_SLOT.x,
      z: EDGE_BOTTLE_SLOT.z,
      due: true,
      slotIndex: BOTTLE_SLOTS.length,
    });
  }
  return out;
}

/** Maps up to 4 near-miss jobs (`fit 50..64`) onto upper underwater reef stones. */
export function placeReefStones(near: readonly Job[]): BayReefStone[] {
  return near.slice(0, REEF_STONE_SLOTS.length).map((job, idx) => {
    const slot = REEF_STONE_SLOTS[idx];
    return {
      id: job.id,
      job,
      x: slot.x,
      y: slot.y,
      z: slot.z,
      slotIndex: idx,
    };
  });
}

/** Maps up to 4 skill weights (`fit 1..49`) onto deeper seabed anchor weights. */
export function placeWeights(weights: readonly Weight[]): BayWeight[] {
  return weights.slice(0, SKILL_WEIGHT_SLOTS.length).map((weight, idx) => {
    const slot = SKILL_WEIGHT_SLOTS[idx];
    return {
      id: weight.skill,
      weight,
      x: slot.x,
      y: slot.y,
      z: slot.z,
      slotIndex: idx,
    };
  });
}

/** Maps up to 4 passed/closed jobs onto quiet Seabed resting plaques. */
export function placeSeabedItems(shown: readonly Sunk[]): BaySeabedItem[] {
  return shown.slice(0, SEABED_REST_SLOTS.length).map((sunk, idx) => {
    const slot = SEABED_REST_SLOTS[idx];
    return {
      id: sunk.kind === 'closed' ? sunk.app.applicationId : sunk.job.id,
      sunk,
      x: slot.x,
      y: slot.y,
      z: slot.z,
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

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Computes the zoomed-out ~28° 3/4 portrait/desktop camera pose, pulling slightly back on narrow
 * phones so the boat, surrounding buoys, Harbour headland, and open water all fit comfortably,
 * smoothly following seaward into Open water, framing Harbour buildings when docked, and diving
 * smoothly beneath the surface (`belowMix` 0 = surface, 1 = Below, 2 = Seabed).
 */
export function computeCameraPose(
  boatX: number,
  boatZ: number,
  orbitYaw: number,
  orbitPitch: number,
  belowMix: number,
  aspect: number,
): CameraPose {
  const bMix = clamp01(belowMix);
  const seaMix = clamp01(belowMix - 1);
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 0.46;
  const portraitPull = safeAspect < 0.85 ? (0.85 - safeAspect) * 9.5 : 0;

  const yaw = Math.max(-0.85, Math.min(0.65, orbitYaw));
  const belowPitch = -0.06 * (1 - seaMix) + 0.16 * seaMix;
  const pitch = Math.max(0.28, Math.min(0.75, orbitPitch)) * (1 - bMix) + belowPitch * bMix;

  const travelMix = smoothstep(0.6, 4.4, boatX - BOAT_START.x);
  const harbourMix = smoothstep(-0.8, -3.1, boatX) * smoothstep(0.2, -1.8, boatZ);
  const followX = 0.55 + 0.37 * travelMix;
  const followZ = 0.55 + 0.27 * travelMix;

  let baseTargetX = boatX * followX - 0.55 * (1 - bMix);
  let baseTargetZ = boatZ * followZ - 0.45 * (1 - bMix);
  baseTargetX = baseTargetX + (HARBOUR.x * 0.62 + boatX * 0.24 - baseTargetX) * harbourMix;
  baseTargetZ = baseTargetZ + (HARBOUR.z * 0.62 + boatZ * 0.24 - baseTargetZ) * harbourMix;

  const targetX = boatX * followX * bMix + baseTargetX * (1 - bMix);
  const belowTargetY = -1.45 * (1 - seaMix) + -2.85 * seaMix;
  const targetY = (-0.25 + 0.48 * harbourMix) * (1 - bMix) + belowTargetY * bMix;
  const targetZ = boatZ * followZ * bMix + baseTargetZ * (1 - bMix);

  const aboveDist = 13.4 + portraitPull - 1.1 * harbourMix;
  const belowDist = 9.0 + portraitPull * 0.6 + 0.5 * seaMix;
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

  let fx = cam.targetX - cam.eyeX;
  let fy = cam.targetY - cam.eyeY;
  let fz = cam.targetZ - cam.eyeZ;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;

  let rx = -fz;
  const ry = 0;
  let rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl;
  rz /= rl;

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
    targetSpan: highFit ? 1.48 : 1.08,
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
 * (`y = -2.45` calm deep trench rising gently along misty reef loops toward `-1.65` under overdue
 * follow-up swell, never jumping or attacking).
 */
export function leviathanPose(t: number, swell: number, count = 10): LeviathanSegment[] {
  const s = Math.max(0, Math.min(1, swell));
  const baseDepth = -2.45 + s * 0.8;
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
