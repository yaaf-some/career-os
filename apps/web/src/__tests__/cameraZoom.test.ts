import { describe, expect, it } from 'vitest';
import {
  BAY_ISLANDS,
  BOAT_START,
  CAM_ZOOM_MAX_SCALE,
  CAM_ZOOM_MIN_SCALE,
  clampCamDistScale,
  computeCameraPose,
  DEFAULT_CAM_DIST_SCALE,
  DEFAULT_ORBIT,
  HULL_RADIUS,
  LOOKDEV_PRESETS,
  projectWorldPoint,
  resolveLookdevCamDistScale,
  zoomScaleByFactor,
  zoomScaleByWheel,
} from '../app/world/stage/bay';

describe('camera zoom clamp and pose composition (#647)', () => {
  it('clamps camDistScale to [CAM_ZOOM_MIN_SCALE, CAM_ZOOM_MAX_SCALE] and guards non-finite values', () => {
    expect(clampCamDistScale(0)).toBe(CAM_ZOOM_MIN_SCALE);
    expect(clampCamDistScale(-2.5)).toBe(CAM_ZOOM_MIN_SCALE);
    expect(clampCamDistScale(0.1)).toBe(CAM_ZOOM_MIN_SCALE);
    expect(clampCamDistScale(CAM_ZOOM_MIN_SCALE)).toBe(CAM_ZOOM_MIN_SCALE);
    expect(clampCamDistScale(0.75)).toBeCloseTo(0.75);
    expect(clampCamDistScale(DEFAULT_CAM_DIST_SCALE)).toBe(DEFAULT_CAM_DIST_SCALE);
    expect(clampCamDistScale(CAM_ZOOM_MAX_SCALE)).toBe(CAM_ZOOM_MAX_SCALE);
    expect(clampCamDistScale(9)).toBe(CAM_ZOOM_MAX_SCALE);
    expect(clampCamDistScale(Number.NaN)).toBe(DEFAULT_CAM_DIST_SCALE);
    expect(clampCamDistScale(Number.POSITIVE_INFINITY)).toBe(DEFAULT_CAM_DIST_SCALE);
    expect(clampCamDistScale(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_CAM_DIST_SCALE);
  });

  it('resolves every look-dev preset camDistScale within the clamped zoom range', () => {
    expect(resolveLookdevCamDistScale(undefined)).toBe(DEFAULT_CAM_DIST_SCALE);
    expect(resolveLookdevCamDistScale(0.05)).toBe(CAM_ZOOM_MIN_SCALE);
    expect(resolveLookdevCamDistScale(4.0)).toBe(CAM_ZOOM_MAX_SCALE);

    for (const preset of LOOKDEV_PRESETS) {
      const resolved = resolveLookdevCamDistScale(preset.camDistScale);
      expect(resolved).toBeGreaterThanOrEqual(CAM_ZOOM_MIN_SCALE);
      expect(resolved).toBeLessThanOrEqual(CAM_ZOOM_MAX_SCALE);
    }

    const closeup = LOOKDEV_PRESETS.find((p) => p.id === 'boat-closeup');
    expect(closeup?.camDistScale).toBe(CAM_ZOOM_MIN_SCALE);
    expect(resolveLookdevCamDistScale(closeup?.camDistScale)).toBe(CAM_ZOOM_MIN_SCALE);
  });

  it('scales zoom multiplicatively for pinch and exponentially for wheel deltas with clamping', () => {
    // Pinch apart (prevDist / nextDist < 1) zooms in (smaller distance scale).
    const zoomedIn = zoomScaleByFactor(DEFAULT_CAM_DIST_SCALE, 0.7);
    expect(zoomedIn).toBeCloseTo(0.7);
    expect(zoomScaleByFactor(zoomedIn, 0.1)).toBe(CAM_ZOOM_MIN_SCALE);

    // Pinch together (factor > 1) zooms out.
    const zoomedOut = zoomScaleByFactor(DEFAULT_CAM_DIST_SCALE, 1.35);
    expect(zoomedOut).toBeCloseTo(1.35);
    expect(zoomScaleByFactor(zoomedOut, 10)).toBe(CAM_ZOOM_MAX_SCALE);

    // Non-positive or non-finite factors are ignored.
    expect(zoomScaleByFactor(0.8, 0)).toBeCloseTo(0.8);
    expect(zoomScaleByFactor(0.8, -1)).toBeCloseTo(0.8);
    expect(zoomScaleByFactor(0.8, Number.NaN)).toBeCloseTo(0.8);

    // Wheel up (deltaY < 0) zooms in; wheel down (deltaY > 0) zooms out.
    const wheelIn = zoomScaleByWheel(DEFAULT_CAM_DIST_SCALE, -120);
    const wheelOut = zoomScaleByWheel(DEFAULT_CAM_DIST_SCALE, 120);
    expect(wheelIn).toBeLessThan(DEFAULT_CAM_DIST_SCALE);
    expect(wheelOut).toBeGreaterThan(DEFAULT_CAM_DIST_SCALE);
    expect(zoomScaleByWheel(0.8, 0)).toBeCloseTo(0.8);
    expect(zoomScaleByWheel(0.8, Number.NaN)).toBeCloseTo(0.8);

    // Extreme wheel deltas are damped per event and still clamped.
    const singleHugeStep = zoomScaleByWheel(DEFAULT_CAM_DIST_SCALE, 10_000);
    expect(singleHugeStep).toBeLessThanOrEqual(CAM_ZOOM_MAX_SCALE);
    expect(singleHugeStep).toBeCloseTo(zoomScaleByWheel(DEFAULT_CAM_DIST_SCALE, 240));

    let repeatedOut = DEFAULT_CAM_DIST_SCALE;
    let repeatedIn = DEFAULT_CAM_DIST_SCALE;
    for (let i = 0; i < 20; i++) {
      repeatedOut = zoomScaleByWheel(repeatedOut, 240);
      repeatedIn = zoomScaleByWheel(repeatedIn, -240);
    }
    expect(repeatedOut).toBe(CAM_ZOOM_MAX_SCALE);
    expect(repeatedIn).toBe(CAM_ZOOM_MIN_SCALE);
  });

  it('composes zoom cleanly with orbit yaw/pitch on portrait and desktop without distorting framing', () => {
    const viewports: readonly [number, number][] = [
      [393, 852],
      [1440, 900],
      [1920, 1080],
    ];
    for (const [w, h] of viewports) {
      const aspect = w / h;
      const near = computeCameraPose(BOAT_START.x, BOAT_START.z, 0.65, 0.34, aspect, CAM_ZOOM_MIN_SCALE);
      const mid = computeCameraPose(BOAT_START.x, BOAT_START.z, 0.65, 0.34, aspect, DEFAULT_CAM_DIST_SCALE);
      const far = computeCameraPose(BOAT_START.x, BOAT_START.z, 0.65, 0.34, aspect, CAM_ZOOM_MAX_SCALE);

      expect(near.distance).toBeLessThan(mid.distance);
      expect(mid.distance).toBeLessThan(far.distance);

      // Out-of-range zoom values match clamped poses exactly.
      expect(computeCameraPose(BOAT_START.x, BOAT_START.z, 0.65, 0.34, aspect, 0.01)).toEqual(near);
      expect(computeCameraPose(BOAT_START.x, BOAT_START.z, 0.65, 0.34, aspect, 99)).toEqual(far);

      for (const pose of [near, mid, far]) {
        expect(pose.yaw).toBeCloseTo(0.65);
        expect(pose.pitch).toBeCloseTo(0.34);
        const eyeDist = Math.hypot(
          pose.eyeX - pose.targetX,
          pose.eyeY - pose.targetY,
          pose.eyeZ - pose.targetZ,
        );
        expect(eyeDist).toBeCloseTo(pose.distance, 5);
        const boatProj = projectWorldPoint(BOAT_START.x, 0.3, BOAT_START.z, pose, w, h);
        expect(boatProj.visible).toBe(true);
        expect(boatProj.x).toBeGreaterThan(0);
        expect(boatProj.x).toBeLessThan(w);
        expect(boatProj.y).toBeGreaterThan(0);
        expect(boatProj.y).toBeLessThan(h);
      }
    }
  });

  it('holds its distance with island rock behind the boat', () => {
    const open = computeCameraPose(BOAT_START.x, BOAT_START.z, 0, DEFAULT_ORBIT.pitch, 393 / 852);
    for (const island of BAY_ISLANDS.filter((i) => i.kind === 'stack' && i.z > 0)) {
      const boatZ = island.z - island.radius - HULL_RADIUS;
      const pose = computeCameraPose(island.x, boatZ, 0, DEFAULT_ORBIT.pitch, 393 / 852);
      expect(pose.distance).toBeCloseTo(open.distance);
      expect(pose.fov).toBeCloseTo(open.fov);
    }
  });

  it('keeps portrait near-rock retraction bounded and prevents excessive FOV jumps when orbiting', () => {
    const portraitAspect = 393 / 852;
    const basePose = computeCameraPose(
      BOAT_START.x,
      BOAT_START.z,
      DEFAULT_ORBIT.yaw,
      DEFAULT_ORBIT.pitch,
      portraitAspect,
      DEFAULT_CAM_DIST_SCALE,
    );

    for (const island of BAY_ISLANDS) {
      const boatZ = island.z - island.radius - HULL_RADIUS;
      for (const scale of [CAM_ZOOM_MIN_SCALE, DEFAULT_CAM_DIST_SCALE, CAM_ZOOM_MAX_SCALE]) {
        const pose = computeCameraPose(island.x, boatZ, 0, DEFAULT_ORBIT.pitch, portraitAspect, scale);
        expect(pose.pitch).toBeCloseTo(DEFAULT_ORBIT.pitch);
        expect(pose.distance).toBeGreaterThanOrEqual(2.65);
        // Gentle close-up FOV widening stays bounded at +8° instead of fisheye spiking.
        expect(pose.fov).toBeLessThanOrEqual(basePose.fov + 8.01);
        expect(pose.fov).toBeGreaterThanOrEqual(basePose.fov - 4.01);
      }
    }
  });
});
