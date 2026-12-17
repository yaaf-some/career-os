import {
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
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
  select,
  sin,
  smoothstep,
  sqrt,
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
import {
  BAY_ISLANDS,
  CONTENT_TOWN,
  COVE_WALL_RADIUS,
  SDF_SMOOTH_K,
  SETTINGS_TOWN,
  WATER_BANDS,
} from '../engine/sdf';
import { WAVE_COMPONENTS } from '../engine/swells';

/**
 * Crisp Stylized *Dredge* / *Wind Waker* Gerstner TSL Ocean (`ADR-049`, `ADR-050` Round 17):
 * - Quantized boat-following `128x128` grid snapped to vertex spacing (zero vertex swimming)
 * - 5-wave directional Gerstner displacement (XZ crest pinching + analytical normals) scaled by
 *   `weather × shore-distance` bathymetry
 * - Sharp `Shallow` (emerald/teal) -> `Deep` (Prussian blue) -> `Abyss` (ink navy) ramp
 * - Stepped cellular Voronoi foam along cliff SDF waterlines, hull collar, V-wake & storm crests
 * - Crisp live sun/moon specular glints + Schlick Fresnel sky reflections + screen-space dithering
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

function tslHash22(p: Vec2Node): Vec2Node {
  const px = dot(p, vec2(127.1, 311.7));
  const py = dot(p, vec2(269.5, 183.3));
  return fract(sin(vec2(px, py)).mul(43758.5453));
}

/**
 * 2D Cellular / Voronoi field returning nearest distance `f1`, cell wall distance `edge` (`f2 - f1`),
 * and the closest cell-center offset `cellVec` for crisp faceted ripple normals and stepped foam.
 */
function tslVoronoi(
  p: Vec2Node,
  phaseTime: FloatNode,
): {
  f1: FloatNode;
  edge: FloatNode;
  cellVec: Vec2Node;
} {
  const n = floor(p);
  const f = fract(p);
  let f1: FloatNode = float(8.0);
  let f2: FloatNode = float(8.0);
  let cellVec: Vec2Node = vec2(0, 0);

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const g = vec2(ox, oy);
      const h = tslHash22(n.add(g));
      const o = vec2(0.5, 0.5).add(sin(phaseTime.add(h.mul(6.2831))).mul(0.36));
      const r = g.add(o).sub(f);
      const d = dot(r, r);
      const isCloser = d.lessThan(f1);
      cellVec = select(isCloser, r, cellVec) as unknown as Vec2Node;
      f2 = min(f2, max(f1, d));
      f1 = min(f1, d);
    }
  }

  const d1 = sqrt(f1);
  const d2 = sqrt(f2);
  return { f1: d1, edge: d2.sub(d1), cellVec };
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

  // Fragment ocean shading: crisp Voronoi cellular ripples, sharp bathymetry ramp, stepped foam & wake/sonar.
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
  const wakeRaw = wakeSample.x.mul(wakeEdge);
  const sonarWave = wakeSample.y.mul(wakeEdge);

  // Single tilted 3x3 cellular Voronoi layer (cuts shader loop count 3x for fast ANGLE compile)
  const fragShelter = float(0.32).add(smoothstep(float(0), float(8.5), fragSdf).mul(0.68));
  const vorCoord = vec2(
    fragXZ.x.mul(2.1).sub(fragXZ.y.mul(1.8)),
    fragXZ.x.mul(1.8).add(fragXZ.y.mul(2.1)),
  ).add(vec2(u.uTime.mul(0.18), u.uTime.mul(0.22)));
  const vor = tslVoronoi(vorCoord, u.uTime.mul(1.0));

  // Subtle fine-scale facet normal perturbation for live sun/moon glints
  const facetStrength = float(0.026).mul(fragShelter);
  const ripX = vor.cellVec.x.mul(facetStrength);
  const ripZ = vor.cellVec.y.mul(facetStrength);
  const nW = normalize(macroNormal.add(vec3(ripX, float(0), ripZ)));

  // Sharp Shallow -> Deep -> Abyss bathymetry ramp + subtle wave-crest subsurface teal
  const range = min(
    length(fragXZ.sub(vec2(SETTINGS_TOWN.dockX, SETTINGS_TOWN.dockZ))),
    length(fragXZ.sub(vec2(CONTENT_TOWN.dockX, CONTENT_TOWN.dockZ))),
  );
  const shallowToDeep = smoothstep(float(WATER_BANDS.shelf), float(WATER_BANDS.deep), range);
  const deepToAbyss = smoothstep(float(WATER_BANDS.drop), float(WATER_BANDS.abyss), range);
  const crestSubsurface = smoothstep(float(0.02), float(0.14), positionWorld.y).mul(
    mix(float(0.18), float(0.06), deepToAbyss),
  );
  const shallowCaustic = smoothstep(float(0.08), float(0.015), vor.edge)
    .mul(float(1).sub(shallowToDeep))
    .mul(0.04);
  const deepMix = mix(u.uWaterShallow, u.uWaterDeep, shallowToDeep);
  const baseWater = mix(deepMix, u.uWaterAbyss, deepToAbyss).add(
    u.uWaterShallow.mul(crestSubsurface.add(shallowCaustic)),
  );

  // Crisp stepped lacy cellular Voronoi foam bands along cliff SDF, hull & wake
  const foamLace = smoothstep(float(0.22), float(0.04), vor.edge).mul(1.05);
  const shoreMask = smoothstep(float(1.1), float(0.0), fragSdf).mul(
    smoothstep(float(-0.2), float(0.08), fragSdf),
  );
  const shoreFoam = smoothstep(
    float(0.32),
    float(0.42),
    shoreMask
      .mul(float(0.65).add(sin(fragSdf.mul(5.2).sub(u.uTime.mul(2.0))).mul(0.22)))
      .mul(float(0.45).add(foamLace.mul(0.85))),
  );

  // Tight lacy hull waterline foam collar + stepped V-wake ribbon (zero circular halo)
  const hullRing = smoothstep(float(0.68), float(0.35), dBoat).mul(wakeRaw);
  const wakeStepped = smoothstep(float(0.16), float(0.25), wakeRaw.mul(float(0.85).add(foamLace.mul(0.45))));

  // Delicate lacy storm whitecaps strictly on highest outer Gerstner crests
  const stormCrest = smoothstep(float(0.42), float(0.95), u.uSwell)
    .mul(smoothstep(float(0.18), float(0.28), positionWorld.y))
    .mul(smoothstep(float(0.56), float(0.68), foamLace.mul(vor.f1.add(0.4))));

  const foamAmt = clamp(
    shoreFoam.mul(0.82).add(hullRing.mul(0.36)).add(wakeStepped.mul(0.88)).add(stormCrest.mul(0.55)),
    float(0),
    float(0.92),
  );
  const foamColor = vec3(0.86, 0.94, 0.92);

  // Schlick Fresnel reflection against analytic sky gradient
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndotv = clamp(abs(dot(nW, viewDir)), float(0), float(1));
  const fresnel = float(0.04).add(float(0.52).mul(pow(float(1).sub(ndotv), float(4.2))));
  const skyRefl = mix(u.uSkyHor, u.uSkyTop, clamp(viewDir.y.mul(0.65), float(0), float(0.55)));

  // Crisp refined live sun/moon specular glints (no polygonal blotches)
  const lightDir = normalize(u.uSunDir);
  const halfVec = normalize(lightDir.add(viewDir));
  const ndoth = clamp(dot(nW, halfVec), float(0), float(1));
  const specCore = pow(ndoth, float(120)).mul(mix(float(0.5), float(0.85), u.uDay));
  const specSheen = pow(ndoth, float(24)).mul(mix(float(0.07), float(0.14), u.uDay));
  // A broken vertical path of warm light along the solar bearing.
  const alignment = abs(viewDir.x.mul(lightDir.z).sub(viewDir.z.mul(lightDir.x)));
  const streak = smoothstep(float(0.085), float(0.0), alignment.add(ripX.mul(2)))
    .mul(smoothstep(float(-0.018), float(0.035), nW.z))
    .mul(smoothstep(float(0.35), float(0.8), viewDir.z))
    .mul(sin(u.uDay.mul(Math.PI)));
  const specLight = u.uSunColor
    .mul(specCore.add(specSheen).add(streak.mul(0.8)))
    .mul(mix(float(1), float(0.16), deepToAbyss));

  // Warm swinging boat lantern light pool caught smoothly across Gerstner wave slopes
  const lVec = vec3(u.uBoatPos.x, float(0.74), u.uBoatPos.y).sub(positionWorld);
  const lAtten = exp(dot(lVec, lVec).mul(-0.28))
    .mul(u.uLampPower)
    .mul(float(1).sub(u.uDay.mul(0.86)));
  const lWrap = clamp(dot(nW, normalize(lVec)).mul(0.85).add(0.15), float(0), float(1));

  // Bioluminescent sonar glow painted over water & shoreline cliffs
  const sonarColor = vec3(0.26, 0.92, 0.84).mul(sonarWave.mul(1.35));

  // Fine screen-space dithering (eliminates banding without world-space checkerboard grid)
  const grain = fract(sin(dot(screenUV, vec2(12.9898, 78.233))).mul(43758.5453))
    .sub(0.5)
    .mul(0.01);

  const waterLit = mix(baseWater, skyRefl, fresnel)
    .add(specLight)
    .add(u.uLampColor.mul(lAtten.mul(lWrap).mul(0.36)))
    .add(sonarColor)
    .add(vec3(grain, grain, grain));

  material.colorNode = mix(waterLit, foamColor, foamAmt);
  // Shallow shores stay translucent emerald/teal while deep & abyssal zones turn rich opaque ink navy
  const depthOpacity = mix(float(0.76), float(0.98), shallowToDeep);
  material.opacityNode = clamp(
    depthOpacity.add(foamAmt.mul(0.22)).add(sonarWave.mul(0.15)),
    float(0.4),
    float(0.99),
  );
  // Selective MRT emissive: ONLY the bioluminescent sonar ring on the water blooms, keeping dark water crisp
  material.mrtNode = mrt({
    emissive: sonarColor.mul(0.95),
  });

  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 2;

  // Keep the opposite shore covered even when looking across the full diameter.
  const margin = Math.floor((OCEAN_SIZE / 2 - COVE_WALL_RADIUS - 1) / OCEAN_GRID_STEP);
  const snap = (x: number) =>
    Math.max(-margin, Math.min(margin, Math.round(x / OCEAN_GRID_STEP))) * OCEAN_GRID_STEP;
  const snapToBoat = (boatX: number, boatZ: number) => {
    const sx = snap(boatX);
    const sz = snap(boatZ);
    mesh.position.set(sx, 0, sz);
    uOceanOrigin.value.set(sx, sz);
  };

  return { mesh, geometry, material, uOceanOrigin, snapToBoat };
}
