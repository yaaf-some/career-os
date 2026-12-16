import {
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  fract,
  length,
  max,
  min,
  mix,
  mrt,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  screenUV,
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
import { BAY_ISLANDS, COVE_WALL_RADIUS, SDF_SMOOTH_K } from '../engine/sdf';
import { WAVE_COMPONENTS } from '../engine/swells';

/**
 * Stylized Gerstner TSL Ocean (`ADR-049`, `ADR-050`):
 * - Quantized boat-following `128x128` grid snapped to vertex spacing (zero vertex swimming)
 * - 5-wave directional Gerstner displacement (XZ crest pinching + analytical normals) scaled by
 *   `weather × shore-distance` bathymetry
 * - Continuous `Shallow -> Deep -> Abyss` surface depth ramp + SDF shoreline foam
 * - Samples the `128x128` 30 Hz wake & sonar field (`R` = V-wake/prop wash, `G` = sonar ring)
 * - Live sun/moon-linked specular highlights + Schlick Fresnel sky reflections + screen-space dither
 */

export const OCEAN_SIZE = 124;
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

/** Analytical 2D Enclosed Cliff Cove SDF in TSL matching `islandSdf(x, z)` 1:1. */
export function tslIslandSdf(wxz: Vec2Node): FloatNode {
  let d: FloatNode = float(COVE_WALL_RADIUS).sub(length(wxz));
  for (const isl of BAY_ISLANDS) {
    const dist = length(wxz.sub(vec2(isl.x, isl.z))).sub(float(isl.radius));
    d = tslSmin(d, dist, SDF_SMOOTH_K);
  }
  return d;
}

export type OceanUniforms = {
  uTime: ReturnType<typeof uniform<'float'>>;
  uSwell: ReturnType<typeof uniform<'float'>>;
  uDay: ReturnType<typeof uniform<'float'>>;
  uBoatPos: ReturnType<typeof uniform<'vec2'>>;
  uOceanOrigin: ReturnType<typeof uniform<'vec2'>>;
  uLampColor: ReturnType<typeof uniform<'color'>>;
  uLampPower: ReturnType<typeof uniform<'float'>>;
  uSkyTop: ReturnType<typeof uniform<'color'>>;
  uSkyHor: ReturnType<typeof uniform<'color'>>;
  uWaterShallow: ReturnType<typeof uniform<'color'>>;
  uWaterDeep: ReturnType<typeof uniform<'color'>>;
  uWaterAbyss: ReturnType<typeof uniform<'color'>>;
  uSunDir: ReturnType<typeof uniform<'vec3'>>;
  uSunColor: ReturnType<typeof uniform<'color'>>;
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
  const vertShelter = float(0.12).add(smoothstep(float(0), float(8.5), vertDist).mul(0.88));
  const waveScale = float(1).add(u.uSwell.mul(1.45)).mul(vertShelter);

  let dispX: FloatNode = float(0);
  let dispZ: FloatNode = float(0);
  let wySum: FloatNode = float(0);
  let nxSum: FloatNode = float(0);
  let nzSum: FloatNode = float(0);
  let nyDrop: FloatNode = float(0);

  for (const w of WAVE_COMPONENTS) {
    const k = Math.hypot(w.kx, w.kz);
    const dirX = w.kx / k;
    const dirZ = w.kz / k;
    const amp = float(w.amp).mul(waveScale);
    const phase = worldXZ.x.mul(w.kx).add(worldXZ.y.mul(w.kz)).add(u.uTime.mul(w.speed));
    const s = sin(phase);
    const c = cos(phase);

    // Gerstner horizontal crest pinching + vertical elevation
    const horiz = amp.mul(w.steepness).mul(c);
    dispX = dispX.sub(horiz.mul(dirX));
    dispZ = dispZ.sub(horiz.mul(dirZ));
    wySum = wySum.add(amp.mul(s));

    // Analytical Gerstner surface normal contributions
    nxSum = nxSum.add(amp.mul(w.kx).mul(c));
    nzSum = nzSum.add(amp.mul(w.kz).mul(c));
    nyDrop = nyDrop.add(amp.mul(w.steepness * k).mul(s));
  }

  material.positionNode = vec3(positionLocal.x.add(dispX), wySum, positionLocal.z.add(dispZ));
  const macroNormal = normalize(vec3(nxSum.negate(), max(float(0.28), float(1).sub(nyDrop)), nzSum.negate()));
  material.normalNode = macroNormal;

  // Fragment ocean shading: dual-scrolling micro-ripples, Shallow->Deep->Abyss bathymetry, SDF foam, Fresnel & wake/sonar.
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

  // Dual-scrolling analytical micro-ripple perturbation in fragment space (calmer inside sheltered coves)
  const fragShelter = float(0.28).add(smoothstep(float(0), float(8.5), fragSdf).mul(0.72));
  const r1 = fragXZ.x.mul(3.1).add(fragXZ.y.mul(2.4)).add(u.uTime.mul(1.65));
  const r2 = fragXZ.x.mul(-2.7).add(fragXZ.y.mul(3.6)).sub(u.uTime.mul(1.35));
  const ripX = cos(r1).mul(0.036).add(cos(r2).mul(0.028)).mul(fragShelter);
  const ripZ = sin(r1).mul(0.032).sub(sin(r2).mul(0.03)).mul(fragShelter);
  const nW = normalize(macroNormal.add(vec3(ripX, float(0), ripZ)));

  // Continuous Shallow -> Deep -> Abyss surface bathymetry from SDF distance to shore
  const shallowDepth = clamp(fragSdf.mul(1.15), float(0), float(10));
  const beerShallow = float(1).sub(exp(shallowDepth.mul(-0.55)));
  const deepMix = mix(u.uWaterShallow, u.uWaterDeep, beerShallow);
  const abyssMix = smoothstep(float(5.5), float(16.0), fragSdf);
  const baseWater = mix(deepMix, u.uWaterAbyss, abyssMix);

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

  // Live sun/moon-linked specular glint + broad horizon sheen
  const lightDir = normalize(u.uSunDir);
  const halfVec = normalize(lightDir.add(viewDir));
  const specCore = pow(clamp(dot(nW, halfVec), float(0), float(1)), float(64)).mul(
    mix(float(0.45), float(0.95), u.uDay),
  );
  const specSheen = pow(clamp(dot(nW, halfVec), float(0), float(1)), float(14)).mul(
    mix(float(0.1), float(0.22), u.uDay),
  );
  const specLight = u.uSunColor.mul(specCore.add(specSheen));

  // Warm swinging boat lantern light pool
  const lVec = vec3(u.uBoatPos.x, float(0.62), u.uBoatPos.y).sub(positionWorld);
  const lAtten = exp(dot(lVec, lVec).mul(-0.16))
    .mul(u.uLampPower)
    .mul(float(1).sub(u.uDay.mul(0.82)));
  const lWrap = clamp(dot(nW, normalize(lVec)).mul(0.65).add(0.35), float(0), float(1));

  // Bioluminescent sonar glow painted over water & shoreline cliffs
  const sonarColor = vec3(0.26, 0.92, 0.84).mul(sonarWave.mul(1.35));

  // Screen-space dithering (eliminates world-space checkerboard grid artifacts)
  const grain = fract(sin(dot(screenUV, vec2(12.9898, 78.233))).mul(43758.5453))
    .sub(0.5)
    .mul(0.012);

  const waterLit = mix(baseWater, skyRefl, fresnel)
    .add(specLight)
    .add(u.uLampColor.mul(lAtten.mul(lWrap).mul(0.75)))
    .add(sonarColor)
    .add(vec3(grain, grain, grain));

  material.colorNode = mix(waterLit, foamColor, foamAmt);
  // Shallow shores stay translucent while deep & abyssal zones darken toward opaque
  const depthOpacity = mix(float(0.68), float(0.94), smoothstep(float(0.2), float(6.5), fragSdf));
  material.opacityNode = clamp(
    depthOpacity.add(foamAmt.mul(0.24)).add(sonarWave.mul(0.15)),
    float(0.32),
    float(0.97),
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
