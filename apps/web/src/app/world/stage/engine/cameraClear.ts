/**
 * Keeps the camera out of solid scenery, for any shape of map.
 *
 * The player's own view stays as it is while the camera is outside everything solid and the boat
 * is in sight. When something is in the way it corrects by the least that will do: it tilts up,
 * never so far that the horizon leaves the picture, or comes a little closer. Where neither is
 * enough, the boat stays partly hidden and its outline shows it (`shaders/hullGhost.ts`): that
 * reads better than a view from overhead.
 *
 * Pure TypeScript — zero `three` imports.
 */
import type { CameraPose } from '../bay';
import type { Skyline } from './skyline';

/** How far down the upper half of the view the sea horizon may sit when lifting; leaves room for distant cliffs and sky. */
const HORIZON = 0.36;
/** The closest the eye gets to what is under or right beside it: clears roof eaves and near plane. */
export const EYE_CLEARANCE = 1.15;
/** How steeply the eye rises as it comes up to a wall, in height per unit along the water. */
const FLOOR_SLOPE = 2.5;
/** Only the boat from this height up has to be in sight. */
const HULL_Y = 1;
const SIGHT_CLEARANCE = 0.2;
/** Things this close to the boat do not count as hiding it. */
const SIGHT_FROM = 1.2;
const SIGHT_STEP = 0.4;
/** Closest the camera comes to stay out of rock. */
const NEAREST = 2.65;
/** Closest it comes only to see the boat, as a share of its own distance. */
const SIGHT_NEAREST = 0.5;
const STEP = 0.25;
/** Share of the boat behind solid scenery before the muted silhouette fades in. */
const GHOST_MIN_HIDDEN = 0.65;
/** Share at which the muted silhouette reaches full strength. */
const GHOST_FULL_HIDDEN = 0.9;
/** Max sideways swing (radians) to clear a narrow tower or stack before falling back to silhouette. */
const MAX_YAW_SWING = 0.84;
/** Step size (radians) when searching left/right around an obstacle. */
const YAW_STEP = 0.06;
/** Extra margin (radians) favouring the current swing side so the camera never flips side-to-side. */
const SIDE_HYSTERESIS = 0.24;
/** Extra FOV (degrees) applied smoothly while swung sideways so towns stay framed beside the boat. */
const SWING_FOV_MAX = 18;
/** Sideways look-target shift (world units) toward the obstacle side while swung so both boat and tower stay framed. */
const SWING_PAN_MAX = 1.95;
/** Swing magnitude (radians) at which the temporary FOV widen and pan reach full strength. */
const SWING_FOV_AT = 0.26;
/** Maximum occluded hull share considered "clear" when swinging sideways. */
const SIDE_CLEAR_HIDDEN = 0.45;
/** Sample offsets along the hull length and heights above the waterline for occlusion checks. */
const HULL_SAMPLES_ALONG = [-0.8, -0.4, 0, 0.4, 0.8] as const;
const HULL_SAMPLES_Y = [0.35, 0.85, 1.35] as const;
const HULL_OCCLUDE_FROM = 0.6;
const HULL_OCCLUDE_STEP = 0.35;

/** How far the camera is from the player's own view: extra tilt, how much closer, and sideways swing. */
export type CameraClear = { pitch: number; distance: number; yaw: number };
type Point = { x: number; z: number };
type Point3 = { x: number; y: number; z: number };

/** The steepest downward look that still leaves the horizon and a band of sky in the picture. */
export function horizonPitch(fov: number): number {
  return Math.atan(Math.tan((fov * Math.PI) / 360) * HORIZON);
}

/**
 * Fraction (0..1) of the trawler's above-water hull silhouette blocked by solid scenery (`skyline`)
 * from `eye`. Non-solid props (cattails, reeds) are absent from `skyline` and never count.
 */
export function boatHiddenShare(
  eye: Point3,
  boat: { x: number; z: number; yaw?: number },
  skyline: Skyline,
  stopAbove?: number,
): number {
  const yaw = boat.yaw ?? 0;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  let blocked = 0;
  const total = HULL_SAMPLES_ALONG.length * HULL_SAMPLES_Y.length;
  const limit = stopAbove !== undefined ? stopAbove * total : Infinity;
  for (const along of HULL_SAMPLES_ALONG) {
    const px = boat.x + fx * along;
    const pz = boat.z + fz * along;
    const dx = eye.x - px;
    const dz = eye.z - pz;
    const len = Math.hypot(dx, dz);
    for (const py of HULL_SAMPLES_Y) {
      if (len <= HULL_OCCLUDE_FROM) continue;
      const dy = eye.y - py;
      for (let s = HULL_OCCLUDE_FROM; s < len - 0.15; s += HULL_OCCLUDE_STEP) {
        const t = s / len;
        if (skyline.heightAt(px + dx * t, pz + dz * t) > py + dy * t) {
          blocked++;
          if (blocked > limit) return blocked / total;
          break;
        }
      }
    }
  }
  return total === 0 ? 0 : blocked / total;
}

/** Maps occluded hull share to silhouette opacity (0..1): off for partial overlaps or ridge rims. */
export function ghostOpacity(hidden: number): number {
  const t = Math.max(0, Math.min(1, (hidden - GHOST_MIN_HIDDEN) / (GHOST_FULL_HIDDEN - GHOST_MIN_HIDDEN)));
  return t * t * (3 - 2 * t);
}

/**
 * For each distance out from the boat toward (x, z): the steepest slope anything on the way asks of
 * a line from the hull. One walk serves every distance the camera might take along that bearing.
 */
function sightSlopes(skyline: Skyline, boat: Point, x: number, z: number): number[] {
  const length = Math.hypot(x - boat.x, z - boat.z) || 1;
  const ux = (x - boat.x) / length;
  const uz = (z - boat.z) / length;
  const slopes: number[] = [];
  let steepest = 0;
  for (let k = 0; SIGHT_FROM + k * SIGHT_STEP < length + SIGHT_STEP; k++) {
    const s = SIGHT_FROM + k * SIGHT_STEP;
    const top = skyline.heightAt(boat.x + ux * s, boat.z + uz * s);
    if (top > 0) steepest = Math.max(steepest, (top + SIGHT_CLEARANCE - HULL_Y) / s);
    slopes.push(steepest);
  }
  return slopes;
}

/** How high the eye must be at (x, z) to see the boat over what stands between. */
function sightHeight(slopes: number[], boat: Point, x: number, z: number): number {
  const length = Math.hypot(x - boat.x, z - boat.z);
  const k = Math.min(slopes.length - 1, Math.floor((length - SIGHT_FROM) / SIGHT_STEP));
  return k < 0 ? 0 : HULL_Y + slopes[k]! * length;
}

/** The smallest pitch/distance correction on one fixed bearing `yaw`. */
function clearOnBearing(
  pose: CameraPose,
  yaw: number,
  boat: Point,
  skyline: Skyline,
  seeBoat: boolean,
): { pitch: number; distance: number; eye: Point3 } | null {
  const sx = Math.sin(yaw);
  const sz = Math.cos(yaw);
  const tan = Math.tan(pose.pitch);
  const cap = Math.max(pose.pitch, horizonPitch(pose.fov));
  const farthest = Math.cos(pose.pitch) * pose.distance;
  const slopes = sightSlopes(skyline, boat, pose.targetX + sx * farthest, pose.targetZ + sz * farthest);
  const nearest = Math.min(
    pose.distance,
    seeBoat ? Math.max(NEAREST, pose.distance * SIGHT_NEAREST) : NEAREST,
  );
  let best: { pitch: number; distance: number; eye: Point3 } | null = null;
  let bestCost = Infinity;
  for (let h = farthest; h > 0; h -= STEP) {
    // Anything closer in costs at least this much for coming closer alone.
    if (((pose.distance - h / Math.cos(cap)) / pose.distance) * 2 >= bestCost) break;
    if (h / Math.cos(cap) < nearest - 1e-6) break;
    const x = pose.targetX + sx * h;
    const z = pose.targetZ + sz * h;
    const own = pose.targetY + tan * h;
    const seen = seeBoat ? Math.max(own, sightHeight(slopes, boat, x, z)) : own;
    // Already too high to be the answer: no need to look for the floor.
    if (Math.atan2(seen - pose.targetY, h) > cap + 1e-6) continue;
    // Rock standing higher than the tilt allows, right where the eye would be: cheap to rule out.
    if (skyline.heightAt(x, z) + EYE_CLEARANCE > pose.targetY + Math.tan(cap) * h + 1e-6) continue;
    const floor = skyline.floorAt(x, z, EYE_CLEARANCE, FLOOR_SLOPE, own);
    const y = Math.max(seen, floor);
    const pitch = y > own ? Math.atan2(y - pose.targetY, h) : pose.pitch;
    const distance = h / Math.cos(pitch);
    if (pitch > cap + 1e-6 || distance > pose.distance + 1e-6 || distance < nearest - 1e-6) continue;
    const lift = pitch - pose.pitch;
    const pull = pose.distance - distance;
    const cost = lift * 4 + (pull / pose.distance) * 2;
    if (cost < bestCost) {
      bestCost = cost;
      best = { pitch: lift, distance: pull, eye: { x, y, z } };
    }
    if (cost < 1e-6) break;
  }
  return best;
}

/**
 * The smallest correction that keeps the eye out of rock and, if it can, keeps the boat in sight.
 * Tries the player's own bearing first; when a narrow tower or stack blocks the line of sight,
 * swings sideways up to `MAX_YAW_SWING` (favouring `preferredYaw`'s side to avoid flipping).
 */
export function clearTarget(
  pose: CameraPose,
  boat: Point & { yaw?: number },
  skyline: Skyline,
  preferredYaw = 0,
): CameraClear {
  const cap = Math.max(pose.pitch, horizonPitch(pose.fov));
  const straight = clearOnBearing(pose, pose.yaw, boat, skyline, true);
  if (
    straight &&
    (straight.distance <= pose.distance * 0.08 ||
      boatHiddenShare(straight.eye, boat, skyline, SIDE_CLEAR_HIDDEN) <= SIDE_CLEAR_HIDDEN)
  ) {
    return { pitch: straight.pitch, distance: straight.distance, yaw: 0 };
  }

  // Check the arc from the boat's straight line to `yaw` so the camera never cuts through a roof
  // or tower while easing sideways into the clear lane.
  const searchSide = (sign: 1 | -1): CameraClear | null => {
    let anyFallback: CameraClear | null = null;
    for (let mag = YAW_STEP; mag <= MAX_YAW_SWING + 1e-6; mag += YAW_STEP) {
      const offset = sign * mag;
      const cand = clearOnBearing(pose, pose.yaw + offset, boat, skyline, true);
      if (!cand) {
        const h = Math.cos(pose.pitch) * pose.distance;
        const ex = pose.targetX + Math.sin(pose.yaw + offset) * h;
        const ez = pose.targetZ + Math.cos(pose.yaw + offset) * h;
        if (skyline.heightAt(ex, ez) + EYE_CLEARANCE > pose.targetY + Math.tan(cap) * h) return anyFallback;
        continue;
      }
      if (boatHiddenShare(cand.eye, boat, skyline, SIDE_CLEAR_HIDDEN) <= SIDE_CLEAR_HIDDEN) {
        const hit = { pitch: cand.pitch, distance: cand.distance, yaw: offset };
        if (cand.pitch <= 0.06 && cand.distance <= pose.distance * 0.22) return hit;
        if (!anyFallback) anyFallback = hit;
      }
    }
    return anyFallback;
  };
  const pos = searchSide(1);
  const neg = searchSide(-1);
  if (pos && neg) {
    const pref = Math.abs(preferredYaw) > 0.05 ? Math.sign(preferredYaw) : 0;
    if (pref > 0 && pos.yaw <= Math.abs(neg.yaw) + SIDE_HYSTERESIS) return pos;
    if (pref < 0 && Math.abs(neg.yaw) <= pos.yaw + SIDE_HYSTERESIS) return neg;
    return pos.yaw <= Math.abs(neg.yaw) ? pos : neg;
  }
  if (pos) return pos;
  if (neg) return neg;

  const fallback = clearOnBearing(pose, pose.yaw, boat, skyline, false);
  return fallback
    ? { pitch: fallback.pitch, distance: fallback.distance, yaw: 0 }
    : { pitch: cap - pose.pitch, distance: Math.max(0, pose.distance - NEAREST), yaw: 0 };
}

/** One step from `now` toward `to`: eased, and never faster than `speed` a second. */
function ease(now: number, to: number, dt: number, rate: number, speed: number): number {
  const step = (to - now) * (1 - Math.exp(-dt * rate));
  return now + Math.max(-speed * dt, Math.min(speed * dt, step));
}

/**
 * The pose to draw: quick to get out of the way, slow to settle back, and never a step between two
 * frames. Pass no state (the first frame, a still picture) to go straight there.
 */
export function clearCamera(
  pose: CameraPose,
  boat: Point & { yaw?: number },
  skyline: Skyline,
  state: CameraClear | null,
  dt: number,
): { pose: CameraPose; state: CameraClear } {
  const target = clearTarget(pose, boat, skyline, state?.yaw ?? 0);
  const next = state
    ? {
        pitch:
          target.pitch > state.pitch
            ? ease(state.pitch, target.pitch, dt, 6, 0.6)
            : ease(state.pitch, target.pitch, dt, 2, 0.3),
        distance:
          target.distance > state.distance
            ? ease(state.distance, target.distance, dt, 6, 9)
            : ease(state.distance, target.distance, dt, 2, 4),
        yaw:
          Math.abs(target.yaw) > Math.abs(state.yaw)
            ? ease(state.yaw, target.yaw, dt, 4.5, 0.7)
            : ease(state.yaw, target.yaw, dt, 2.2, 0.45),
      }
    : target;
  const yaw = pose.yaw + next.yaw;
  const pitch = pose.pitch + next.pitch;
  const distance = Math.max(Math.min(NEAREST, pose.distance), pose.distance - next.distance);
  const horiz = Math.cos(pitch) * distance;
  const eyeX = pose.targetX + Math.sin(yaw) * horiz;
  const eyeZ = pose.targetZ + Math.cos(yaw) * horiz;
  // While it is still on its way, the floor alone keeps the eye out of rock.
  const boomY = pose.targetY + Math.sin(pitch) * distance;
  const eyeY = skyline.floorAt(eyeX, eyeZ, EYE_CLEARANCE, FLOOR_SLOPE, boomY);
  // If clearing a nearby roof or cliff lifts the eye higher than `cap`, raise the look target by
  // the excess so the camera stays clear of solid rock without pushing the horizon and sky away.
  const cap = Math.max(pose.pitch, horizonPitch(pose.fov));
  const targetY = eyeY > boomY + 1e-6 ? Math.max(pose.targetY, eyeY - Math.tan(cap) * horiz) : pose.targetY;
  const close = Math.max(0, Math.min(1, (6.2 - distance) / (6.2 - NEAREST)));
  // Smoothly widen FOV and bias the look target slightly toward the cleared obstacle while swung
  // sideways so the boat sits cleanly on the open-bay side and the tower/village stays inside the
  // narrow portrait frame without cropping or losing sky. Eases back to 0 once clear.
  const swingMag = Math.max(0, Math.min(1, Math.abs(next.yaw) / SWING_FOV_AT));
  const swingT = swingMag * swingMag * (3 - 2 * swingMag);
  const swingFov = swingT * SWING_FOV_MAX;
  const swingPan = -Math.sign(next.yaw) * swingT * SWING_PAN_MAX;
  // Camera right vector R = F × Up = (cos(yaw), 0, -sin(yaw)).
  const targetX = pose.targetX + Math.cos(yaw) * swingPan;
  const targetZ = pose.targetZ - Math.sin(yaw) * swingPan;
  return {
    pose: {
      ...pose,
      yaw,
      targetX,
      targetY,
      targetZ,
      pitch,
      distance,
      fov: pose.fov + close * 8 + swingFov,
      eyeX,
      eyeY,
      eyeZ,
    },
    state: next,
  };
}
