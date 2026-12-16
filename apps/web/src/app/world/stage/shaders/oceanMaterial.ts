import {
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  mrt,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import {
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  PlaneGeometry,
  type Texture,
  Vector2,
} from 'three/webgpu';
import { BAY_ISLANDS, SDF_SMOOTH_K } from '../engine/sdf';
import { WAVE_COMPONENTS } from '../engine/swells';

/**
 * Stylized TSL Ocean (`ADR-049`, `W3d`):
 * - Quantized boat-following `128x128` grid snapped to vertex spacing (zero vertex swimming)
 * - 4-wave coastal directional swells sheltered by the analytical 2D Island SDF (`0.12..1.0`)
 * - Samples the `128x128` 30 Hz wake & sonar field (`R` = V-wake/prop wash, `G` = sonar ring)
 * - Dual-scrolling micro-ripple normals + Schlick Fresnel sky reflections
 * - Beer-Lambert thalassophobia depth-murk + SDF shoreline foam + lantern pool + selective sonar MRT
 */

export const OCEAN_SIZE = 88;
export const OCEAN_SEGMENTS = 128;
export const OCEAN_GRID_STEP = OCEAN_SIZE / OCEAN_SEGMENTS;

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;

/** Smooth minimum matching `sdf.ts` (`smin`) 1:1 in TSL. */
function tslSmin(a: FloatNode, b: FloatNode, k: number): FloatNode {
  const kf = float(k);
  const h = max(kf.sub(abs(a.sub(b))), float(0)).div(kf);
  return min(a, b).sub(h.mul(h).mul(kf).mul(0.25));
}

/** Analytical 2D Island SDF in TSL matching `islandSdf(x, z)` 1:1. */
export function tslIslandSdf(wxz: Vec2Node): FloatNode {
  let d: FloatNode | null = null;
  for (const isl of BAY_ISLANDS) {
    const dist = length(wxz.sub(vec2(isl.x, isl.z))).sub(float(isl.radius));
    d = d === null ? dist : tslSmin(d, dist, SDF_SMOOTH_K);
  }
  return d ?? float(10);
}

export type OceanUniforms = {
  uTime: ReturnType<typeof uniform<'float'>>;
  uSwell: ReturnType<typeof uniform<'float'>>;
  uDay: ReturnType<typeof uniform<'float'>>;
  uBelow: ReturnType<typeof uniform<'float'>>;
  uBoatPos: ReturnType<typeof uniform<'vec2'>>;
  uOceanOrigin: ReturnType<typeof uniform<'vec2'>>;
  uLampColor: ReturnType<typeof uniform<'color'>>;
  uLampPower: ReturnType<typeof uniform<'float'>>;
  uSkyTop: ReturnType<typeof uniform<'color'>>;
  uSkyHor: ReturnType<typeof uniform<'color'>>;
  uWaterShallow: ReturnType<typeof uniform<'color'>>;
  uWaterDeep: ReturnType<typeof uniform<'color'>>;
  wakeSonarTex: Texture;
  uWakeOrigin: ReturnType<typeof uniform<'vec2'>>;
  uWakeSize: ReturnType<typeof uniform<'float'>>;
};

export type OceanRig = {
  mesh: Mesh;
  geometry: PlaneGeometry;
  material: MeshBasicNodeMaterial;
  uOceanOrigin: ReturnType<typeof uniform<'vec2'>>;
  snapToBoat: (boatX: number, boatZ: number) => void;
};

export function createOceanMesh(u: Omit<OceanUniforms, 'uOceanOrigin'>): OceanRig {
  const geometry = new PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE, OCEAN_SEGMENTS, OCEAN_SEGMENTS);
  geometry.rotateX(-Math.PI / 2);

  const uOceanOrigin = uniform(new Vector2(0, 0));

  const material = new MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthTest = true;
  material.depthWrite = false;
  material.side = DoubleSide;

  // World XZ coordinates for each grid vertex (snapped to vertex spacing to kill swimming).
  const worldXZ = vec2(positionLocal.x.add(uOceanOrigin.x), positionLocal.z.add(uOceanOrigin.y));
  const vertDist = tslIslandSdf(worldXZ);
  const vertShelter = float(0.12).add(smoothstep(float(0), float(5.5), vertDist).mul(0.88));
  const waveScale = float(1).add(u.uSwell.mul(1.45)).mul(vertShelter);

  let wySum: FloatNode = float(0);
  let dhdxSum: FloatNode = float(0);
  let dhdzSum: FloatNode = float(0);
  for (const w of WAVE_COMPONENTS) {
    const phase = worldXZ.x.mul(w.kx).add(worldXZ.y.mul(w.kz)).add(u.uTime.mul(w.speed));
    wySum = wySum.add(sin(phase).mul(w.amp));
    const dcos = cos(phase).mul(w.amp);
    dhdxSum = dhdxSum.add(dcos.mul(w.kx));
    dhdzSum = dhdzSum.add(dcos.mul(w.kz));
  }

  const wy = wySum.mul(waveScale);
  const dhdx = dhdxSum.mul(waveScale);
  const dhdz = dhdzSum.mul(waveScale);

  material.positionNode = vec3(positionLocal.x, wy, positionLocal.z);
  const macroNormal = normalize(vec3(dhdx.negate(), float(1), dhdz.negate()));
  material.normalNode = macroNormal;

  // Fragment ocean shading: dual-scrolling micro-ripples, Beer-Lambert depth murk, SDF foam, Fresnel & wake/sonar.
  const fragXZ = positionWorld.xz;
  const fragSdf = tslIslandSdf(fragXZ);
  const dBoat = length(fragXZ.sub(u.uBoatPos));

  // Sample 128x128 boat-centered wake & sonar grid (Channel R = wake, Channel G = sonar pulse)
  const wakeUVRaw = fragXZ.sub(u.uWakeOrigin).div(u.uWakeSize).add(0.5);
  const wakeEdge = smoothstep(float(0), float(0.06), wakeUVRaw.x)
    .mul(smoothstep(float(1), float(0.94), wakeUVRaw.x))
    .mul(smoothstep(float(0), float(0.06), wakeUVRaw.y))
    .mul(smoothstep(float(1), float(0.94), wakeUVRaw.y));
  const wakeSample = texture(u.wakeSonarTex, clamp(wakeUVRaw, 0, 1));
  const wakeFoam = wakeSample.x.mul(wakeEdge);
  const sonarWave = wakeSample.y.mul(wakeEdge);

  // Dual-scrolling analytical micro-ripple perturbation in fragment space
  const r1 = fragXZ.x.mul(3.1).add(fragXZ.y.mul(2.4)).add(u.uTime.mul(1.65));
  const r2 = fragXZ.x.mul(-2.7).add(fragXZ.y.mul(3.6)).sub(u.uTime.mul(1.35));
  const ripX = cos(r1).mul(0.036).add(cos(r2).mul(0.028));
  const ripZ = sin(r1).mul(0.032).sub(sin(r2).mul(0.03));
  const nW = normalize(macroNormal.add(vec3(ripX, float(0), ripZ)));

  // Beer-Lambert thalassophobia depth murk
  const approxDepth = clamp(fragSdf.mul(1.45), float(0), float(10));
  const beerFactor = float(1).sub(exp(approxDepth.mul(-0.48)));
  const baseWater = mix(u.uWaterShallow, u.uWaterDeep, beerFactor);

  // Crisp animated SDF shoreline foam + hull contact foam + compute V-wake foam
  const shoreBand = smoothstep(float(0.65), float(0.0), abs(fragSdf.sub(0.18))).mul(
    smoothstep(float(-0.02), float(0.06), positionWorld.y.add(0.03)),
  );
  const shoreLace = float(0.65).add(sin(fragSdf.mul(8.5).sub(u.uTime.mul(2.4))).mul(0.35));
  const shoreFoam = shoreBand.mul(shoreLace);
  const hullFoam = smoothstep(float(1.32), float(0.68), dBoat).mul(0.55);
  const foamAmt = clamp(shoreFoam.mul(0.68).add(hullFoam).add(wakeFoam.mul(0.75)), float(0), float(0.84));
  const foamColor = vec3(0.84, 0.92, 0.9);

  // Schlick Fresnel reflection against analytic sky gradient
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndotv = clamp(abs(dot(nW, viewDir)), float(0), float(1));
  const fresnel = float(0.04).add(float(0.54).mul(pow(float(1).sub(ndotv), float(4.2))));
  const skyRefl = mix(u.uSkyHor, u.uSkyTop, clamp(viewDir.y.mul(0.65), float(0), float(0.55)));

  // Sun/moon specular glint
  const specDir = normalize(vec3(-0.32, 0.86, 0.38));
  const halfVec = normalize(specDir.add(viewDir));
  const spec = pow(clamp(dot(nW, halfVec), float(0), float(1)), float(32)).mul(
    mix(float(0.34), float(0.7), u.uDay),
  );

  // Warm swinging boat lantern light pool
  const lVec = vec3(u.uBoatPos.x, float(0.62), u.uBoatPos.y).sub(positionWorld);
  const lAtten = exp(dot(lVec, lVec).mul(-0.16))
    .mul(u.uLampPower)
    .mul(float(1).sub(u.uDay.mul(0.82)));
  const lWrap = clamp(dot(nW, normalize(lVec)).mul(0.65).add(0.35), float(0), float(1));

  // Bioluminescent sonar glow painted over water & shoreline cliffs
  const sonarColor = vec3(0.26, 0.92, 0.84).mul(sonarWave.mul(1.35));

  // Fine paper stipple modulation
  const grain = sin(fragXZ.x.mul(11.3))
    .mul(cos(fragXZ.y.mul(13.7)))
    .mul(0.014);

  const waterLit = mix(baseWater, skyRefl, fresnel)
    .add(vec3(0.86, 0.93, 0.91).mul(spec))
    .add(u.uLampColor.mul(lAtten.mul(lWrap).mul(0.75)))
    .add(sonarColor)
    .add(vec3(grain, grain, grain));

  material.colorNode = mix(waterLit, foamColor, foamAmt);
  material.opacityNode = clamp(
    mix(float(0.82), float(0.38), u.uBelow).add(foamAmt.mul(0.22)).add(sonarWave.mul(0.15)),
    float(0.28),
    float(0.96),
  );
  // Selective MRT emissive: ONLY the bioluminescent sonar ring on the water blooms, keeping dark water crisp
  material.mrtNode = mrt({
    emissive: sonarColor.mul(0.95),
  });

  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 2;

  const snapToBoat = (boatX: number, boatZ: number) => {
    const sx = Math.round(boatX / OCEAN_GRID_STEP) * OCEAN_GRID_STEP;
    const sz = Math.round(boatZ / OCEAN_GRID_STEP) * OCEAN_GRID_STEP;
    mesh.position.set(sx, 0, sz);
    uOceanOrigin.value.set(sx, sz);
  };

  return { mesh, geometry, material, uOceanOrigin, snapToBoat };
}
