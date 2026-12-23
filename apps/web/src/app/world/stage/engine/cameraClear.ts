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

/** How far down the upper half of the view the camera may tilt; the rest stays sky and horizon. */
const HORIZON = 0.75;
/** The closest the eye gets to what is under it: well over the camera's near plane. */
export const EYE_CLEARANCE = 0.7;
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

/** How far the camera is from the player's own view: extra tilt, and how much closer. */
export type CameraClear = { pitch: number; distance: number };
type Point = { x: number; z: number };

/** The steepest downward look that still leaves the horizon in the picture. */
export function horizonPitch(fov: number): number {
  return Math.atan(Math.tan((fov * Math.PI) / 360) * HORIZON);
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

/** The smallest correction that keeps the eye out of rock and, if it can, keeps the boat in sight. */
export function clearTarget(pose: CameraPose, boat: Point, skyline: Skyline): CameraClear {
  const sx = Math.sin(pose.yaw);
  const sz = Math.cos(pose.yaw);
  const tan = Math.tan(pose.pitch);
  const cap = Math.max(pose.pitch, horizonPitch(pose.fov));
  const farthest = Math.cos(pose.pitch) * pose.distance;
  const slopes = sightSlopes(skyline, boat, pose.targetX + sx * farthest, pose.targetZ + sz * farthest);
  // Both searches below walk the same bearing, so each floor is read off the scenery once.
  const floors = new Map<number, number>();
  const floorFor = (h: number, x: number, z: number) => {
    let floor = floors.get(h);
    if (floor === undefined) {
      const own = pose.targetY + tan * h;
      floor = skyline.floorAt(x, z, EYE_CLEARANCE, FLOOR_SLOPE, own);
      floors.set(h, floor);
    }
    return floor;
  };
  const search = (seeBoat: boolean): CameraClear | null => {
    const nearest = Math.min(
      pose.distance,
      seeBoat ? Math.max(NEAREST, pose.distance * SIGHT_NEAREST) : NEAREST,
    );
    let best: CameraClear | null = null;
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
      const y = Math.max(seen, floorFor(h, x, z));
      const pitch = y > own ? Math.atan2(y - pose.targetY, h) : pose.pitch;
      const distance = h / Math.cos(pitch);
      if (pitch > cap + 1e-6 || distance > pose.distance + 1e-6 || distance < nearest - 1e-6) continue;
      const lift = pitch - pose.pitch;
      const pull = pose.distance - distance;
      const cost = lift * 4 + (pull / pose.distance) * 2;
      if (cost < bestCost) {
        bestCost = cost;
        best = { pitch: lift, distance: pull };
      }
      if (cost < 1e-6) break;
    }
    return best;
  };
  return (
    search(true) ??
    search(false) ?? { pitch: cap - pose.pitch, distance: Math.max(0, pose.distance - NEAREST) }
  );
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
  boat: Point,
  skyline: Skyline,
  state: CameraClear | null,
  dt: number,
): { pose: CameraPose; state: CameraClear } {
  const target = clearTarget(pose, boat, skyline);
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
      }
    : target;
  const pitch = pose.pitch + next.pitch;
  const distance = Math.max(Math.min(NEAREST, pose.distance), pose.distance - next.distance);
  const horiz = Math.cos(pitch) * distance;
  const eyeX = pose.targetX + Math.sin(pose.yaw) * horiz;
  const eyeZ = pose.targetZ + Math.cos(pose.yaw) * horiz;
  // While it is still on its way, the floor alone keeps the eye out of rock.
  const boomY = pose.targetY + Math.sin(pitch) * distance;
  const eyeY = skyline.floorAt(eyeX, eyeZ, EYE_CLEARANCE, FLOOR_SLOPE, boomY);
  const close = Math.max(0, Math.min(1, (6.2 - distance) / (6.2 - NEAREST)));
  return {
    pose: { ...pose, pitch, distance, fov: pose.fov + close * 8, eyeX, eyeY, eyeZ },
    state: next,
  };
}
