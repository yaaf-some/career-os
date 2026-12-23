/**
 * Keeps the camera out of solid scenery. It rises to look over what stands between it and the boat,
 * comes closer when that is too tall, and eases back afterwards.
 *
 * Pure TypeScript — zero `three` imports.
 */
import type { CameraPose } from '../bay';
import type { Skyline } from './skyline';

/** Steepest the camera tilts to see over something before it comes closer instead. */
export const CLEAR_PITCH_MAX = 1.05;
/** Air kept above whatever is under the eye: well over the near plane's reach. */
export const EYE_CLEARANCE = 0.7;
const SIGHT_CLEARANCE = 0.35;
const NEAREST = 2.4;
const STEP = 0.35;
/** Orbit headings either side that are also looked at, so the camera starts moving early. */
const SPREAD = [-0.14, 0, 0.14];
/** Easing rates per second: quick to get out of the way, slow to settle back. */
const DODGE = 8;
const SETTLE = 1.8;

export type CameraClear = { pitch: number; distance: number; floor: number };

/** The pitch and distance this pose would need, with nothing eased. */
export function clearTarget(pose: CameraPose, skyline: Skyline): { pitch: number; distance: number } {
  const horiz = Math.cos(pose.pitch) * pose.distance;
  // Where along the boom the sight line would first need more than the steepest tilt.
  let blocked = Number.POSITIVE_INFINITY;
  let need = pose.pitch;
  for (const turn of SPREAD) {
    const sx = Math.sin(pose.yaw + turn);
    const sz = Math.cos(pose.yaw + turn);
    for (let s = 0.9; s <= horiz + STEP; s += STEP) {
      const top = skyline.heightAt(pose.targetX + sx * s, pose.targetZ + sz * s);
      if (top === 0) continue;
      const pitch = Math.atan2(top + SIGHT_CLEARANCE - pose.targetY, s);
      if (pitch > CLEAR_PITCH_MAX) blocked = Math.min(blocked, s);
      else need = Math.max(need, pitch);
    }
  }
  if (blocked === Number.POSITIVE_INFINITY) return { pitch: need, distance: pose.distance };
  const distance = Math.min(pose.distance, Math.max(NEAREST, (blocked - 0.6) / Math.cos(need)));
  return { pitch: need, distance };
}

/**
 * The pose to draw. `state` carries the easing between frames (pass `null` for a still frame or a
 * first one, which lands on the target at once).
 */
export function clearCamera(
  pose: CameraPose,
  skyline: Skyline,
  state: CameraClear | null,
  dt: number,
): { pose: CameraPose; state: CameraClear } {
  const target = clearTarget(pose, skyline);
  // Eased as offsets from the player's own pose, so their orbit, tilt and zoom stay immediate.
  const lift = target.pitch - pose.pitch;
  const pull = pose.distance - target.distance;
  const ease = (now: number, to: number) =>
    now + (to - now) * (1 - Math.exp(-dt * (to > now ? DODGE : SETTLE)));
  const pitchOff = state ? ease(state.pitch, lift) : lift;
  const distanceOff = state ? ease(state.distance, pull) : pull;
  const pitch = pose.pitch + pitchOff;
  const distance = Math.max(Math.min(NEAREST, pose.distance), pose.distance - distanceOff);

  const horiz = Math.cos(pitch) * distance;
  const eyeX = pose.targetX + Math.sin(pose.yaw) * horiz;
  const eyeZ = pose.targetZ + Math.cos(pose.yaw) * horiz;
  const boomY = pose.targetY + Math.sin(pitch) * distance;
  // Whatever the easing has not caught up with: the eye is lifted over it, never left inside.
  const top = skyline.heightAt(eyeX, eyeZ);
  const inside = top > 0 ? Math.max(0, top + EYE_CLEARANCE - boomY) : 0;
  const floor = state && inside < state.floor ? ease(state.floor, inside) : inside;
  const close = Math.max(0, Math.min(1, (6.2 - distance) / (6.2 - NEAREST)));

  return {
    pose: {
      ...pose,
      pitch,
      distance,
      fov: pose.fov + close * 8,
      eyeX,
      eyeY: boomY + floor,
      eyeZ,
    },
    state: { pitch: pitchOff, distance: distanceOff, floor },
  };
}
