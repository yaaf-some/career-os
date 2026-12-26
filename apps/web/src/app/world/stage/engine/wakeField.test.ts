import type { DataTexture, WebGPURenderer } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { createWakeSonarSystem } from '../shaders/wakeSonarCompute';
import { createBoatState } from './boatController';
import { createSonarState } from './sonar';
import { CpuWakeField, WAKE_WORLD_SIZE } from './wakeField';

const dt = 1 / 30;
const idleSonar = createSonarState();
const sample = (field: CpuWakeField, x: number, z: number) => {
  const i = Math.floor(((x - field.originX) / WAKE_WORLD_SIZE + 0.5) * field.size);
  const j = Math.floor(((z - field.originZ) / WAKE_WORLD_SIZE + 0.5) * field.size);
  return field.data[(j * field.size + i) * 4];
};

describe('world-space wake', () => {
  it('uploads the just-stepped field and its matching origin on every CPU tick', () => {
    const boat = { ...createBoatState(), x: 0, z: 0, vx: 3.6, vz: 0, speed: 3.6 };
    const wake = createWakeSonarSystem('webgl2', 0, 0);
    const field = new CpuWakeField(0, 0);
    for (let tick = 0; tick < 20; tick++) {
      boat.x += boat.vx * dt;
      field.step(boat, idleSonar, dt);
      wake.update({} as WebGPURenderer, boat, idleSonar, dt);
      expect((wake.texture as DataTexture).image.data).toEqual(field.data);
      expect(wake.uOrigin.value.x).toBe(field.originX);
    }
    wake.dispose();
  });

  it('leaves a quieter open center between visibly stronger aft wake arms', () => {
    const field = new CpuWakeField();
    const boat = { ...createBoatState(), x: 0, z: 0, vx: 3.6, vz: 0, speed: 3.6 };
    for (let tick = 0; tick < 90; tick++) {
      boat.x += boat.vx * dt;
      field.step(boat, idleSonar, dt);
    }
    // Old, diffused stern wash became a white solid wedge behind the moving hull.
    const arm = Math.max(sample(field, boat.x - 1.55, 0.75), sample(field, boat.x - 1.55, -0.75));
    const center = sample(field, boat.x - 1.55, 0.25);
    expect(arm).toBeGreaterThan(35);
    expect(center).toBeLessThan(arm * 0.6);
    expect(center).toBeLessThan(48);
  });

  it('ages a world-anchored trail through turning and stopping without disturbing sonar', () => {
    const field = new CpuWakeField();
    const boat = { ...createBoatState(), x: 0, z: 0, vx: 3.6, vz: 0, speed: 3.6 };
    for (let tick = 0; tick < 30; tick++) {
      boat.x += boat.vx * dt;
      field.step(boat, idleSonar, dt);
    }
    const x = boat.x - 1.5;
    const old = sample(field, x, 0.75);
    expect(old).toBeGreaterThan(25);
    Object.assign(boat, { vx: 0, vz: 3.6, yaw: Math.PI / 2 });
    boat.z += boat.vz * dt;
    field.step(boat, idleSonar, dt);
    expect(sample(field, x, 0.75)).toBeGreaterThan(old * 0.65);
    Object.assign(boat, { vx: 0, vz: 0, speed: 0 });
    const sonar = { ...idleSonar, active: true, radius: 2, intensity: 1 };
    for (let tick = 0; tick < 120; tick++) field.step(boat, sonar, dt);
    expect(sample(field, x, 0.75)).toBeLessThan(5);
    expect(field.data.some((value, idx) => idx % 4 === 1 && value > 100)).toBe(true);
  });
});
