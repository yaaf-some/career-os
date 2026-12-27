import { describe, expect, it } from 'vitest';
import {
  clampDockPan,
  computeDockCameraPose,
  DOCK_PAN_MAX,
  DOCK_PAN_MIN,
  DOCK_STATIONS,
} from '../app/world/stage/dockPose';

describe('dockPose', () => {
  it('clamps pan yaw inside safe hut bounds and ignores non-finite values', () => {
    expect(clampDockPan(Number.NaN)).toBe(0);
    expect(clampDockPan(99)).toBe(DOCK_PAN_MAX);
    expect(clampDockPan(-99)).toBe(DOCK_PAN_MIN);
    expect(clampDockPan(0.12)).toBe(0.12);
  });

  it('frames portrait phones with wider vertical FOV and lower eye height than desktop', () => {
    const phone = computeDockCameraPose(0, 390 / 844);
    const desktop = computeDockCameraPose(0, 1440 / 900);
    expect(phone.eyeY).toBeLessThan(desktop.eyeY);
    expect(phone.fov).toBeGreaterThanOrEqual(desktop.fov);
    expect(phone.fov).toBeGreaterThanOrEqual(52);
    expect(phone.fov).toBeLessThanOrEqual(62);
  });

  it('smoothly leans toward each interactive station', () => {
    const rest = computeDockCameraPose(0, 390 / 844);
    for (const st of DOCK_STATIONS) {
      const leaned = computeDockCameraPose(0, 390 / 844, st.id, 1);
      expect(leaned.eyeZ).toBeCloseTo(st.leanEye[2], 3);
      expect(leaned.targetX).toBeCloseTo(st.leanTarget[0], 3);
      // Haul is intentionally wider on portrait to keep all physical slots visible.
      expect(leaned.fov).toBeCloseTo(
        st.leanFov + (st.id === 'haul' ? (import.meta.env.VITE_HAUL_ART === 'true' ? 28 : 16) : 0),
        2,
      );
      expect(computeDockCameraPose(0, 1440 / 900, st.id, 1).fov).toBeCloseTo(st.leanFov, 3);
      expect(leaned.eyeZ).not.toBeCloseTo(rest.eyeZ, 2);
    }
  });
});
