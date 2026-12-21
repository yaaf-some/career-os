import {
  abs,
  atan,
  clamp,
  cos,
  Fn,
  float,
  If,
  instancedArray,
  instanceIndex,
  length,
  normalize,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import {
  type BufferGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  OctahedronGeometry,
  Vector2,
  type WebGPURenderer,
} from 'three/webgpu';
import type { Backend } from '../engine/bridge';
import type { SonarState } from '../engine/sonar';

/**
 * GPU Compute Bioluminescent Fish & Anomaly Boids (`ADR-049`, `W3d`):
 * - 320 fish/anomalies rendered in **1 single InstancedMesh draw call** with vertex tail wiggle
 * - WebGPU path: `instancedArray` + `renderer.compute()` with zero CPU readback
 * - WebGL 2 fallback: lightweight CPU buffer update into the same `StorageInstancedBufferAttribute`
 * - Schools orbit fishing grounds, part radially around the hull, and flare bright when crossed by
 *   an active sonar pulse (fed into selective MRT emissive bloom).
 */

export const BOID_COUNT = 320;

const SCHOOL_CENTERS: readonly { x: number; z: number }[] = [
  { x: -1.8, z: 3.1 },
  { x: 2.9, z: 2.3 },
  { x: 3.8, z: -1.4 },
  { x: -1.2, z: -2.4 },
  { x: 1.0, z: -3.2 },
  { x: 0.4, z: 4.3 },
  { x: 6.8, z: -2.6 },
  { x: -3.2, z: 0.6 },
];

export type BoidsSystem = {
  mesh: InstancedMesh;
  geometry: BufferGeometry;
  material: MeshStandardNodeMaterial;
  update: (
    renderer: WebGPURenderer,
    boatX: number,
    boatZ: number,
    sonar: SonarState,
    elapsedSec: number,
    dt: number,
  ) => void;
  dispose: () => void;
};

export function createBoidsSystem(backend: Backend, fish: BufferGeometry | null = null): BoidsSystem {
  const posInit = new Float32Array(BOID_COUNT * 4);
  const anchorInit = new Float32Array(BOID_COUNT * 4);

  for (let i = 0; i < BOID_COUNT; i++) {
    const center = SCHOOL_CENTERS[i % SCHOOL_CENTERS.length];
    const ang = ((i * 137.508) % 360) * (Math.PI / 180);
    const orbitR = 0.48 + (((i * 29) % 100) / 100) * 1.45;
    const depth = -0.34 - (((i * 17) % 100) / 100) * 0.92;
    const speed = (0.75 + ((i * 13) % 60) / 100) * (i % 2 === 0 ? 1 : -1);

    posInit[i * 4] = center.x + Math.cos(ang) * orbitR;
    posInit[i * 4 + 1] = depth;
    posInit[i * 4 + 2] = center.z + Math.sin(ang) * orbitR;
    posInit[i * 4 + 3] = -ang + (speed > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);

    anchorInit[i * 4] = center.x;
    anchorInit[i * 4 + 1] = center.z;
    anchorInit[i * 4 + 2] = orbitR;
    anchorInit[i * 4 + 3] = speed;
  }

  const posBuffer = instancedArray(posInit, 'vec4');
  const anchorBuffer = instancedArray(anchorInit, 'vec4');

  const uTime = uniform(0);
  const uDt = uniform(1 / 60);
  const uBoat = uniform(new Vector2(0.3, 1.5));
  const uSonarOrigin = uniform(new Vector2(0, 0));
  const uSonarRadius = uniform(-99);
  const uSonarIntensity = uniform(0);

  // GPU Compute Kernel (WebGPU only; WebGL2 uses CPU update below)
  const computeBoids =
    backend === 'webgpu'
      ? Fn(() => {
          const p = posBuffer.element(instanceIndex);
          const anc = anchorBuffer.element(instanceIndex);
          const idxF = float(instanceIndex);

          const ang = uTime.mul(anc.w).add(idxF.mul(2.39996));
          const targetXZ = vec2(anc.x.add(cos(ang).mul(anc.z)), anc.y.add(sin(ang).mul(anc.z)));

          const curXZ = vec2(p.x, p.z);
          const toTarget = targetXZ.sub(curXZ);
          const stepVec = toTarget.mul(clamp(uDt.mul(2.8), 0, 1)).toVar();

          // Radial hull avoidance: fish part smoothly around the trawler
          const fromBoat = curXZ.sub(uBoat);
          const boatDist = length(fromBoat);
          If(boatDist.lessThan(float(2.9)).and(boatDist.greaterThan(float(0.01))), () => {
            const flee = normalize(fromBoat).mul(float(1).sub(boatDist.div(2.9)).mul(uDt.mul(5.2)));
            stepVec.addAssign(flee);
          });

          const nextXZ = curXZ.add(stepVec);
          const nextY = float(-0.34)
            .sub(idxF.mod(float(11)).mul(0.08))
            .add(sin(uTime.mul(1.8).add(idxF)).mul(0.06));
          const heading = atan(stepVec.y.negate(), stepVec.x);

          p.assign(vec4(nextXZ.x, nextY, nextXZ.y, heading));
        })().compute(BOID_COUNT)
      : null;

  // the pipeline fish when it loaded (0.30 long, +X nose), else the stretched octahedron
  const geometry = fish ?? new OctahedronGeometry(0.082, 0).scale(1.85, 0.52, 0.42);

  const material = new MeshStandardNodeMaterial({
    color: 0x5ca8ab,
    roughness: 0.52,
    metalness: 0.08,
  });

  const boidData = posBuffer.toAttribute();
  const bPos = boidData.xyz;
  const bYaw = boidData.w;

  // Vertex tail wiggle + Y rotation + world translation
  const tailMask = smoothstep(float(0.02), float(-0.14), positionLocal.x);
  const wiggle = sin(uTime.mul(11.0).add(bYaw.mul(4.0)))
    .mul(0.032)
    .mul(tailMask);
  const lx = positionLocal.x;
  const ly = positionLocal.y;
  const lz = positionLocal.z.add(wiggle);

  const cY = cos(bYaw);
  const sY = sin(bYaw);
  const rx = lx.mul(cY).add(lz.mul(sY));
  const rz = lx.mul(sY.negate()).add(lz.mul(cY));

  material.positionNode = vec3(rx.add(bPos.x), ly.add(bPos.y), rz.add(bPos.z));

  // Bioluminescent glow + dramatic sonar ping flare (bloomed via MRT emissive target)
  const dSonar = length(vec2(bPos.x, bPos.z).sub(uSonarOrigin));
  const sonarHit = smoothstep(float(1.45), float(0.1), abs(dSonar.sub(uSonarRadius))).mul(uSonarIntensity);
  const baseBio = vec3(0.08, 0.36, 0.38).mul(float(0.28));
  const flareColor = vec3(0.32, 0.96, 0.88).mul(sonarHit.mul(2.4));
  material.emissiveNode = baseBio.add(flareColor);

  const mesh = new InstancedMesh(geometry, material, BOID_COUNT);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;

  // Identity instance matrices so vertex shader owns world transforms cleanly
  const ident = new Matrix4().identity();
  for (let i = 0; i < BOID_COUNT; i++) {
    mesh.setMatrixAt(i, ident);
  }
  mesh.instanceMatrix.needsUpdate = true;

  const cpuStep = (boatX: number, boatZ: number, t: number, dt: number) => {
    const arr = posBuffer.value.array as Float32Array;
    const mixAmt = Math.min(1, dt * 2.8);
    for (let i = 0; i < BOID_COUNT; i++) {
      const i4 = i * 4;
      const ax = anchorInit[i4];
      const az = anchorInit[i4 + 1];
      const r = anchorInit[i4 + 2];
      const spd = anchorInit[i4 + 3];
      const ang = t * spd + i * 2.39996;
      const tx = ax + Math.cos(ang) * r;
      const tz = az + Math.sin(ang) * r;

      let sx = (tx - arr[i4]) * mixAmt;
      let sz = (tz - arr[i4 + 2]) * mixAmt;

      const fx = arr[i4] - boatX;
      const fz = arr[i4 + 2] - boatZ;
      const bd = Math.hypot(fx, fz);
      if (bd < 2.9 && bd > 0.01) {
        const flee = ((1 - bd / 2.9) * dt * 5.2) / bd;
        sx += fx * flee;
        sz += fz * flee;
      }

      arr[i4] += sx;
      arr[i4 + 1] = -0.34 - (i % 11) * 0.08 + Math.sin(t * 1.8 + i) * 0.06;
      arr[i4 + 2] += sz;
      arr[i4 + 3] = Math.atan2(-sz, sx);
    }
    posBuffer.value.needsUpdate = true;
  };

  return {
    mesh,
    geometry,
    material,
    update: (renderer, boatX, boatZ, sonar, elapsedSec, dt) => {
      uTime.value = elapsedSec;
      uDt.value = Math.min(0.05, Math.max(0.001, dt));
      uBoat.value.set(boatX, boatZ);
      uSonarOrigin.value.set(sonar.originX, sonar.originZ);
      uSonarRadius.value = sonar.active ? sonar.radius : -99;
      uSonarIntensity.value = sonar.active ? sonar.intensity : 0;

      if (computeBoids) {
        renderer.compute(computeBoids);
      } else if (dt > 0) {
        cpuStep(boatX, boatZ, elapsedSec, Math.min(0.05, dt));
      }
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
