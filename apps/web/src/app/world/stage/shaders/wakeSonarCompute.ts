import {
  abs,
  clamp,
  exp,
  Fn,
  float,
  If,
  instanceIndex,
  int,
  ivec2,
  length,
  max,
  smoothstep,
  textureLoad,
  textureStore,
  uint,
  uniform,
  uvec2,
  vec2,
  vec4,
} from 'three/tsl';
import {
  DataTexture,
  LinearFilter,
  RGBAFormat,
  StorageTexture,
  type Texture,
  UnsignedByteType,
  Vector2,
  type WebGPURenderer,
} from 'three/webgpu';
import type { BoatState } from '../engine/boatController';
import type { Backend } from '../engine/bridge';
import type { SonarState } from '../engine/sonar';
import { CpuWakeField, WAKE_WORLD_SIZE } from '../engine/wakeField';

/**
 * 128x128 30 Hz Boat-Centered Wake & Sonar Interaction Field (`ADR-049`, `W3d`):
 * - WebGPU backend: dual `StorageTexture(128, 128)` ping-pong compute passes (`renderer.compute()`)
 * - WebGL 2 fallback: lightweight `CpuWakeField` (`64x64` `DataTexture`, >= 4x4 block-aligned)
 *
 * Channel R = hull V-wake & prop wash (`0..1`)
 * Channel G = expanding bioluminescent sonar shockwave (`0..1`)
 */

const GPU_RES = 128;
const STEP_HZ = 1 / 30;

export type WakeSonarSystem = {
  texture: Texture;
  uOrigin: ReturnType<typeof uniform<'vec2'>>;
  uWorldSize: ReturnType<typeof uniform<'float'>>;
  update: (renderer: WebGPURenderer, boat: BoatState, sonar: SonarState, dt: number) => void;
  dispose: () => void;
};

export function createWakeSonarSystem(backend: Backend, initX: number, initZ: number): WakeSonarSystem {
  const uOrigin = uniform(new Vector2(initX, initZ));
  const uWorldSize = uniform(WAKE_WORLD_SIZE);

  if (backend !== 'webgpu') {
    const cpu = new CpuWakeField(initX, initZ);
    const dataTex = new DataTexture(cpu.data, cpu.size, cpu.size, RGBAFormat, UnsignedByteType);
    dataTex.magFilter = LinearFilter;
    dataTex.minFilter = LinearFilter;
    dataTex.needsUpdate = true;
    let accum = 0;

    return {
      texture: dataTex,
      uOrigin,
      uWorldSize,
      update: (_renderer, boat, sonar, dt) => {
        accum += dt;
        if (accum < STEP_HZ) return;
        const stepDt = Math.min(0.1, accum);
        accum = 0;
        cpu.step(boat, sonar, stepDt);
        uOrigin.value.set(cpu.originX, cpu.originZ);
        dataTex.needsUpdate = true;
      },
      dispose: () => {
        dataTex.dispose();
      },
    };
  }

  // --- WebGPU Compute Path (128x128 ping-pong StorageTexture @ 30 Hz) ---
  const texOut = new StorageTexture(GPU_RES, GPU_RES);
  const texState = new StorageTexture(GPU_RES, GPU_RES);

  const uShift = uniform(new Vector2(0, 0));
  const uBoat = uniform(new Vector2(initX, initZ));
  const uBoatHeading = uniform(new Vector2(Math.cos(-0.35), -Math.sin(-0.35)));
  const uBoatSpeed = uniform(0);
  const uSonarOrigin = uniform(new Vector2(0, 0));
  const uSonarRadius = uniform(0);
  const uSonarIntensity = uniform(0);
  const uStepDt = uniform(STEP_HZ);

  const cellSize = WAKE_WORLD_SIZE / GPU_RES;
  let originX = Math.round(initX / cellSize) * cellSize;
  let originZ = Math.round(initZ / cellSize) * cellSize;
  uOrigin.value.set(originX, originZ);

  const computeStep = Fn(() => {
    const gx = instanceIndex.mod(uint(GPU_RES));
    const gy = instanceIndex.div(uint(GPU_RES));
    const dstCoord = uvec2(gx, gy);

    const sx = int(gx).add(int(uShift.x));
    const sy = int(gy).add(int(uShift.y));

    const rVal = float(0).toVar();
    const gVal = float(0).toVar();

    const inBounds = sx
      .greaterThanEqual(int(1))
      .and(sx.lessThan(int(GPU_RES - 1)))
      .and(sy.greaterThanEqual(int(1)))
      .and(sy.lessThan(int(GPU_RES - 1)));

    If(inBounds, () => {
      const c = textureLoad(texState, ivec2(sx, sy));
      const cL = textureLoad(texState, ivec2(sx.sub(1), sy));
      const cR = textureLoad(texState, ivec2(sx.add(1), sy));
      const cD = textureLoad(texState, ivec2(sx, sy.sub(1)));
      const cU = textureLoad(texState, ivec2(sx, sy.add(1)));
      const lapR = cL.x.add(cR.x).add(cD.x).add(cU.x).mul(0.25);

      const decayR = exp(uStepDt.mul(-1.45));
      const decayG = exp(uStepDt.mul(-4.2));
      rVal.assign(c.x.mul(0.65).add(lapR.mul(0.35)).mul(decayR));
      gVal.assign(c.y.mul(decayG));
    });

    // World XZ position for this texel
    const uNorm = float(gx).add(0.5).div(float(GPU_RES)).sub(0.5);
    const vNorm = float(gy).add(0.5).div(float(GPU_RES)).sub(0.5);
    const wx = uOrigin.x.add(uNorm.mul(WAKE_WORLD_SIZE));
    const wz = uOrigin.y.add(vNorm.mul(WAKE_WORLD_SIZE));
    const wPos = vec2(wx, wz);

    // Stamp stern prop wash + angled V-wake lobes
    const wakeAmp = clamp(uBoatSpeed.div(3.8), 0, 1);
    const stern = uBoat.sub(uBoatHeading.mul(0.65));
    const dStern = length(wPos.sub(stern));
    const sternPulse = smoothstep(float(0.88), float(0.05), dStern).mul(0.92).mul(wakeAmp);

    const rel = wPos.sub(uBoat);
    const along = rel.x.mul(uBoatHeading.x).add(rel.y.mul(uBoatHeading.y));
    const side = abs(rel.x.mul(uBoatHeading.y.negate()).add(rel.y.mul(uBoatHeading.x)));
    const inWakeLen = smoothstep(float(0.22), float(-0.15), along).mul(
      smoothstep(float(-2.5), float(-0.3), along),
    );
    const vTarget = float(0.32).add(abs(along).mul(0.42));
    const vBand = smoothstep(float(0.38), float(0.02), abs(side.sub(vTarget)))
      .mul(inWakeLen)
      .mul(wakeAmp);
    rVal.assign(max(rVal, max(sternPulse, vBand.mul(0.85))));

    // Stamp expanding bioluminescent sonar shockwave into channel G
    const dSonar = length(wPos.sub(uSonarOrigin));
    const sonarRing = smoothstep(float(0.95), float(0.05), abs(dSonar.sub(uSonarRadius))).mul(
      uSonarIntensity,
    );
    gVal.assign(max(gVal, sonarRing));

    textureStore(texOut, dstCoord, vec4(clamp(rVal, 0, 1), clamp(gVal, 0, 1), float(0), float(1)));
  })().compute(GPU_RES * GPU_RES);

  const computeCopy = Fn(() => {
    const gx = instanceIndex.mod(uint(GPU_RES));
    const gy = instanceIndex.div(uint(GPU_RES));
    const val = textureLoad(texOut, ivec2(int(gx), int(gy)));
    textureStore(texState, uvec2(gx, gy), val);
  })().compute(GPU_RES * GPU_RES);

  let accum = 0;

  return {
    texture: texOut,
    uOrigin,
    uWorldSize,
    update: (renderer, boat, sonar, dt) => {
      accum += dt;
      if (accum < STEP_HZ) return;
      const stepDt = Math.min(0.1, accum);
      accum = 0;

      const shiftX = Math.round((boat.x - originX) / cellSize);
      const shiftZ = Math.round((boat.z - originZ) / cellSize);
      originX += shiftX * cellSize;
      originZ += shiftZ * cellSize;

      uOrigin.value.set(originX, originZ);
      uShift.value.set(shiftX, shiftZ);
      uBoat.value.set(boat.x, boat.z);
      uBoatHeading.value.set(Math.cos(boat.yaw), -Math.sin(boat.yaw));
      uBoatSpeed.value = boat.speed;
      uSonarOrigin.value.set(sonar.originX, sonar.originZ);
      uSonarRadius.value = sonar.active ? sonar.radius : -99;
      uSonarIntensity.value = sonar.active ? sonar.intensity : 0;
      uStepDt.value = stepDt;

      renderer.compute([computeStep, computeCopy]);
    },
    dispose: () => {
      texOut.dispose();
      texState.dispose();
    },
  };
}
