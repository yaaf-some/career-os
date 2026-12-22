import type { Job } from '@/api/api';
import { type Drift, HIGH_FIT } from '../scene';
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
  CONTENT_TOWN,
  COVE_WALL_RADIUS,
  coveShelter,
  HARBOUR,
  type IslandDisk,
  islandGradient,
  islandSdf,
  MOUTH_WIDTH,
  SDF_SMOOTH_K,
  SETTINGS_TOWN,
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
  nextQueueSearch,
  type OceanTuning,
  parseLookdevParams,
  type WorldTuning,
  type WorldTuningPatch,
} from './engine/worldConfig';

/**
 * Continuous 3D Bay pure simulation re-exports (`sdf.ts`, `swells.ts`, `boatController.ts`,
 * `worldConfig.ts`), zoomed-out ~28° camera framing, buoy/bottle slot layouts, Dredge
 * timing-ring catch state, and articulated abyssal leviathan spline (`ADR-048`, `ADR-049`, `ADR-050`, `W4`).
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
  CONTENT_TOWN,
  COVE_WALL_RADIUS,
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
  nextQueueSearch,
  type OceanTuning,
  parseLookdevParams,
  SDF_SMOOTH_K,
  SETTINGS_TOWN,
  smin,
  stepBoat,
  WAVE_COMPONENTS,
  type WorldTuning,
  type WorldTuningPatch,
  waveHeight,
  waveSlope,
};

export const SETTINGS_ANCHOR = { x: SETTINGS_TOWN.dockX, z: SETTINGS_TOWN.dockZ + 2 } as const;
export const CONTENT_ANCHOR = { x: CONTENT_TOWN.dockX, z: CONTENT_TOWN.dockZ + 2 } as const;
export const HARBOUR_ANCHOR = SETTINGS_ANCHOR;
export const OPEN_WATER_ANCHOR = { x: 14.5, z: 10.5 } as const;

export const SHOAL = { x: -4, z: -14 } as const;
export const PASSAGE = { x: 0, z: 38 } as const;
export const TRENCH = { x: 10, z: 22 } as const;
export const SIGHTINGS = {
  silver: 'Silver shoal',
  gold: 'Gilded fish',
  leviathan: 'Leviathan',
  breakers: 'South breakers',
} as const;
export type Sighting = keyof typeof SIGHTINGS;

export const CAST_RANGE = 3.2;
export const RING_PERIOD_SEC = 1.55;

/** Seaward threshold (`x >= 9.5 && z >= 4.0`) where the boat enters deep Open water. */
export const OPEN_WATER_THRESHOLD_X = 9.5;

/** Returns true when the boat is moored at Bellwatch's dock. */
export function isInSettingsTown(x: number, z: number): boolean {
  return Math.hypot(x - SETTINGS_TOWN.dockX, z - SETTINGS_TOWN.dockZ) <= 4.2;
}

/** Returns true when the boat is moored at Millhaven's dock. */
export function isInContentTown(x: number, z: number): boolean {
  return Math.hypot(x - CONTENT_TOWN.dockX, z - CONTENT_TOWN.dockZ) <= 4.2;
}

/** @deprecated Alias kept for transitional compatibility. */
export function isInHarbourZone(x: number, z: number): boolean {
  return isInSettingsTown(x, z);
}

export type TownBuildingAnchor = {
  id: 'lighthouse' | 'signal' | 'boathouse' | 'office';
  town: 'settings' | 'content';
  name: string;
  x: number;
  y: number;
  z: number;
};

/** @deprecated Alias kept for transitional compatibility. */
export type HarbourBuildingAnchor = TownBuildingAnchor;

/** 3D world-space label anchors across Bellwatch (west cove) and Millhaven (east cove). */
export const TOWN_BUILDINGS: readonly TownBuildingAnchor[] = [
  {
    id: 'lighthouse',
    town: 'settings',
    name: 'Lighthouse',
    x: SETTINGS_TOWN.x - 0.5,
    y: 4,
    z: SETTINGS_TOWN.z - 0.5,
  },
  {
    id: 'signal',
    town: 'settings',
    name: 'Signal shed',
    x: SETTINGS_TOWN.x + 2.7,
    y: 1.0,
    z: SETTINGS_TOWN.z + 2.29,
  },
  {
    id: 'boathouse',
    town: 'content',
    name: 'Boathouse',
    x: CONTENT_TOWN.x - 0.8,
    y: 2,
    z: CONTENT_TOWN.z + 1.2,
  },
  {
    id: 'office',
    town: 'content',
    name: 'Harbour office',
    x: CONTENT_TOWN.x - 2.35,
    y: 1.05,
    z: CONTENT_TOWN.z + 2.35,
  },
];

/** @deprecated Alias kept for transitional compatibility. */
export const HARBOUR_BUILDINGS = TOWN_BUILDINGS;

/** Well-spaced mid-cove fishing anchors (`>= 3.2` world units apart, clear of both towns & sea stacks). */
export const BUOY_SLOTS: readonly { x: number; z: number }[] = [
  { x: -2.1, z: 3.0 },
  { x: 4.8, z: 3.8 },
  { x: -0.8, z: -4.6 },
  { x: 5.6, z: -1.8 },
  { x: -6.2, z: 1.2 },
  { x: 0.6, z: 6.8 },
];

/** Deep open-cove bottle anchors (4 drifting bottles + 1 furthest 28-day edge bottle). */
export const BOTTLE_SLOTS: readonly { x: number; z: number }[] = [
  { x: 13.6, z: 9.2 },
  { x: 15.2, z: 7.4 },
  { x: 16.1, z: 10.2 },
  { x: 13.2, z: 11.6 },
];
const EDGE_BOTTLE_SLOT = { x: 17.2, z: 8.6 } as const;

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

export const DEFAULT_ORBIT = { yaw: 0, pitch: 0.22 } as const;
export const DEFAULT_CAM_DIST_SCALE = 1;
export const CAM_ZOOM_MIN_SCALE = 0.32;
export const CAM_ZOOM_MAX_SCALE = 1.65;
const WHEEL_ZOOM_SPEED = 0.0014;
const WHEEL_DELTA_CLAMP = 240;

/** Clamps camera distance multiplier to the supported zoom range, defaulting non-finite values to 1. */
export function clampCamDistScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_CAM_DIST_SCALE;
  return Math.max(CAM_ZOOM_MIN_SCALE, Math.min(CAM_ZOOM_MAX_SCALE, scale));
}

/** Resolves a look-dev preset's optional `camDistScale` within the clamped zoom range. */
export function resolveLookdevCamDistScale(presetScale?: number): number {
  return clampCamDistScale(presetScale ?? DEFAULT_CAM_DIST_SCALE);
}

/** Multiplies the current camera distance scale by `factor` (e.g. pinch `prevDist / nextDist`) and clamps. */
export function zoomScaleByFactor(current: number, factor: number): number {
  const base = clampCamDistScale(current);
  if (!Number.isFinite(factor) || factor <= 0) return base;
  return clampCamDistScale(base * factor);
}

/** Applies a smooth exponential wheel delta (`deltaY < 0` zooms in, `> 0` zooms out) and clamps. */
export function zoomScaleByWheel(current: number, deltaY: number): number {
  const base = clampCamDistScale(current);
  if (!Number.isFinite(deltaY) || deltaY === 0) return base;
  const clampedDelta = Math.max(-WHEEL_DELTA_CLAMP, Math.min(WHEEL_DELTA_CLAMP, deltaY));
  return clampCamDistScale(base * Math.exp(clampedDelta * WHEEL_ZOOM_SPEED));
}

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
 * Computes the elevated sailing camera pose, pulling slightly back on narrow
 * phones so the boat, surrounding buoys, Harbour headland, and open water all fit comfortably,
 * smoothly following seaward into Open water and framing Harbour buildings when docked.
 */
export function computeCameraPose(
  boatX: number,
  boatZ: number,
  orbitYaw: number,
  orbitPitch: number,
  aspect: number,
  camDistScale = DEFAULT_CAM_DIST_SCALE,
): CameraPose {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 0.46;
  const portrait = smoothstep(1, 0.45, safeAspect);
  const yaw = orbitYaw;
  const settings = smoothstep(8, 2, Math.hypot(boatX - SETTINGS_TOWN.dockX, boatZ - SETTINGS_TOWN.dockZ));
  const content = smoothstep(8, 2, Math.hypot(boatX - CONTENT_TOWN.dockX, boatZ - CONTENT_TOWN.dockZ));
  const town = Math.max(settings, content);
  const distScale = clampCamDistScale(camDistScale);
  const zoom = clamp01((1 - distScale) / (1 - CAM_ZOOM_MIN_SCALE));
  const boom = (11.8 + 1.6 * portrait + town * 1.5) * distScale;
  const sx = Math.sin(yaw);
  const sz = Math.cos(yaw);
  const pitch = Math.max(0.16, Math.min(0.75, orbitPitch));

  // Retract along the orbit instead of tilting over foreground rock. Fade the
  // correction across grazing angles so passing a tangent never snaps the view.
  const along = boatX * sx + boatZ * sz;
  const across = boatX * sz - boatZ * sx;
  let reach = Math.sqrt(Math.max(0, COVE_WALL_RADIUS ** 2 - across ** 2)) - along - 0.5;
  if (boatZ + sz * reach > 0 && Math.abs(boatX + sx * reach) < MOUTH_WIDTH) reach = boom;
  for (const island of BAY_ISLANDS) {
    const dx = island.x - boatX;
    const dz = island.z - boatZ;
    const forward = dx * sx + dz * sz;
    if (forward <= 0) continue;
    const side = Math.abs(dx * sz - dz * sx);
    const radius = island.radius + (island.kind === 'stack' ? 0.4 : 0.95);
    const weight = smoothstep(radius + 2, radius, side) * smoothstep(0, 2, forward);
    const entry = forward - Math.sqrt(Math.max(0, radius ** 2 - side ** 2));
    reach = Math.min(reach, boom + weight * (entry - boom));
  }
  const distance = Math.min(boom, Math.max(2.65, reach / Math.cos(pitch)));
  const closeEdge = Math.min(boom, 6.2);
  const close = closeEdge > 2.65 ? 1 - smoothstep(2.65, closeEdge, distance) : 0;
  const fov = 51 + portrait * 18 - zoom * 4 + close * 8;
  const framing = (1 - close) * smoothstep(-0.2, 0.9, sz);
  const targetX = boatX + (content - settings) * 1.65 * framing;
  const targetZ = boatZ - town * 2.2 * framing;
  const height = (1 - zoom) * (2.45 - town * 1.65) + zoom * 0.38;
  const targetY = height + (0.55 - height) * close;
  const horiz = Math.cos(pitch) * distance;
  const eyeX = targetX + sx * horiz;
  const eyeY = targetY + Math.sin(pitch) * distance;
  const eyeZ = targetZ + sz * horiz;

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
    const u = t * speed - i * 0.12;
    const x = Math.cos(u) * 10.5 + Math.sin(u * 2) * 0.9;
    const z = Math.sin(u) * 7.8 + 26;
    const waveOffset = Math.sin(t * 1.4 - i * 0.55) * 0.16;
    const tx = -Math.sin(u) * 10.5 + Math.cos(u * 2) * 1.8;
    const tz = Math.cos(u) * 7.8;
    const tl = Math.hypot(tx, tz) || 1;
    const nx = -tz / tl;
    const nz = tx / tl;
    const p = i / (count - 1);
    const radius = Math.max(
      0.08,
      Math.sin(p ** 0.63 * Math.PI) * 0.46 + 0.2 * (1 - p) + (i === count - 1 ? 0.14 : 0),
    );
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
