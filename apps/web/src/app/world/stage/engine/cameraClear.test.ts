import { describe, expect, it } from 'vitest';
import { computeCameraPose } from '../bay';
import { type CameraClear, clearCamera } from './cameraClear';
import { Skyline } from './skyline';

const PORTRAIT = 393 / 852;
/** A square block of rock: walls and a flat top. Placed far from the middle of any map on purpose. */
function block(skyline: Skyline, x: number, z: number, half: number, height: number) {
  const at = (i: number, y: number) => ({
    x: x + (i === 1 || i === 2 ? half : -half),
    y,
    z: z + (i >= 2 ? half : -half),
  });
  for (let i = 0; i < 4; i++) {
    skyline.addTriangle(at(i, 0), at((i + 1) % 4, 0), at(i, height));
    skyline.addTriangle(at((i + 1) % 4, 0), at((i + 1) % 4, height), at(i, height));
  }
  skyline.addTriangle(at(0, height), at(1, height), at(2, height));
  skyline.addTriangle(at(0, height), at(2, height), at(3, height));
}
/** The boat at (200, 200) with the camera to the south (+z). */
const base = (yaw = 0) => computeCameraPose(200, 200, yaw, 0.34, PORTRAIT);
/** True when the straight line from the eye to the hull passes over every column. */
function seesBoat(skyline: Skyline, pose: ReturnType<typeof base>) {
  for (let t = 0; t < 0.9; t += 0.02) {
    const x = pose.eyeX + (pose.targetX - pose.eyeX) * t;
    const y = pose.eyeY + (pose.targetY - pose.eyeY) * t;
    const z = pose.eyeZ + (pose.targetZ - pose.eyeZ) * t;
    if (skyline.heightAt(x, z) > y) return false;
  }
  return true;
}

describe('camera clear of solid scenery', () => {
  it('leaves open water alone', () => {
    const pose = base();
    expect(clearCamera(pose, new Skyline(), null, 0).pose).toEqual(pose);
  });

  it('rises to look over low rock behind the boat', () => {
    const skyline = new Skyline();
    block(skyline, 200, 207, 2, 4);
    const { pose } = clearCamera(base(), skyline, null, 0);
    expect(pose.pitch).toBeGreaterThan(0.34);
    expect(pose.distance).toBeCloseTo(base().distance);
    expect(seesBoat(skyline, pose)).toBe(true);
  });

  it('comes closer in front of a cliff too tall to look over', () => {
    const skyline = new Skyline();
    block(skyline, 200, 209, 3, 25);
    const { pose } = clearCamera(base(), skyline, null, 0);
    expect(pose.distance).toBeLessThan(base().distance);
    expect(pose.eyeZ).toBeLessThan(206);
    expect(seesBoat(skyline, pose)).toBe(true);
  });

  it('never puts the eye in rock through a whole orbit, and moves without jumps', () => {
    const skyline = new Skyline();
    block(skyline, 205, 200, 2.5, 9);
    block(skyline, 198, 205, 2, 5);
    block(skyline, 193, 196, 3, 18);
    let state: CameraClear | null = null;
    let last: ReturnType<typeof base> | null = null;
    // One turn in six seconds, as quick as a swipe.
    for (let i = 0; i <= 360; i++) {
      const next = clearCamera(base((i / 360) * Math.PI * 2), skyline, state, 1 / 60);
      state = next.state;
      const { pose } = next;
      expect(pose.eyeY, `frame ${i}`).toBeGreaterThan(skyline.heightAt(pose.eyeX, pose.eyeZ) + 0.3);
      if (last) {
        const moved = Math.hypot(pose.eyeX - last.eyeX, pose.eyeY - last.eyeY, pose.eyeZ - last.eyeZ);
        expect(moved, `frame ${i}`).toBeLessThan(1.6);
      }
      last = pose;
    }
  });

  it('eases back once the rock is gone', () => {
    const skyline = new Skyline();
    block(skyline, 200, 207, 2, 4);
    const lifted = clearCamera(base(), skyline, null, 0);
    const after = clearCamera(base(), new Skyline(), lifted.state, 1 / 60);
    expect(after.pose.pitch).toBeGreaterThan(0.34);
    expect(after.pose.pitch).toBeLessThan(lifted.pose.pitch);
    let state = after.state;
    for (let i = 0; i < 240; i++) state = clearCamera(base(), new Skyline(), state, 1 / 60).state;
    expect(state.pitch).toBeLessThan(0.01);
  });
});
