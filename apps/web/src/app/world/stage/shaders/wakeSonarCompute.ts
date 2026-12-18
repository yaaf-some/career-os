import {
  abs,
  clamp,
  dot,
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
import { BowTrail, CpuWakeField, CREST_RADIUS, PARTING, WAKE_WORLD_SIZE } from '../engine/wakeField';

/**
 * 128x128 30 Hz Boat-Centered Wake & Sonar Interaction Field (`ADR-049`, `exp/ocean-lut-gpu-opt`):
 * - WebGPU backend: zero-copy ping-pong `StorageTexture(128, 128)` with 2D `[8, 8, 1]` workgroups
 *   (`renderer.compute(activeKernel, [16, 16, 1])` — eliminates the redundant copy pass and improves
 *   2D L1 cache locality on the 5-tap Laplacian)
 * - WebGL 2 fallback: lightweight `CpuWakeField` (`64x64` `DataTexture`, >= 4x4 block-aligned)
 *
 * Channel R = persistent prop wash, B = instantaneous bow waves (`0..1`)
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
        dataTex.image.data = cpu.data;
        uOrigin.value.set(cpu.originX, cpu.originZ);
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
  const trail = new BowTrail();
  const crests = trail.crests.map(() => ({
    port: uniform(new Vector2()),
    starboard: uniform(new Vector2()),
    strength: uniform(0),
  }));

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
      const parting = float(0).toVar();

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

        const decayR = exp(uStepDt.mul(-0.69));
        const decayG = exp(uStepDt.mul(-4.2));
        // Round down like the byte CPU field so dim traces cannot stick at one code value.
        rVal.assign(
          c.x
            .mul(0.88)
            .add(lapR.mul(0.12))
            .mul(decayR)
            .sub(0.5 / 255),
        );
        gVal.assign(c.y.mul(decayG).sub(0.5 / 255));
        parting.assign(c.w.mul(exp(uStepDt.mul(-PARTING.recovery))).sub(0.5 / 255));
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
      const sternPulse = float(1)
        .sub(smoothstep(float(0.05), float(0.88), dStern))
        .mul(0.92)
        .mul(wakeAmp);

      const rel = wPos.sub(uBoat);
      const vBand = float(0).toVar();
      for (const c of crests) {
        for (const point of [c.port, c.starboard]) {
          const delta = wPos.sub(point);
          const weight = float(1).sub(dot(delta, delta).div(CREST_RADIUS ** 2));
          vBand.assign(max(vBand, weight.mul(c.strength)));
        }
      }
      rVal.assign(max(rVal, sternPulse));

      // Stamp expanding bioluminescent sonar shockwave into channel G
      const dSonar = length(wPos.sub(uSonarOrigin));
      const sonarRing = float(1)
        .sub(smoothstep(float(0.05), float(0.95), abs(dSonar.sub(uSonarRadius))))
        .mul(uSonarIntensity);
      gVal.assign(max(gVal, sonarRing));

      const bow = rel.sub(uBoatHeading.mul(PARTING.lead));
      const d2 = bow.x.mul(bow.x).add(bow.y.mul(bow.y));
      const pressure = max(0, float(1).sub(d2.div(PARTING.radius ** 2)));
      const split = pressure.mul(pressure).mul(clamp(wakeAmp.mul(2.7), 0, 1));
      textureStore(dstTex, dstCoord, vec4(clamp(rVal, 0, 1), clamp(gVal, 0, 1), vBand, max(parting, split)));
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
      uBoatHeading.value.set(Math.cos(boat.yaw), -Math.sin(boat.yaw));
      uBoatSpeed.value = boat.speed;
      uSonarOrigin.value.set(sonar.originX, sonar.originZ);
      uSonarRadius.value = sonar.active ? sonar.radius : -99;
      uSonarIntensity.value = sonar.active ? sonar.intensity : 0;
      uStepDt.value = stepDt;
      trail.step(boat, stepDt);
      for (let i = 0; i < crests.length; i++) {
        const c = trail.crests[i];
        crests[i].port.value.set(c.x + c.dx, c.z + c.dz);
        crests[i].starboard.value.set(c.x - c.dx, c.z - c.dz);
        crests[i].strength.value = c.strength;
      }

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
