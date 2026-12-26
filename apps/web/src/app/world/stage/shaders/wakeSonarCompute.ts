import {
  abs,
  clamp,
  exp,
  Fn,
  float,
  globalId,
  If,
  int,
  ivec2,
  length,
  max,
  smoothstep,
  textureLoad,
  textureStore,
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
import {
  CpuWakeField,
  WAKE_ARM_START,
  WAKE_ARM_STRENGTH,
  WAKE_ARM_WIDTH,
  WAKE_DECAY,
  WAKE_GPU_DIFFUSION,
  WAKE_STERN_RADIUS,
  WAKE_STERN_STRENGTH,
  WAKE_WORLD_SIZE,
} from '../engine/wakeField';

/**
 * 128x128 30 Hz Boat-Centered Wake & Sonar Interaction Field (`ADR-049`, `exp/ocean-lut-gpu-opt`):
 * - WebGPU backend: zero-copy ping-pong `StorageTexture(128, 128)` with 2D `[8, 8, 1]` workgroups
 *   (`renderer.compute(activeKernel, [16, 16, 1])` — eliminates the redundant copy pass and improves
 *   2D L1 cache locality on the 5-tap Laplacian)
 * - WebGL 2 fallback: lightweight `CpuWakeField` (`64x64` `DataTexture`, >= 4x4 block-aligned)
 *
 * Channel R = hull V-wake & prop wash (`0..1`)
 * Channel G = expanding bioluminescent sonar shockwave (`0..1`)
 */

const GPU_RES = 128;
const WORKGROUP_2D = 8;
const DISPATCH_2D = [GPU_RES / WORKGROUP_2D, GPU_RES / WORKGROUP_2D, 1];
const STEP_HZ = 1 / 30;

export type WakeSonarSystem = {
  texture: Texture;
  uOrigin: ReturnType<typeof uniform<'vec2'>>;
  uWorldSize: ReturnType<typeof uniform<'float'>>;
  bindTextureNode: (node: { value: Texture }) => void;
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
      bindTextureNode: () => {},
      update: (_renderer, boat, sonar, dt) => {
        accum += dt;
        if (accum < STEP_HZ) return;
        const stepDt = Math.min(0.1, accum - (accum % STEP_HZ));
        accum %= STEP_HZ;
        cpu.step(boat, sonar, stepDt);
        uOrigin.value.set(cpu.originX, cpu.originZ);
        // The CPU field swaps its backing arrays; upload the same tick as uOrigin.
        dataTex.image.data = cpu.data;
        dataTex.needsUpdate = true;
      },
      dispose: () => {
        dataTex.dispose();
      },
    };
  }

  // --- WebGPU Compute Path (128x128 zero-copy ping-pong StorageTexture @ 30 Hz, 2D [8,8,1] tiles) ---
  const texA = new StorageTexture(GPU_RES, GPU_RES);
  const texB = new StorageTexture(GPU_RES, GPU_RES);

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

  const makeStepKernel = (srcTex: StorageTexture, dstTex: StorageTexture) =>
    Fn(() => {
      const gx = globalId.x;
      const gy = globalId.y;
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
        const c = textureLoad(srcTex, ivec2(sx, sy));
        const cL = textureLoad(srcTex, ivec2(sx.sub(1), sy));
        const cR = textureLoad(srcTex, ivec2(sx.add(1), sy));
        const cD = textureLoad(srcTex, ivec2(sx, sy.sub(1)));
        const cU = textureLoad(srcTex, ivec2(sx, sy.add(1)));
        const lapR = cL.x.add(cR.x).add(cD.x).add(cU.x).mul(0.25);

        const decayR = exp(uStepDt.mul(-WAKE_DECAY));
        const decayG = exp(uStepDt.mul(-4.2));
        rVal.assign(
          c.x
            .mul(1 - WAKE_GPU_DIFFUSION)
            .add(lapR.mul(WAKE_GPU_DIFFUSION))
            .mul(decayR),
        );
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
      const sternPulse = max(float(0), float(1).sub(dStern.div(WAKE_STERN_RADIUS)))
        .mul(WAKE_STERN_STRENGTH)
        .mul(wakeAmp);

      const rel = wPos.sub(uBoat);
      const along = rel.x.mul(uBoatHeading.x).add(rel.y.mul(uBoatHeading.y));
      const side = abs(rel.x.mul(uBoatHeading.y.negate()).add(rel.y.mul(uBoatHeading.x)));
      const inWakeLen = along.lessThan(float(0.2)).and(along.greaterThan(float(-2.4)));
      const vTarget = float(WAKE_ARM_START).add(abs(along).mul(0.42));
      const vBand = max(float(0), float(1).sub(abs(side.sub(vTarget)).div(WAKE_ARM_WIDTH)))
        .mul(max(float(0), float(1).sub(abs(along).div(2.6))))
        .mul(wakeAmp);
      rVal.assign(max(rVal, sternPulse));
      If(inWakeLen, () => {
        rVal.assign(max(rVal, vBand.mul(WAKE_ARM_STRENGTH)));
      });

      // Stamp expanding bioluminescent sonar shockwave into channel G
      const dSonar = length(wPos.sub(uSonarOrigin));
      const sonarRing = smoothstep(float(0.95), float(0.05), abs(dSonar.sub(uSonarRadius))).mul(
        uSonarIntensity,
      );
      gVal.assign(max(gVal, sonarRing));

      textureStore(dstTex, dstCoord, vec4(clamp(rVal, 0, 1), clamp(gVal, 0, 1), float(0), float(1)));
    })().computeKernel([WORKGROUP_2D, WORKGROUP_2D, 1]);

  const stepAtoB = makeStepKernel(texA, texB);
  const stepBtoA = makeStepKernel(texB, texA);

  let activeTex: StorageTexture = texA;
  let readFromA = true;
  const boundNodes = new Set<{ value: Texture }>();
  let accum = 0;

  return {
    get texture() {
      return activeTex;
    },
    uOrigin,
    uWorldSize,
    bindTextureNode: (node) => {
      boundNodes.add(node);
      node.value = activeTex;
    },
    update: (renderer, boat, sonar, dt) => {
      accum += dt;
      if (accum < STEP_HZ) return;
      const stepDt = Math.min(0.1, accum - (accum % STEP_HZ));
      accum %= STEP_HZ;

      const shiftX = Math.round((boat.x - originX) / cellSize);
      const shiftZ = Math.round((boat.z - originZ) / cellSize);
      originX += shiftX * cellSize;
      originZ += shiftZ * cellSize;

      uOrigin.value.set(originX, originZ);
      uShift.value.set(shiftX, shiftZ);
      uBoat.value.set(boat.x, boat.z);
      uBoatHeading.value.set(boat.vx, boat.vz).normalize();
      uBoatSpeed.value = boat.speed;
      uSonarOrigin.value.set(sonar.originX, sonar.originZ);
      uSonarRadius.value = sonar.active ? sonar.radius : -99;
      uSonarIntensity.value = sonar.active ? sonar.intensity : 0;
      uStepDt.value = stepDt;

      // Single zero-copy ping-pong dispatch (2D 16x16 grid of 8x8 tiles)
      if (readFromA) {
        renderer.compute(stepAtoB, DISPATCH_2D);
        activeTex = texB;
      } else {
        renderer.compute(stepBtoA, DISPATCH_2D);
        activeTex = texA;
      }
      readFromA = !readFromA;
      for (const n of boundNodes) {
        n.value = activeTex;
      }
    },
    dispose: () => {
      boundNodes.clear();
      texA.dispose();
      texB.dispose();
    },
  };
}
