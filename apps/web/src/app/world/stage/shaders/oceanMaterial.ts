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
  FrontSide,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  PlaneGeometry,
  type Texture,
  Vector2,
} from 'three/webgpu';
import { BREAKER_Z, CONTENT_TOWN, COVE_WALL_RADIUS, MOUTH_WIDTH, WATER_BANDS } from '../engine/sdf';
import { WAVE_COMPONENTS } from '../engine/swells';
import { JELLY_DRIFT, LANTERN_POOL, TIDE_EYE } from '../engine/voyageLife';
import {
  BATHY_RANGE_MAX,
  createCoveSdfLut,
  createVoronoiLut,
  planktonPatch,
  SDF_LUT_HALF_EXTENT,
  SDF_LUT_MIN,
  SDF_LUT_RANGE,
  SDF_LUT_SPAN_WORLD,
  VORONOI_CELLS,
} from './oceanLuts';

/**
 * Crisp Stylized *Dredge* / *Wind Waker* Gerstner TSL Ocean (`ADR-049`, `ADR-050`, `exp/ocean-lut-gpu-opt`):
 * - Quantized boat-following `128x128` grid snapped to vertex spacing (zero vertex swimming, `FrontSide`)
 * - 5-wave directional Gerstner displacement (XZ crest pinching + analytical normals) scaled by
 *   `weather × shore-distance` bathymetry
 * - Boot-baked `512x512` Cove SDF + dock-bathymetry LUT (1 bilinear fetch replaces per-fragment island loop)
 * - Boot-baked seamless `256x256` cellular Voronoi LUT sampled in 2 scrolling layers (0 `sin()` loops/pixel)
 * - Sharp `Shallow` (emerald/teal) -> `Deep` (Prussian blue) -> `Abyss` (ink navy) ramp
 * - Stepped cellular Voronoi foam along cliff SDF waterlines, hull collar, V-wake & storm crests
 * - Crisp live sun/moon specular glints + Schlick Fresnel sky reflections (dithering handled once in post)
 */

export const OCEAN_SIZE = 124;
export const OCEAN_SEGMENTS = 128;
export const OCEAN_GRID_STEP = OCEAN_SIZE / OCEAN_SEGMENTS;

type FloatNode = Node<'float'>;

export type OceanUniforms = {
  uFish: ReturnType<typeof uniform<'vec3'>>;
  uFishDir: ReturnType<typeof uniform<'vec2'>>;
  uShowcase: ReturnType<typeof uniform<'float'>>;
  uRain: ReturnType<typeof uniform<'vec2'>>;
  uPassing: ReturnType<typeof uniform<'vec2'>>;
  uHeading: ReturnType<typeof uniform<'vec2'>>;
  uDisturbance: ReturnType<typeof uniform<'vec2'>>;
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
  onBindWakeNode?: (node: { value: Texture }) => void;
};

export type OceanRig = {
  mesh: Mesh;
  geometry: PlaneGeometry;
  material: MeshBasicNodeMaterial;
  uOceanOrigin: ReturnType<typeof uniform<'vec2'>>;
  snapToBoat: (boatX: number, boatZ: number) => void;
  dispose: () => void;
};

export function createOceanMesh(u: Omit<OceanUniforms, 'uOceanOrigin'>): OceanRig {
  const geometry = new PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE, OCEAN_SEGMENTS, OCEAN_SEGMENTS);
  geometry.rotateX(-Math.PI / 2);

  const uOceanOrigin = uniform(new Vector2(0, 0));

  // Boot-time procedural LUTs (0 KB network; replaces live per-fragment SDF & 3x3 Voronoi loops)
  const sdfLut = createCoveSdfLut();
  const voronoiLut = createVoronoiLut();
  const planktonLut = planktonPatch();
  const invSdfSpan = 1 / SDF_LUT_SPAN_WORLD;
  const invVorCells = 1 / VORONOI_CELLS;

  const material = new MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthTest = true;
  // A raised crest must occlude the far rows of this same transparent mesh.
  material.depthWrite = true;
  material.side = FrontSide;

  // World XZ coordinates for each grid vertex (snapped to vertex spacing to kill swimming).
  const worldXZ = vec2(positionLocal.x.add(uOceanOrigin.x), positionLocal.z.add(uOceanOrigin.y));
  const vertSdfUv = clamp(worldXZ.add(SDF_LUT_HALF_EXTENT).mul(invSdfSpan), 0, 1);
  const vertDist = texture(sdfLut, vertSdfUv).x.mul(SDF_LUT_RANGE).add(SDF_LUT_MIN);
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

  // The standing wave rolls shoreward in staggered sections. Stretch only
  // the outer rows beyond its back to carry the ocean to the fog horizon.
  const crossSea = sin(worldXZ.x.mul(0.47).add(u.uTime.mul(0.81)));
  const front = worldXZ.y
    .sub(BREAKER_Z)
    .add(crossSea.mul(0.85))
    .add(sin(u.uTime.mul(1.2)).mul(0.7));
  const channel = float(1).sub(smoothstep(MOUTH_WIDTH - 2, MOUTH_WIDTH + 3, abs(worldXZ.x)));
  const lip = smoothstep(-4, 0, front)
    .mul(float(1).sub(smoothstep(0, 5, front)))
    .mul(channel);
  const chop = sin(worldXZ.x.mul(1.34).sub(u.uTime.mul(1.72)))
    .mul(0.38)
    .add(sin(worldXZ.x.mul(0.18).add(u.uTime.mul(0.5))).mul(0.85));
  const swell = lip.mul(crossSea.mul(0.54).add(chop).add(2.65).add(u.uSwell.mul(0.72)));
  nzSum = nzSum.sub(front.mul(swell).mul(0.32));
  const horizon = max(worldXZ.y.sub(59), float(0)).mul(22);
  const distanceToBack = length(worldXZ.sub(u.uPassing));
  const surge = sin(distanceToBack.mul(2.5).sub(u.uTime.mul(4)))
    .mul(0.21)
    .mul(float(1).sub(smoothstep(1, 7, distanceToBack)))
    .mul(u.uDisturbance.x);
  material.positionNode = vec3(
    positionLocal.x.add(dispX),
    wySum.add(swell).add(surge),
    positionLocal.z.add(dispZ).add(horizon).sub(lip.mul(0.72)),
  );
  const macroNormal = normalize(vec3(nxSum.negate(), max(float(0.28), float(1).sub(nyDrop)), nzSum.negate()));
  material.normalNode = macroNormal;

  // Fragment ocean shading: 1 SDF/bathymetry LUT fetch + 2 scrolling Voronoi LUT fetches + wake/sonar.
  const fragXZ = positionWorld.xz;
  const fragSdfUv = clamp(fragXZ.add(SDF_LUT_HALF_EXTENT).mul(invSdfSpan), 0, 1);
  const sdfSample = texture(sdfLut, fragSdfUv);
  const fragSdf = sdfSample.x.mul(SDF_LUT_RANGE).add(SDF_LUT_MIN);
  const range = sdfSample.y.mul(BATHY_RANGE_MAX);
  const dBoat = length(fragXZ.sub(u.uBoatPos));

  // Boat-centred field. R stores wash, G stores sonar and B stores bow waves.
  const wakeUVRaw = fragXZ.sub(u.uWakeOrigin).div(u.uWakeSize).add(0.5);
  const wakeEdge = smoothstep(float(0), float(0.06), wakeUVRaw.x)
    .mul(float(1).sub(smoothstep(float(0.94), float(1), wakeUVRaw.x)))
    .mul(smoothstep(float(0), float(0.06), wakeUVRaw.y))
    .mul(float(1).sub(smoothstep(float(0.94), float(1), wakeUVRaw.y)));
  const wakeSample = texture(u.wakeSonarTex, clamp(wakeUVRaw, 0, 1));
  u.onBindWakeNode?.(wakeSample as unknown as { value: Texture });
  const wakeRaw = wakeSample.x.mul(wakeEdge);
  const bowWaves = wakeSample.z.mul(wakeEdge);
  const sonarWave = wakeSample.y.mul(wakeEdge);

  // Dual-layer scrolling tileable Voronoi LUT (replaces live 3x3 sin() Voronoi loop).
  // Scale cells wider than the old 1x lattice and use layer B to break up layer A into organic foam
  // rather than taking min() of both edge nets (which reads like dense chicken-wire on storm crests).
  const fragShelter = float(0.32).add(smoothstep(float(0), float(8.5), fragSdf).mul(0.68));
  const vorScaleA = 0.95 * invVorCells;
  const vorScaleB = 1.12 * invVorCells;
  const vorUvA = vec2(
    fragXZ.x.mul(vorScaleA).sub(fragXZ.y.mul(vorScaleA * 0.85)),
    fragXZ.x.mul(vorScaleA * 0.85).add(fragXZ.y.mul(vorScaleA)),
  ).add(vec2(u.uTime.mul(0.018), u.uTime.mul(0.022)));
  const vorUvB = vec2(
    fragXZ.x.mul(-vorScaleB).add(fragXZ.y.mul(vorScaleB * 0.4)),
    fragXZ.x.mul(vorScaleB * 0.25).add(fragXZ.y.mul(vorScaleB * 3.7)),
  ).add(vec2(u.uTime.mul(-0.014), u.uTime.mul(0.012)));

  // Distort both wave trains with a slow, oblique current spanning the bay.
  const current = texture(voronoiLut, fragXZ.mul(0.009).add(u.uTime.mul(0.0016)));
  const bend = current.xy.sub(0.35);
  const vorA = texture(voronoiLut, vorUvA.add(bend.mul(0.13)));
  const vorB = texture(voronoiLut, vorUvB.sub(bend.yx.mul(0.17)));
  // Wind stretches the second layer across the sun path. Reuse it for broken
  // whitecaps instead of outlining every cell in the foam.
  const wind = smoothstep(float(0.24), float(0.62), vorB.x);
  const vorEdge = vorA.y.add(smoothstep(float(0.25), float(0.85), vorB.x).mul(0.16));
  const cellVecA = vorA.zw.sub(0.5).mul(2);
  const cellVecB = vorB.zw.sub(0.5).mul(2);
  const vorCellVec = mix(cellVecA, cellVecB, float(0.5)).mul(0.55);

  // Subtle fine-scale facet normal perturbation for live sun/moon glints (no sharp shard mosaic)
  const rain = float(1)
    .sub(smoothstep(5, 15, length(fragXZ.sub(u.uRain))))
    .mul(u.uShowcase);
  const facetStrength = float(0.014).add(u.uShowcase.mul(0.042)).add(rain.mul(0.07)).mul(fragShelter);
  const ripX = vorCellVec.x.mul(facetStrength);
  const ripZ = vorCellVec.y.mul(facetStrength);
  const nW = normalize(macroNormal.add(vec3(ripX, float(0), ripZ)));

  // Sharp Shallow -> Deep -> Abyss bathymetry ramp + subtle wave-crest subsurface teal
  const shallowToDeep = smoothstep(float(WATER_BANDS.shelf), float(WATER_BANDS.deep), range);
  const deepToAbyss = smoothstep(float(WATER_BANDS.drop), float(WATER_BANDS.abyss), range);
  const crestSubsurface = smoothstep(float(0.02), float(0.14), positionWorld.y).mul(
    mix(float(0.18), float(0.06), deepToAbyss),
  );
  const shelf = float(1).sub(shallowToDeep);
  const stones = smoothstep(0.12, 0.76, sdfSample.z.add(vorCellVec.x.mul(0.13))).mul(shelf);
  const shallowCaustic = float(1)
    .sub(smoothstep(0.008, 0.075, vorEdge))
    .mul(shelf)
    .mul(u.uDay.mul(0.24).add(0.04));
  const deepMix = mix(u.uWaterShallow, u.uWaterDeep, shallowToDeep);
  const rockTint = mix(deepMix, vec3(0.009, 0.078, 0.084), stones.mul(0.76));
  const baseWater = mix(rockTint, u.uWaterAbyss, deepToAbyss).add(
    u.uWaterShallow.mul(crestSubsurface.add(shallowCaustic)),
  );

  // Crisp stepped lacy cellular Voronoi foam bands along cliff SDF, hull & wake
  const foamLace = float(1)
    .sub(smoothstep(float(0.04), float(0.22), vorEdge))
    .mul(1.05);
  const shoreMask = float(1)
    .sub(smoothstep(float(0.0), float(1.1), fragSdf))
    .mul(smoothstep(float(-0.2), float(0.08), fragSdf));
  const shoreFoam = smoothstep(
    float(0.32),
    float(0.42),
    shoreMask
      .mul(float(0.65).add(sin(fragSdf.mul(5.2).sub(u.uTime.mul(2.0))).mul(0.22)))
      .mul(float(0.45).add(foamLace.mul(0.85))),
  );

  // Tight lacy hull waterline foam collar + stepped V-wake ribbon (zero circular halo)
  const hullRing = float(1)
    .sub(smoothstep(float(0.35), float(0.68), dBoat))
    .mul(wakeRaw);
  const churn = texture(voronoiLut, vorUvB.mul(2.7).add(vorA.xy.mul(0.16)));
  const wakeStepped = smoothstep(0.04, 0.68, wakeRaw)
    .mul(churn.x.mul(0.56).add(wind.mul(0.18)).add(0.09))
    .add(smoothstep(0.05, 0.7, bowWaves.mul(churn.x.add(0.53))).mul(wind.mul(0.29).add(0.29)));

  // Delicate lacy storm whitecaps strictly on highest outer Gerstner crests
  const stormCrest = smoothstep(float(0.42), float(0.95), u.uSwell)
    .mul(smoothstep(float(0.18), float(0.28), positionWorld.y))
    .mul(smoothstep(float(0.26), float(0.72), wind.mul(vorA.x.add(0.24))))
    .mul(float(0.48).add(foamLace.mul(0.52)));

  const breaking = smoothstep(1.75, 3.25, positionWorld.y.add(vorCellVec.y.mul(1.7))).mul(
    foamLace.mul(0.5).add(0.64),
  );
  const wash = smoothstep(44, 52, fragXZ.y)
    .mul(float(1).sub(smoothstep(54, 58, fragXZ.y)))
    .mul(float(1).sub(smoothstep(MOUTH_WIDTH, MOUTH_WIDTH + 2, abs(fragXZ.x))))
    .mul(float(1).sub(smoothstep(0.02, 0.13, vorEdge)))
    .mul(
      sin(fragXZ.y.mul(3).add(u.uTime.mul(3)))
        .mul(0.14)
        .add(0.21),
    );
  const fishDelta = fragXZ.sub(u.uFish.xy);
  const behind = dot(fishDelta, u.uFishDir).negate();
  const across = abs(dot(fishDelta, vec2(u.uFishDir.y, u.uFishDir.x.negate())));
  const fishWake = float(1)
    .sub(smoothstep(0, 0.12, abs(across.sub(behind.mul(0.32).add(0.1)))))
    .mul(smoothstep(-0.3, 0.16, behind))
    .mul(float(1).sub(smoothstep(0.24, 1.52, behind)))
    .mul(u.uFish.z)
    .mul(wind.mul(0.42).add(0.36));
  const foamAmt = clamp(
    breaking
      .add(fishWake)
      .add(wash)
      .add(shoreFoam.mul(0.82))
      .add(hullRing.mul(0.36))
      .add(wakeStepped.mul(0.88))
      .add(stormCrest.mul(0.55)),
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
  const streak = float(1)
    .sub(smoothstep(float(0.0), float(0.1), alignment.add(vorA.x.sub(0.42).mul(0.05))))
    .mul(float(0.25).add(wind.mul(1.15)))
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
  // Let the wavefront glow while the trailing field fades back to visible water.
  const sonarColor = vec3(0.16, 0.78, 0.7).mul(sonarWave.mul(sonarWave).mul(0.54));

  // Broken amber reflections from the two landing lights. Project onto
  // the viewing bearing so the paths turn with the camera.
  const toDock = fragXZ.y.sub(CONTENT_TOWN.dockZ);
  const reflectedX = fragXZ.x.mul(viewDir.z).sub(toDock.mul(viewDir.x));
  const offset = abs(reflectedX).sub(abs(viewDir.z).mul(CONTENT_TOWN.dockX)).add(vorCellVec.y.mul(1.8));
  const lampPath = float(1)
    .sub(smoothstep(0.03, 0.53, abs(offset)))
    .mul(smoothstep(-0.1, 0.65, toDock))
    .mul(float(1).sub(smoothstep(0, 8, range)))
    .mul(smoothstep(0, 0.55, viewDir.z))
    .mul(float(1).sub(u.uDay))
    .mul(wind);
  const waterLit = mix(baseWater, skyRefl, fresnel)
    .add(u.uLampColor.mul(lampPath.mul(0.72)))
    .add(specLight)
    .add(u.uLampColor.mul(lAtten.mul(lWrap).mul(0.36)))
    .add(sonarColor);

  // Trace the reflected bearing into the same shoreline field used by
  // navigation. The two distances give the reflection a broken outer edge.
  const ripples = texture(
    voronoiLut,
    fragXZ
      .mul(vec2(0.143, 0.57))
      .add(bend.mul(0.29))
      .add(vec2(u.uTime.mul(0.018), u.uTime.mul(0.044))),
  );
  const fleck = smoothstep(0.35, 0.7, ripples.x.add(wind.mul(0.13)));
  const bearing = viewDir.xz.mul(float(1).sub(viewDir.y.mul(0.38))).add(vorCellVec.mul(0.22));
  const shoreCast = (step: number) => {
    const hit = fragXZ.sub(bearing.mul(ripples.x.add(0.65).mul(step)));
    const sample = texture(sdfLut, clamp(hit.add(SDF_LUT_HALF_EXTENT).mul(invSdfSpan), 0, 1));
    return float(1).sub(smoothstep(0.09, 0.34, sample.x));
  };
  const shadow = shoreCast(6).mul(0.38).add(shoreCast(15).mul(0.24)).mul(float(1).sub(viewDir.y));
  const silver = pow(ndoth, float(68)).mul(fleck).mul(1.4);
  const shimmer = float(1)
    .sub(smoothstep(0, 1.35, abs(offset.add(ripples.z.sub(0.5).mul(0.7)))))
    .mul(smoothstep(0, 0.6, toDock))
    .mul(float(1).sub(smoothstep(1, 21, range)))
    .mul(smoothstep(0.2, 0.9, viewDir.z))
    .mul(fleck)
    .mul(float(1).sub(u.uDay.mul(0.92)));
  const rings = float(1)
    .sub(smoothstep(0, 0.045, abs(ripples.x.sub(0.32))))
    .mul(rain)
    .mul(smoothstep(0.43, 0.75, vorB.x));
  const lively = waterLit
    .mul(float(1).sub(shadow).sub(rain.mul(0.28)))
    .add(u.uSkyHor.mul(fleck.mul(0.046).add(rings.mul(0.12))))
    .add(u.uLampColor.mul(shimmer.mul(1.25)))
    .add(u.uSunColor.mul(silver.mul(0.65)));
  const delta = fragXZ.sub(u.uPassing);
  const crossing = length(
    vec2(dot(delta, u.uHeading).mul(0.18), dot(delta, vec2(u.uHeading.y.negate(), u.uHeading.x)).mul(0.65)),
  );
  const shade = float(1)
    .sub(smoothstep(0.55, 1.32, crossing))
    .mul(u.uDisturbance.y);
  const rim = float(1)
    .sub(smoothstep(0, 0.28, abs(crossing.sub(1))))
    .mul(fleck)
    .mul(u.uDisturbance.x);
  // Plankton bloom only in the western pool. Hull movement stirs a luminous trail.
  const pool = float(1)
    .sub(smoothstep(3, 7, length(fragXZ.sub(vec2(LANTERN_POOL.x, LANTERN_POOL.z)))))
    .mul(float(1).sub(smoothstep(0.12, 0.48, u.uDay)));
  const poolUv = fragXZ
    .sub(vec2(LANTERN_POOL.x, LANTERN_POOL.z))
    .mul(1 / 16)
    .add(0.5);
  // Backtrace into the pressure ridge left by the bow. The gradient turns with
  // the actual route, so old patches keep closing even after a sharp turn.
  const pressureAt = (x: number, y: number) => {
    const sample = texture(u.wakeSonarTex, clamp(wakeUVRaw.add(vec2(x, y).div(u.uWakeSize)), 0, 1));
    u.onBindWakeNode?.(sample as unknown as { value: Texture });
    return sample.w;
  };
  const gradient = vec2(
    pressureAt(0.48, 0).sub(pressureAt(-0.48, 0)),
    pressureAt(0, 0.48).sub(pressureAt(0, -0.48)),
  );
  const parted = poolUv.add(gradient.mul(wakeEdge.mul(0.092)));
  const plankton = texture(planktonLut, parted.add(bend.mul(0.055)).add(vorCellVec.mul(0.006)));
  const glitter = plankton.x.mul(vorA.x.add(0.62));
  const clearChannel = smoothstep(0.29, 0.82, wakeSample.w.mul(wakeEdge));
  const bloom = pool.mul(float(1).sub(clearChannel)).mul(
    glitter
      .mul(1.38)
      .add(plankton.y.mul(0.32))
      .add(wakeRaw.add(bowWaves).mul(glitter.mul(3).add(churn.x.mul(0.58))))
      .add(length(gradient).mul(glitter.add(plankton.y)).mul(0.92))
      .add(float(0.14).mul(float(1).sub(smoothstep(0, 2, dBoat)))),
  );
  // Two trailing foam arms. Double the polar angle algebraically to avoid a seam at ±π.
  const eye = fragXZ.sub(vec2(TIDE_EYE.x, TIDE_EYE.z));
  const radius2 = dot(eye, eye);
  const radius = length(eye);
  const twist = radius.mul(2.12).add(u.uTime.mul(0.58)).add(ripples.x.mul(0.9)).add(vorA.x.mul(0.76));
  const spiral = eye.x
    .mul(eye.x)
    .sub(eye.y.mul(eye.y))
    .mul(cos(twist))
    .add(eye.x.mul(eye.y).mul(2).mul(sin(twist)))
    .div(max(radius2, 0.01));
  const twilight = smoothstep(TIDE_EYE.low - 0.06, TIDE_EYE.low, u.uDay).mul(
    float(1).sub(smoothstep(TIDE_EYE.high, TIDE_EYE.high + 0.06, u.uDay)),
  );
  const tide = twilight.mul(float(1).sub(smoothstep(2.4, TIDE_EYE.radius, radius)));
  const lace = float(1).sub(smoothstep(0.02, 0.16, vorEdge));
  const arms = smoothstep(0.57, 0.99, spiral)
    .mul(smoothstep(0.48, 1.25, radius))
    .mul(lace.mul(0.62).add(wind.mul(0.35)).add(fleck.mul(0.32)).add(0.06))
    .mul(tide);
  // Each drifting Voronoi seed carries a translucent bell. Sample the seed position
  // for the beat so the entire animal contracts together as it passes the hull.
  const drift = fragXZ.sub(vec2(JELLY_DRIFT.x, JELLY_DRIFT.z));
  const shoal = float(1)
    .sub(smoothstep(4, JELLY_DRIFT.radius + 1, length(drift)))
    .mul(float(1).sub(smoothstep(JELLY_DRIFT.night, JELLY_DRIFT.night + 0.1, u.uDay)));
  const flow = drift.mul(0.38).add(vec2(u.uTime.mul(0.023), u.uTime.mul(-0.065)));
  const jelly = texture(voronoiLut, flow.mul(invVorCells));
  const offsetToSeed = jelly.zw.sub(0.5).mul(2);
  const seed = flow.add(offsetToSeed);
  const beat = sin(u.uTime.mul(1.6).add(dot(seed, vec2(3.5, 5.1))));
  const scale = beat
    .mul(0.72)
    .add(5.3)
    .add(cos(dot(seed, vec2(8, 3))).mul(1.2));
  // Refraction breaks the silhouette. The veil trails against the current.
  const tilt = sin(dot(seed, vec2(2.4, 1.8)));
  const local = offsetToSeed.mul(scale).add(vorCellVec.mul(0.43));
  const bell = length(vec2(local.x.add(tilt.mul(local.y).mul(0.29)), local.y.mul(1.2)));
  const rimGlow = float(1).sub(smoothstep(0, 0.26, abs(bell.sub(0.91))));
  const veil = length(vec2(local.x.add(local.y.mul(0.32)).mul(1.85), local.y.sub(0.72).mul(0.68)));
  const trail = float(1)
    .sub(smoothstep(0, 1, veil))
    .mul(wind.add(0.2));
  const petals = length(
    abs(local.add(vec2(local.y, local.x.negate()).mul(tilt)).add(vec2(0, 0.13))).sub(0.24),
  );
  const core = float(1)
    .sub(smoothstep(0.04, 0.29, petals))
    .mul(float(1).sub(smoothstep(0.5, 0.8, bell)));
  const glow = float(1).sub(smoothstep(0.2, 1.55, bell));
  const answer = float(1)
    .sub(smoothstep(1.5, 5.5, dBoat))
    .add(abs(wakeRaw));
  const jellies = vec3(0.36, 0.26, 1)
    .mul(glow.mul(0.62).add(rimGlow.mul(0.38)).add(trail))
    .add(vec3(0.37, 0.83, 1).mul(core))
    .mul(shoal.mul(answer.add(0.57).add(beat.mul(0.16))))
    .mul(tilt.mul(0.29).add(0.75))
    // Interpolated offsets can point at a false centre across a cell boundary.
    .mul(float(1).sub(smoothstep(0.24, 0.38, jelly.x)))
    .mul(smoothstep(0.03, 0.13, jelly.y));
  const seaHaze = smoothstep(9, 40, length(cameraPosition.sub(positionWorld))).mul(
    current.x.mul(0.16).add(0.025),
  );
  const surface = mix(
    waterLit,
    lively
      .mul(float(1).sub(shade.mul(0.86)))
      .add(u.uSkyHor.mul(seaHaze))
      .mul(float(1).sub(tide.mul(0.62)))
      .add(vec3(0.55, 0.86, 0.94).mul(arms))
      .add(jellies)
      .add(vec3(0.03, 0.27, 0.29).mul(rim))
      .add(vec3(0.025, 0.96, 0.74).mul(bloom)),
    u.uShowcase,
  );
  const wallLight = smoothstep(0.45, 2.6, positionWorld.y);
  material.colorNode = mix(surface.add(vec3(0.018, 0.18, 0.19).mul(wallLight)), foamColor, foamAmt);
  // Shallow shores stay translucent emerald/teal while deep & abyssal zones turn rich opaque ink navy
  const depthOpacity = mix(float(0.76), float(0.98), shallowToDeep);
  material.opacityNode = clamp(
    depthOpacity.add(foamAmt.mul(0.22)).add(sonarWave.mul(0.15)),
    float(0.4),
    float(0.99),
  );
  // Selective MRT emissive: ONLY the bioluminescent sonar ring on the water blooms, keeping dark water crisp
  material.mrtNode = mrt({
    emissive: sonarColor.mul(0.26),
  });

  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 2;

  // Keep the opposite shore covered even when looking across the full diameter.
  const margin = Math.floor((OCEAN_SIZE / 2 - COVE_WALL_RADIUS - 1) / OCEAN_GRID_STEP);
  const snap = (x: number) =>
    Math.max(-margin, Math.min(margin, Math.round(x / OCEAN_GRID_STEP))) * OCEAN_GRID_STEP;
  const snapToBoat = (boatX: number, boatZ: number) => {
    const sx = snap(boatX);
    const sz = Math.max(-OCEAN_GRID_STEP, snap(boatZ));
    mesh.position.set(sx, 0, sz);
    uOceanOrigin.value.set(sx, sz);
  };

  return {
    mesh,
    geometry,
    material,
    uOceanOrigin,
    snapToBoat,
    dispose: () => {
      sdfLut.dispose();
      voronoiLut.dispose();
      planktonLut.dispose();
    },
  };
}
