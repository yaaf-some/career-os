import type { CameraPose } from './bay';

/**
 * Pure math & shared spatial anchors for the first-person 3D sheltered Wheelhouse foreman's hut
 * (`?wheelhouse=dock`). Zero `three` imports so `Stage.tsx` and unit tests can share it safely.
 */

export type DockStationId = 'boat' | 'desk' | 'haul' | 'board';

export type DockStationDef = {
  id: DockStationId;
  label: string;
  /** World-space position for the invisible projected hit target (`>= 44×44` px, `aria-label`). */
  anchor: readonly [number, number, number];
  /** Camera eye position when leaning in on this station. */
  leanEye: readonly [number, number, number];
  /** Camera look-at target when leaning in on this station. */
  leanTarget: readonly [number, number, number];
  /** FOV override when leaning in (degrees). */
  leanFov: number;
};

/** Timber deck surface elevation above mean sea level (`y = 0`). */
export const DOCK_DECK_Y = 0.56;

/** Front (bay-facing) water edge of the wharf (`z` faces north toward Bellwatch & Millhaven). */
export const DOCK_FRONT_Z = -3.85;

/** Default mooring position & heading of the actual trawler outside the open left threshold. */
export const DOCK_BOAT_POSE = {
  x: -2.62,
  z: -5.05,
  yaw: 0,
} as const;

/** Safe Chart Boat waypoint seaward of the berth. */
export const DOCK_APPROACH = { x: DOCK_BOAT_POSE.x, z: -8.1 } as const;
/** Direct sea starts in the open fairway rather than implicitly casting off. */
export const FISHING_BOAT_POSE = { ...DOCK_APPROACH, yaw: Math.PI / 2 } as const;

/** Fallback bollard tie position (overridden by GLB `bollard_tie` anchor when loaded). */
export const DOCK_BOLLARD_TIE = [-2.08, DOCK_DECK_Y + 0.34, -3.56] as const;

/** Local bow cleat offset on the trawler rig (`trawlerMesh` / `trawlerGlb`). */
export const TRAWLER_BOW_LOCAL = [0.96, 0.42, 0] as const;

/** World positions of the four interactive dock stations (accessible names only — zero visible boxes at rest). */
export const DOCK_STATIONS: readonly DockStationDef[] = [
  {
    id: 'boat',
    label: 'Cast off',
    anchor: [-2.62, 1.05, -5.05],
    leanEye: [-1.22, 1.78, -2.55],
    leanTarget: [-2.62, 0.58, -5.05],
    leanFov: 48,
  },
  {
    id: 'desk',
    label: 'Logbook',
    anchor: [-0.32, 1.4, -2.74],
    leanEye: [-0.28, 1.74, -1.58],
    leanTarget: [-0.28, 1.24, -2.74],
    leanFov: 44,
  },
  {
    id: 'haul',
    label: 'Haul',
    anchor: import.meta.env.VITE_HAUL_ART === 'true' ? [0.72, 1.14, -2.44] : [0.62, 1.12, -2.44],
    leanEye: import.meta.env.VITE_HAUL_ART === 'true' ? [0.72, 2.05, -0.93] : [0.54, 1.72, -1.42],
    leanTarget: import.meta.env.VITE_HAUL_ART === 'true' ? [0.72, 0.77, -2.37] : [0.58, 0.84, -2.44],
    leanFov: 44,
  },
  {
    id: 'board',
    label: 'Board',
    anchor: [1.72, 1.92, -3.36],
    leanEye: [1.02, 1.88, -1.48],
    leanTarget: [1.72, 1.92, -3.38],
    leanFov: 46,
  },
] as const;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Safe yaw range (radians) for horizontal head-turn panning inside the sheltered hut. */
export const DOCK_PAN_MAX = 0.38;
export const DOCK_PAN_MIN = -0.64;

export function clampDockPan(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0;
  return clamp(yaw, DOCK_PAN_MIN, DOCK_PAN_MAX);
}

/**
 * Computes the seated/leaning eye-level camera pose just inside the open-fronted foreman's hut.
 * - iPhone portrait: angled slightly right inside the doorway so the bright sea-teal wall, brass
 *   bell, notice board edge, warm rafters, full gas-lamp, ledger, mug, and haul box edge ALL read
 *   at a glance as a dockworker's office (minimal bare floor & ceiling).
 * - Left pan swings cleanly onto the moored trawler beneath Bellwatch's lighthouse.
 * - Desktop wide frames remain centered across the hut overlooking both harbour towns.
 */
export function computeDockCameraPose(
  panYaw: number,
  aspect: number,
  leanStation: DockStationId | null = null,
  leanMix = 0,
  inspectMix = 0,
): CameraPose {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 0.46;
  const portrait = smoothstep(1.1, 0.46, safeAspect);
  const baseFov = lerp(52, 60, portrait);
  const clampedPan = clampDockPan(panYaw);
  const panLimit = lerp(0.28, 1.0, portrait);
  const portraitBias = lerp(0, 0.14, portrait);
  const yaw = clampedPan * panLimit + portraitBias;

  const baseEyeX = lerp(0.18, -0.5, portrait) + clampedPan * panLimit * 0.1;
  const baseEyeY = lerp(1.86, 1.56, portrait);
  const baseEyeZ = lerp(-0.18, 0.72, portrait);
  const lookDist = 3.8;
  const baseTargetX = baseEyeX + Math.sin(yaw) * lookDist;
  const baseTargetY = lerp(1.48, 1.54, portrait);
  const baseTargetZ = baseEyeZ - Math.cos(yaw) * lookDist;

  let eyeX = baseEyeX;
  let eyeY = baseEyeY;
  let eyeZ = baseEyeZ;
  let targetX = baseTargetX;
  let targetY = baseTargetY;
  let targetZ = baseTargetZ;
  let fov = baseFov;

  if (leanStation && leanMix > 0) {
    const def = DOCK_STATIONS.find((s) => s.id === leanStation);
    if (def) {
      const t = clamp(leanMix, 0, 1);
      eyeX = lerp(baseEyeX, def.leanEye[0], t);
      eyeY = lerp(baseEyeY, def.leanEye[1], t);
      eyeZ = lerp(baseEyeZ, def.leanEye[2], t);
      targetX = lerp(baseTargetX, def.leanTarget[0], t);
      targetY = lerp(baseTargetY, def.leanTarget[1], t);
      targetZ = lerp(baseTargetZ, def.leanTarget[2], t);
      // The receiving table must fit all four real meshes above the inspection note in portrait.
      fov = lerp(
        baseFov,
        def.leanFov +
          (leanStation === 'haul' ? (import.meta.env.VITE_HAUL_ART === 'true' ? 28 : 16) * portrait : 0),
        t,
      );
    }
  }

  if (leanStation === 'haul' && import.meta.env.VITE_HAUL_ART === 'true' && inspectMix > 0) {
    const t = clamp(inspectMix, 0, 1);
    eyeX = lerp(eyeX, 0.78, t);
    eyeY = lerp(eyeY, 2.04, t);
    eyeZ = lerp(eyeZ, -1.38, t);
    targetX = lerp(targetX, 0.78, t);
    targetY = lerp(targetY, 1.145, t);
    targetZ = lerp(targetZ, -1.908, t);
    fov = lerp(fov, 51, t);
  }
  const dx = eyeX - targetX;
  const dy = eyeY - targetY;
  const dz = eyeZ - targetZ;
  const distance = Math.hypot(dx, dy, dz) || 1;
  const pitch = Math.asin(clamp(dy / distance, -1, 1));

  return { targetX, targetY, targetZ, yaw, pitch, distance, fov, eyeX, eyeY, eyeZ };
}
