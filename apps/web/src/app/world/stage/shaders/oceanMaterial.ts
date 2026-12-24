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
  mix,
  mrt,
  mx_noise_float,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  sqrt,
  step,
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
import { BAY_ISLANDS, BREAKER_Z, COVE_WALL_RADIUS, MOUTH_WIDTH, WATER_BANDS } from '../engine/sdf';
import { WAVE_COMPONENTS } from '../engine/swells';
import type { LampReflections } from './lampReflections';
import { marshMask } from './marshZone';
import {
  BATHY_RANGE_MAX,
  createCoveSdfLut,
  createSeaNoiseLut,
  SDF_LUT_HALF_EXTENT,
  SDF_LUT_MIN,
  SDF_LUT_RANGE,
  SDF_LUT_SPAN_WORLD,
} from './oceanLuts';
import { WEAR_STRENGTH } from './wornSurfaces';

/**
 * Crisp Stylized *Dredge* / *Wind Waker* Gerstner TSL Ocean (`ADR-049`, `ADR-050`, `exp/ocean-lut-gpu-opt`):
 * - Quantized boat-following `128x128` grid snapped to vertex spacing (zero vertex swimming, `FrontSide`)
 * - 5-wave directional Gerstner displacement (XZ crest pinching + analytical normals) scaled by
 *   `weather × shore-distance` bathymetry
 * - Boot-baked `512x512` Cove SDF + dock-bathymetry LUT (1 bilinear fetch replaces per-fragment island loop)
 * - Boot-baked seamless `256x256` smooth sea-noise LUT, domain-warped and read at two unrelated scales (no cell edges, no tiling)
 * - Sharp `Shallow` (emerald/teal) -> `Deep` (Prussian blue) -> `Abyss` (ink navy) ramp
 * - Stepped lacy foam along cliff SDF waterlines, hull collar, V-wake & storm crests
 * - Crisp live sun/moon specular glints + Schlick Fresnel sky reflections (dithering handled once in post)
 */

// The trawler's outline at the water, in boat space (+x bow).
const HULL_STERN = -0.87;
const HULL_BOW = 0.81;
const HULL_HALF_BEAM = 0.39;

export const OCEAN_SIZE = 124;
export const OCEAN_SEGMENTS = 128;
export const OCEAN_GRID_STEP = OCEAN_SIZE / OCEAN_SEGMENTS;

type FloatNode = Node<'float'>;

export type OceanUniforms = {
  uTime: ReturnType<typeof uniform<'float'>>;
  uSwell: ReturnType<typeof uniform<'float'>>;
  uDay: ReturnType<typeof uniform<'float'>>;
  uBoatPos: ReturnType<typeof uniform<'vec2'>>;
  /** `(cos, sin)` of the boat's yaw, for the waterline around its hull. */
  uBoatHeading: ReturnType<typeof uniform<'vec2'>>;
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
  lamps: LampReflections;
  uWakeOrigin: ReturnType<typeof uniform<'vec2'>>;
  uWakeSize: ReturnType<typeof uniform<'float'>>;
  onBindWakeNode?: (node: { value: Texture }) => void;
  /** Open empty water without cove SDF clamping, breakers, marsh, or shore foam (`?testsail`). */
  openSea?: boolean;
  /** `?style=cozy` stylized Dredge water pass. */
  cozy?: boolean;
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

  // Boot-time procedural LUTs (0 KB network; replaces live per-fragment SDF & noise loops)
  const sdfLut = createCoveSdfLut();
  const seaNoise = createSeaNoiseLut();
  const invSdfSpan = 1 / SDF_LUT_SPAN_WORLD;

  const material = new MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthTest = true;
  // A raised crest must occlude the far rows of this same transparent mesh.
  material.depthWrite = true;
  material.side = FrontSide;

  const openSea = u.openSea === true;
  const cozy = u.cozy === true;
  // World XZ coordinates for each grid vertex (snapped to vertex spacing to kill swimming).
  const worldXZ = vec2(positionLocal.x.add(uOceanOrigin.x), positionLocal.z.add(uOceanOrigin.y));
  const vertSdfUv = clamp(worldXZ.add(SDF_LUT_HALF_EXTENT).mul(invSdfSpan), 0, 1);
  const vertDist = texture(sdfLut, vertSdfUv).x.mul(SDF_LUT_RANGE).add(SDF_LUT_MIN);
  const vertShelter = openSea
    ? float(1)
    : float(0.12).add(smoothstep(float(0), float(8.5), vertDist).mul(0.88));
  const cozyWaveBoost = cozy ? mix(float(1.55), float(1.0), u.uDay) : float(1);
  const waveScale = float(1).add(u.uSwell.mul(1.45)).mul(vertShelter).mul(cozyWaveBoost);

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
  const channel = smoothstep(MOUTH_WIDTH + 3, MOUTH_WIDTH - 2, abs(worldXZ.x));
  const lip = smoothstep(-4, 0, front)
    .mul(smoothstep(5, 0, front))
    .mul(channel);
  const chop = sin(worldXZ.x.mul(1.34).sub(u.uTime.mul(1.72)))
    .mul(0.38)
    .add(sin(worldXZ.x.mul(0.18).add(u.uTime.mul(0.5))).mul(0.85));
  const swell = lip.mul(crossSea.mul(0.54).add(chop).add(2.65).add(u.uSwell.mul(0.72)));
  nzSum = nzSum.sub(front.mul(swell).mul(0.32));
  if (openSea) {
    // Stretch the outer rim radially in every direction so empty sea meets the fog horizon cleanly.
    const rim = max(abs(positionLocal.x), abs(positionLocal.z)).sub(57).max(float(0)).mul(22);
    const localLen = max(length(vec2(positionLocal.x, positionLocal.z)), float(0.001));
    const dirX = positionLocal.x.div(localLen);
    const dirZ = positionLocal.z.div(localLen);
    material.positionNode = vec3(
      positionLocal.x.add(dispX).add(dirX.mul(rim)),
      wySum,
      positionLocal.z.add(dispZ).add(dirZ.mul(rim)),
    );
  } else {
    const horizon = max(positionLocal.z.sub(57), float(0)).mul(22);
    material.positionNode = vec3(
      positionLocal.x.add(dispX),
      wySum.add(swell),
      positionLocal.z.add(dispZ).add(horizon).sub(lip.mul(0.72)),
    );
  }
  const macroNormal = normalize(vec3(nxSum.negate(), max(float(0.28), float(1).sub(nyDrop)), nzSum.negate()));
  material.normalNode = macroNormal;

  // Fragment ocean shading: 1 SDF/bathymetry LUT fetch + 3 sea-noise LUT fetches + wake/sonar.
  const fragXZ = positionWorld.xz;
  const fragSdfUv = clamp(fragXZ.add(SDF_LUT_HALF_EXTENT).mul(invSdfSpan), 0, 1);
  const sdfSample = texture(sdfLut, fragSdfUv);
  const fragSdf = openSea ? float(10.5) : sdfSample.x.mul(SDF_LUT_RANGE).add(SDF_LUT_MIN);
  const range = openSea ? float(WATER_BANDS.deep + 4) : sdfSample.y.mul(BATHY_RANGE_MAX);
  const dBoat = length(fragXZ.sub(u.uBoatPos));

  // Sample 128x128 boat-centered wake & sonar grid (Channel R = wake, Channel G = sonar pulse)
  const wakeUVRaw = fragXZ.sub(u.uWakeOrigin).div(u.uWakeSize).add(0.5);
  const wakeEdge = smoothstep(float(0), float(0.06), wakeUVRaw.x)
    .mul(smoothstep(float(1), float(0.94), wakeUVRaw.x))
    .mul(smoothstep(float(0), float(0.06), wakeUVRaw.y))
    .mul(smoothstep(float(1), float(0.94), wakeUVRaw.y));
  const wakeSample = texture(u.wakeSonarTex, clamp(wakeUVRaw, 0, 1));
  u.onBindWakeNode?.(wakeSample as unknown as { value: Texture });
  const wakeRaw = wakeSample.x.mul(wakeEdge);
  const sonarWave = wakeSample.y.mul(wakeEdge);

  // One continuous sea: smooth domain-warped noise at several scales (no cell edges). A slow warp
  // field bends the sample positions, then two rotated layers at unrelated periods (48 and 11 world
  // units) are read from the same boot-baked noise LUT, so no tile or disc ever repeats in view.
  const fragShelter = float(0.32).add(smoothstep(float(0), float(8.5), fragSdf).mul(0.68));
  const warpUv = fragXZ.mul(1 / 71).add(vec2(u.uTime.mul(0.0031), u.uTime.mul(-0.0024)));
  const warp = texture(seaNoise, warpUv).zw.sub(0.5).mul(7.5);
  const warped = fragXZ.add(warp);
  const noiseUvA = vec2(
    warped.x.mul(0.83).sub(warped.y.mul(0.55)),
    warped.x.mul(0.55).add(warped.y.mul(0.83)),
  )
    .mul(1 / 48)
    .add(vec2(u.uTime.mul(0.0042), u.uTime.mul(0.0057)));
  const noiseUvB = vec2(warped.x.mul(0.6).add(warped.y.mul(0.8)), warped.x.mul(-0.8).add(warped.y.mul(0.6)))
    .mul(1 / 11)
    .add(vec2(u.uTime.mul(-0.0071), u.uTime.mul(0.0049)));
  const nA = texture(seaNoise, noiseUvA);
  const nB = texture(seaNoise, noiseUvB);
  // Organic cross-wind ripples sampled in warped, rotated space so no grid or stripe pattern repeats.
  const rotChop = vec2(
    warped.x.mul(0.88).sub(warped.y.mul(0.47)),
    warped.x.mul(0.47).add(warped.y.mul(0.88)),
  );
  const chopUV = rotChop
    .mul(vec2(1 / 17, 1 / 13))
    .add(vec2(nA.z.mul(0.28).add(u.uTime.mul(0.011)), nB.w.mul(0.32).sub(u.uTime.mul(0.014))));
  const rippleNoise = texture(seaNoise, chopUV);
  const fleck = smoothstep(float(0.42), float(0.78), rippleNoise.r).mul(nB.g).mul(fragShelter);
  // Broad wind patches: smooth, stretched by the warp, never round.
  const wind = smoothstep(float(0.4), float(0.72), nB.x.mul(0.6).add(nA.y.mul(0.4)));
  // Caustic / lace lines: iso-contours of the smooth field, so they curve and loop, never meet at hexagons.
  const vorEdge = abs(nA.x.mul(0.55).add(nB.y.mul(0.45)).sub(0.5)).mul(0.62);
  const vorCellVec = vec2(nA.z.sub(0.5), nB.w.sub(0.5)).mul(0.8);

  // Subtle balanced ripple normal perturbation for broken nautical glints without corduroy striping
  const facetStrength = float(0.028).mul(fragShelter);
  const ripX = vorCellVec.x.add(rippleNoise.r.sub(0.5).mul(1.2)).mul(facetStrength);
  const ripZ = vorCellVec.y.add(rippleNoise.g.sub(0.5).mul(1.4)).mul(facetStrength);
  const nW = normalize(macroNormal.add(vec3(ripX, float(0), ripZ)));

  // Sharp Shallow -> Deep -> Abyss bathymetry ramp + subtle wave-crest subsurface teal
  const shallowToDeep = smoothstep(float(WATER_BANDS.shelf), float(WATER_BANDS.deep), range);
  const deepToAbyss = smoothstep(float(WATER_BANDS.drop), float(WATER_BANDS.abyss), range);
  const crestSubsurface = smoothstep(float(0.02), float(0.14), positionWorld.y).mul(
    mix(float(0.18), float(0.06), deepToAbyss),
  );
  const shelf = float(1).sub(shallowToDeep);
  // Fold a fixed noise field into angular ridges. Only the refracted offset moves.
  const bed = texture(seaNoise, fragXZ.mul(1 / 39).add(vorCellVec.mul(0.012)));
  const ridge = max(abs(bed.x.sub(0.5)), abs(bed.y.sub(0.5)).mul(0.8));
  const stones = smoothstep(0.035, 0.27, ridge).mul(shelf).mul(0.72);
  const shallowCaustic = smoothstep(0.075, 0.008, vorEdge).mul(shelf).mul(u.uDay.mul(0.12).add(0.02));
  const deepMix = mix(u.uWaterShallow, u.uWaterDeep, shallowToDeep);
  const rockBed = mix(deepMix, vec3(0.008, 0.032, 0.036), stones.mul(0.76));
  // Bell Marsh: silted bottle-green water with drifting rafts of duckweed.
  const marsh = openSea ? float(0) : marshMask(fragXZ);
  const weed = smoothstep(0.6, 0.68, nB.x.mul(0.3).add(rippleNoise.r.mul(0.7)))
    .mul(float(1).sub(smoothstep(2, 9, fragSdf)))
    .mul(marsh);
  // Coral in the eastern shallows falls away to muted slate-violet at the lip of the shelf.
  const site = BAY_ISLANDS.find((i) => i.id === 'stack-e');
  const delta = fragXZ.sub(vec2(site?.x ?? 28, site?.z ?? 8));
  const cove = float(1).sub(smoothstep(20, 145, dot(delta, delta).add(nB.y.mul(14))));
  const coral = mix(vec3(0.24, 0.072, 0.048), vec3(0.065, 0.042, 0.085), shallowToDeep);
  const rockTint = mix(rockBed, coral, cove.mul(0.58).mul(float(1).sub(stones.mul(0.55))));
  const baseWater = mix(rockTint, u.uWaterAbyss, deepToAbyss).add(
    u.uWaterShallow.mul(crestSubsurface.add(shallowCaustic)),
  );

  // Crisp stepped lacy foam bands along cliff SDF, hull & wake
  const foamLace = smoothstep(float(0.22), float(0.04), vorEdge).mul(1.05);
  const shoreMask = smoothstep(float(1.1), float(0.0), fragSdf).mul(
    smoothstep(float(-0.2), float(0.08), fragSdf),
  );
  const shoreFoam = smoothstep(
    float(0.28),
    float(0.62),
    shoreMask
      .mul(float(0.62).add(sin(fragSdf.mul(5.2).sub(u.uTime.mul(2.0))).mul(0.22)))
      .mul(float(0.42).add(foamLace.mul(0.85)))
      .mul(float(0.45).add(rippleNoise.g.mul(1.1))),
  );

  // Tight lacy hull waterline foam collar + stepped V-wake ribbon (zero circular halo)
  const hullRing = smoothstep(float(0.68), float(0.35), dBoat).mul(wakeRaw);
  const wakeStepped = smoothstep(float(0.1), float(0.52), wakeRaw).mul(
    float(0.32).add(wind.mul(0.34)).add(foamLace.mul(0.28)),
  );

  // Delicate lacy storm whitecaps strictly on highest outer Gerstner crests
  // Whitecaps are thin broken lace riding the crests (iso-lines of the smooth field), feathered in
  // by crest height, so a high wave peak never turns into a solid white disc.
  const stormCrest = smoothstep(float(0.42), float(0.95), u.uSwell)
    .mul(smoothstep(float(0.1), float(0.5), positionWorld.y))
    .mul(smoothstep(float(0.3), float(0.75), wind.mul(0.5).add(nA.x.mul(0.5))))
    .mul(smoothstep(float(0.06), float(0.012), vorEdge).mul(0.8));

  const breaking = smoothstep(2.1, 3.6, positionWorld.y.add(vorCellVec.y.mul(1.7))).mul(
    smoothstep(float(0.08), float(0.015), vorEdge),
  );
  const wash = openSea
    ? float(0)
    : smoothstep(44, 52, fragXZ.y)
        .mul(smoothstep(58, 54, fragXZ.y))
        .mul(smoothstep(MOUTH_WIDTH + 2, MOUTH_WIDTH, abs(fragXZ.x)))
        .mul(smoothstep(0.13, 0.02, vorEdge))
        .mul(
          sin(fragXZ.y.mul(3).add(u.uTime.mul(3)))
            .mul(0.14)
            .add(0.21),
        );
  // A feeding fish breaks the surface twice, somewhere new each time. The water noise breaks the
  // rings up, and they die away before the next cycle starts.
  const clock = u.uTime.mul(0.19).add(0.12);
  const age = fract(clock);
  const hop = fract(sin(vec2(127.1, 311.7).mul(floor(clock))).mul(43758.5453)).sub(0.5);
  const spot = vec2(2.2, -4.5).add(hop.mul(vec2(11, 8)));
  const ripple = length(fragXZ.sub(spot)).sub(age.mul(1.65)).add(rippleNoise.r.sub(0.5).mul(0.3));
  const rings = smoothstep(0.07, 0.01, abs(ripple))
    .add(smoothstep(0.055, 0.008, abs(ripple.add(0.32))).mul(0.6))
    .mul(sin(age.mul(Math.PI)))
    .mul(float(1).sub(u.uSwell))
    .mul(smoothstep(0.3, 0.62, rippleNoise.g))
    .mul(0.3);
  const foamAmt = clamp(
    breaking
      .add(rings)
      .add(wash)
      .add(shoreFoam.mul(rippleNoise.g.mul(0.68).add(0.2)).mul(nB.x.mul(0.45).add(0.55)))
      .add(hullRing.mul(0.36))
      .add(wakeStepped.mul(0.82))
      .add(stormCrest.mul(0.58)),
    float(0),
    float(0.88),
  );
  // Dirty sea-foam green-grey instead of crisp cutout white
  const foamColor = vec3(0.42, 0.49, 0.46).mul(nB.z.mul(0.55).add(0.55)).mul(u.uDay.mul(0.52).add(0.48));

  // Restrained Schlick Fresnel reflection against analytic sky gradient (kills glossy plastic sheet)
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndotv = clamp(abs(dot(nW, viewDir)), float(0), float(1));
  const fresnel = float(0.022)
    .add(float(0.34).mul(pow(float(1).sub(ndotv), float(4.4))))
    .mul(float(1).sub(u.uSwell.mul(0.58)));
  const skyRefl = mix(u.uSkyHor, u.uSkyTop, clamp(viewDir.y.mul(0.65), float(0), float(0.55)));

  // Tight, rippled sun/moon specular glints (kills broad airbrushed highlight blotch)
  const lightDir = normalize(u.uSunDir);
  const halfVec = normalize(lightDir.add(viewDir));
  const ndoth = clamp(dot(nW, halfVec), float(0), float(1));
  const specCore = pow(ndoth, float(180)).mul(mix(float(0.12), float(0.28), u.uDay));
  const specSheen = pow(ndoth, float(32))
    .mul(mix(float(0.018), float(0.04), u.uDay))
    .mul(float(1).sub(u.uSwell.mul(0.85)));
  // A broken vertical path of warm light along the solar bearing.
  const alignment = abs(viewDir.x.mul(lightDir.z).sub(viewDir.z.mul(lightDir.x)));
  const streak = smoothstep(float(0.1), float(0.0), alignment.add(nA.x.sub(0.5).mul(0.06)))
    .mul(float(0.25).add(wind.mul(1.15)))
    .mul(smoothstep(float(-0.018), float(0.035), nW.z))
    .mul(smoothstep(float(0.35), float(0.8), viewDir.z))
    .mul(sin(u.uDay.mul(Math.PI)))
    .mul(float(1).sub(u.uSwell.mul(0.9)));
  const specLight = u.uSunColor
    .mul(specCore.add(specSheen).add(streak.mul(0.48)))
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

  // Break broad reflections and lantern pools with wind silt and soft warped ripples.
  const turbidity = nB.z.mul(0.4).add(nA.w.mul(0.24)).add(rippleNoise.r.mul(0.34)).add(0.38);
  const lampChop = rippleNoise.r.mul(0.65).add(0.55);
  const waterLit = mix(baseWater.mul(turbidity), skyRefl, fresnel)
    .add(u.uWaterShallow.mul(wind).mul(0.11))
    .add(u.uSkyHor.mul(fleck).mul(0.075))
    .add(specLight.mul(rippleNoise.r.mul(0.85).add(0.4)))
    .add(u.uLampColor.mul(lAtten.mul(lWrap).mul(0.22).mul(lampChop)))
    .add(sonarColor);

  // Worn water (S5-03): short wind-cut strokes and angular seabed plates replace the smooth wash.
  // Strokes lie across the wind, stretched four to one, and fade out before they can shimmer.
  // Procedural noise, not the tiled LUT: at stroke size a tile repeats every few units and reads as
  // ruled lines. Two layers at different sizes, headings and drifts never line up twice.
  const flow = fragXZ.add(warp.mul(0.45)).add(vec2(u.uTime.mul(0.11), u.uTime.mul(-0.07)));
  const long = mx_noise_float(vec2(flow.x.mul(1 / 3.1), flow.y.mul(1 / 0.95)));
  const short = mx_noise_float(
    vec2(
      flow.x
        .mul(0.91)
        .sub(flow.y.mul(0.41))
        .add(u.uTime.mul(0.09))
        .mul(1 / 1.45),
      flow.x
        .mul(0.41)
        .add(flow.y.mul(0.91))
        .mul(1 / 0.6),
    ),
  );
  const stroke = long.mul(0.68).add(short.mul(0.5));
  // Gusts: some stretches are ruffled hard, others lie almost flat.
  const gust = smoothstep(float(0.3), float(0.72), nA.y.mul(0.55).add(nB.x.mul(0.45))).add(0.15);
  const near = float(1).sub(smoothstep(float(22), float(60), length(cameraPosition.sub(positionWorld))));
  const trough = smoothstep(float(0.06), float(0.38), stroke).mul(gust).mul(near);
  const crest = smoothstep(float(0.1), float(0.42), stroke.negate())
    .mul(gust)
    .mul(smoothstep(float(0.35), float(0.75), nB.y))
    .mul(near);
  // Triangular plates of rock seen through the shallows, each its own tone.
  // Bent by the same noise, so the plates' edges never rule straight lines across the shallows.
  const bent = warped.add(vec2(long.mul(0.9), short.mul(0.7)));
  const plate = vec2(bent.x.mul(0.8).add(bent.y.mul(0.6)), bent.x.mul(-0.6).add(bent.y.mul(0.8))).mul(0.62);
  const corner = floor(plate);
  const half = step(float(1), fract(plate.x).add(fract(plate.y)));
  const plateTone = fract(
    sin(corner.x.mul(127.1).add(corner.y.mul(311.7)).add(half.mul(74.7))).mul(43758.5453),
  );
  const plates = smoothstep(float(0.45), float(0.55), plateTone)
    .mul(plateTone)
    .mul(shelf)
    .mul(float(1).sub(smoothstep(float(2.5), float(11), fragSdf)))
    .mul(float(1).sub(marsh))
    .mul(u.uDay.mul(0.8).add(0.2));
  const worn = waterLit
    .mul(float(1).sub(trough.mul(0.24)))
    .add(u.uSkyHor.mul(crest.mul(0.12)))
    .add(vec3(0.016, 0.05, 0.036).mul(plates));

  const marshLight = u.uDay.mul(0.8).add(0.2);
  const marshWater = mix(vec3(0.022, 0.06, 0.028), vec3(0.085, 0.14, 0.036), weed).mul(marshLight);
  const sea = mix(waterLit, worn, float(WEAR_STRENGTH));
  const surface = mix(sea, marshWater.add(sea.mul(0.3)), marsh.mul(0.82));
  // Pale facets of the seabed show through where the water is thin, close under the rocks.
  const facets = smoothstep(0.2, 0.3, ridge)
    .mul(float(1).sub(smoothstep(1.5, 7, fragSdf)))
    .mul(float(1).sub(marsh))
    .mul(u.uDay.mul(0.8).add(0.2));
  const bedShow = vec3(0.035, 0.12, 0.085).mul(facets);
  const wallLight = smoothstep(0.45, 2.6, positionWorld.y);
  // Waterline (S5-08): the sea is darker against the hull and breaks in a thin worn lip of foam,
  // so the trawler reads as sitting in it. The footprint is the GLB hull where the water cuts it.
  const rel = fragXZ.sub(u.uBoatPos);
  const along = rel.x.mul(u.uBoatHeading.x).sub(rel.y.mul(u.uBoatHeading.y));
  const across = abs(rel.x.mul(u.uBoatHeading.y).add(rel.y.mul(u.uBoatHeading.x)));
  const hx = clamp(along, HULL_STERN, HULL_BOW);
  const aft = clamp(
    hx
      .negate()
      .sub(0.47)
      .div(-HULL_STERN - 0.47),
    0,
    1,
  );
  const fore = clamp(hx.sub(0.2).div(HULL_BOW - 0.2), 0, 1);
  const halfWidth = sqrt(max(float(1).sub(aft.mul(aft)), float(0)))
    .mul(float(1).sub(fore.mul(fore).mul(fore)))
    .mul(HULL_HALF_BEAM);
  const hullDist = length(vec2(along.sub(hx), max(across.sub(halfWidth), float(0))));
  const shade = smoothstep(0.34, 0.02, hullDist);
  // Worn, not a drawn ring: patches along the hull swell the lip, thin it or leave a gap, the ripples
  // tear its edge, and its colour goes from grey to a silty olive.
  const patch = mx_noise_float(fragXZ.mul(4.6).add(vec2(u.uTime.mul(0.23), u.uTime.mul(-0.17))));
  const reachOut = patch.mul(0.09).add(0.085);
  const torn = hullDist.add(rippleNoise.r.sub(0.5).mul(0.11));
  const wetLip = smoothstep(reachOut, reachOut.mul(0.25), torn)
    .mul(smoothstep(-0.22, 0.2, patch.add(short.mul(0.25))))
    .mul(rippleNoise.r.mul(0.7).add(0.5));
  const silt = mix(foamColor, vec3(0.2, 0.22, 0.15), smoothstep(-0.3, 0.45, short));
  const lipTint = mix(u.uSkyHor, silt, float(0.45)).mul(u.uDay.mul(0.4).add(0.5));

  // Lamp light (S8-04): the strokes that roughen the sea also bend and break each column, so it
  // moves with the water and never repeats. In the marsh it turns a sick greenish amber and has to
  // carry through the fog.
  const lampRipple = short.mul(0.22).add(rippleNoise.r.sub(0.5).mul(0.3));
  const lampLight = u.uLampColor.rgb
    .mul(mix(vec3(1.0, 0.64, 0.34), vec3(0.85, 0.95, 0.42), marsh))
    .mul(u.lamps.sample(fragXZ, normalize(viewDir.xz), lampRipple));
  const lamplit = surface
    .add(bedShow)
    .add(vec3(0.012, 0.068, 0.072).mul(wallLight))
    .add(lampLight.mul(1.25));
  const open = mix(lamplit, foamColor, foamAmt);
  if (cozy) {
    // Cozy Dredge-style water (Round 3):
    // - Use shore distance (`fragSdf`) for shallow-to-deep ramp so turquoise faceted shallows hug
    //   the piers & rocks while the foreground opens into rich cobalt-cerulean (day) or deep
    //   dangerous Prussian indigo (night).
    // - Replace giant smooth crest blobs & oval pills with layered crisp stylized swell ribbons.
    const shoreBlend = smoothstep(float(1.8), float(9.5), fragSdf);
    const farBlend = smoothstep(float(7.5), float(19.0), fragSdf);
    const midDeep = mix(u.uWaterShallow, u.uWaterDeep, shoreBlend);
    const deepCol = mix(midDeep, u.uWaterAbyss, farBlend);

    // Unwarped rotated faceted rock plates strictly in shallow shelf (< 5.6u from shore/piers)
    const pRot = vec2(
      fragXZ.x.mul(0.86).sub(fragXZ.y.mul(0.5)),
      fragXZ.x.mul(0.5).add(fragXZ.y.mul(0.86)),
    ).mul(0.76);
    const pId = floor(pRot);
    const pHalf = step(float(1), fract(pRot.x).add(fract(pRot.y)));
    const pRand = fract(sin(pId.x.mul(127.1).add(pId.y.mul(311.7)).add(pHalf.mul(74.7))).mul(43758.5453));
    const pStep = smoothstep(float(0.25), float(0.32), pRand)
      .mul(0.5)
      .add(smoothstep(float(0.65), float(0.72), pRand).mul(0.5));
    const shoreShallow = smoothstep(float(5.6), float(0.6), fragSdf).mul(float(1).sub(marsh));
    const plateDay = mix(vec3(0.028, 0.165, 0.175), vec3(0.068, 0.295, 0.275), pStep);
    const plateNight = mix(vec3(0.008, 0.042, 0.068), vec3(0.022, 0.125, 0.145), pStep);
    const plateCol = mix(plateNight, plateDay, u.uDay);
    const withShallow = mix(deepCol, plateCol, shoreShallow.mul(mix(float(0.58), float(0.8), u.uDay)));

    // Constant per-frame camera-aligned wave axes (using boat-to-camera, NOT per-pixel viewDir!)
    // keep swells, streaks, and lamp bars straight & horizontal from ALL 360° angles.
    const camDirXZ = normalize(
      vec2(cameraPosition.x.sub(u.uBoatPos.x), cameraPosition.z.sub(u.uBoatPos.y)).add(vec2(0, 1e-6)),
    );
    const camRightXZ = vec2(camDirXZ.y.negate(), camDirXZ.x);
    const uAlong = dot(fragXZ, camDirXZ);
    const uAcross = dot(fragXZ, camRightXZ);

    // Layered directional painted swells (boat-scaled, clearly readable across foreground!)
    const swellA = sin(uAlong.mul(1.55).add(nA.x.mul(3.4)).sub(u.uTime.mul(1.05)));
    const swellB = sin(uAlong.mul(2.7).sub(uAcross.mul(0.28)).add(nB.y.mul(2.8)).sub(u.uTime.mul(0.8)));
    const swellCombined = swellA.mul(0.6).add(swellB.mul(0.4));
    const troughBand = smoothstep(float(-0.46), float(-0.16), swellCombined);
    const troughTint = mix(vec3(0.48, 0.6, 0.8), vec3(0.76, 0.84, 0.9), u.uDay);
    const waterSwell = mix(withShallow.mul(troughTint), withShallow, troughBand);

    // Organic thin stretched horizontal wave-crest streaks in camera-aligned space
    const stretchA = texture(
      seaNoise,
      vec2(uAcross.mul(0.055).add(u.uTime.mul(0.004)), uAlong.mul(0.28).sub(u.uTime.mul(0.012))),
    );
    const stretchB = texture(
      seaNoise,
      vec2(uAcross.mul(0.11).sub(u.uTime.mul(0.005)), uAlong.mul(0.5).sub(u.uTime.mul(0.018))),
    );
    const streakBand = smoothstep(
      float(0.64),
      float(0.74),
      stretchA.r.mul(0.55).add(stretchB.g.mul(0.45)),
    ).mul(smoothstep(float(-0.15), float(0.35), swellCombined));
    const thinGlint = smoothstep(
      float(0.74),
      float(0.85),
      stretchB.r.mul(0.65).add(stretchA.g.mul(0.35)),
    ).mul(smoothstep(float(0.05), float(0.48), swellCombined));
    const ridgeCol = mix(vec3(0.05, 0.145, 0.24), vec3(0.075, 0.24, 0.31), u.uDay);
    const glintCol = mix(vec3(0.16, 0.34, 0.48), vec3(0.32, 0.54, 0.58), u.uDay);
    const oceanTextured = mix(
      mix(waterSwell, ridgeCol, streakBand.mul(mix(float(0.46), float(0.42), u.uDay))),
      glintCol,
      thinGlint.mul(mix(float(0.2), float(0.28), u.uDay)),
    );
    // Preserve Bell Marsh's signature murky bottle-green/jade water (original-bell-marsh-full.webp).
    const cozyMarshDay = mix(vec3(0.025, 0.095, 0.072), vec3(0.085, 0.185, 0.082), weed);
    const cozyMarshNight = mix(vec3(0.008, 0.036, 0.03), vec3(0.03, 0.082, 0.042), weed);
    const cozyMarshCol = mix(cozyMarshNight, cozyMarshDay, u.uDay);
    const waterTextured = mix(oceanTextured, cozyMarshCol, marsh.mul(0.82));

    // Subtle sky Fresnel + crisp directional sun/moon glints
    const crispSkyRefl = mix(u.uSkyHor, u.uSkyTop, float(0.32));
    const cozyFresnel = pow(float(1).sub(ndotv), float(4.2)).mul(mix(float(0.14), float(0.18), u.uDay));
    const specTick = smoothstep(float(0.26), float(0.32), specCore.add(specSheen.mul(0.55))).mul(
      mix(float(0.3), float(0.72), u.uDay),
    );

    // Ripple-broken warm bow-lantern reflection underneath the boat (horizontal from any angle)
    const boatBar = smoothstep(
      float(-0.22),
      float(0.28),
      sin(uAlong.mul(7.6).sub(u.uTime.mul(2.4)).add(nB.x.mul(3.0))),
    );
    const boatGlow = exp(dot(lVec, lVec).mul(-0.92))
      .mul(u.uLampPower)
      .mul(boatBar.mul(0.72).add(0.28))
      .mul(float(1).sub(u.uDay.mul(0.92)));
    const baseCozy = mix(waterTextured, crispSkyRefl, cozyFresnel)
      .add(u.uSunColor.mul(specTick))
      .add(u.uLampColor.rgb.mul(vec3(1.0, 0.68, 0.26)).mul(boatGlow.mul(0.95)))
      .add(sonarColor);

    // Crisp horizontal broken amber-gold lamp reflections slicing across dark night water
    const barWave = sin(uAlong.mul(7.2).sub(u.uTime.mul(2.2)).add(nB.x.mul(3.6)));
    const barBreak = smoothstep(float(-0.2), float(0.2), barWave);
    const rawLamp = u.lamps.sample(fragXZ, normalize(viewDir.xz), lampRipple.mul(0.45));
    const lampQuant = smoothstep(float(0.1), float(0.28), rawLamp)
      .mul(0.55)
      .add(smoothstep(float(0.34), float(0.56), rawLamp).mul(0.45));
    const crispLamp = u.uLampColor.rgb
      .mul(vec3(1.0, 0.68, 0.24))
      .mul(lampQuant.mul(barBreak.mul(0.84).add(0.16)))
      .mul(2.35);

    // Broken stylized shore foam hugging pilings/rocks + crisp boat wake
    const foamBreak = smoothstep(float(0.36), float(0.66), nB.x.mul(0.55).add(rippleNoise.g.mul(0.6)));
    const cleanShore = smoothstep(
      float(0.36),
      float(0.5),
      shoreMask
        .mul(float(0.6).add(foamBreak.mul(0.6)))
        .mul(float(0.72).add(sin(fragSdf.mul(5.2).sub(u.uTime.mul(1.8))).mul(0.28))),
    );
    const cleanWake = smoothstep(float(0.18), float(0.32), wakeRaw);
    const cleanFoam = clamp(
      max(cleanShore.mul(0.76), cleanWake.mul(0.88)).add(stormCrest.mul(0.72)).add(hullRing.mul(0.5)),
      float(0),
      float(0.92),
    );
    const cozyFoamCol = mix(vec3(0.34, 0.5, 0.64), vec3(0.88, 0.96, 1.0), u.uDay);
    const cozyOpen = mix(baseCozy.add(crispLamp), cozyFoamCol, cleanFoam);
    const cozyLip = mix(vec3(0.48, 0.66, 0.78), vec3(0.9, 0.96, 1.0), u.uDay);
    const cozyWetLip = smoothstep(float(0.11), float(0.035), hullDist).mul(float(0.68));
    material.colorNode = mix(cozyOpen.mul(float(1).sub(shade.mul(0.36))), cozyLip, cozyWetLip);
  } else {
    material.colorNode = mix(open.mul(float(1).sub(shade.mul(0.45))), lipTint, wetLip.mul(0.7));
  }
  // Dense murky shallows darkening smoothly into opaque ink navy abyss
  const depthOpacity = mix(float(0.88), float(0.99), shallowToDeep);
  material.opacityNode = clamp(
    depthOpacity.add(foamAmt.mul(0.22)).add(sonarWave.mul(0.15)).add(shade.mul(0.1)),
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
  const snap = (x: number) => {
    const step = Math.round(x / OCEAN_GRID_STEP);
    return (openSea ? step : Math.max(-margin, Math.min(margin, step))) * OCEAN_GRID_STEP;
  };
  const snapToBoat = (boatX: number, boatZ: number) => {
    const sx = snap(boatX);
    const sz = openSea ? snap(boatZ) : Math.max(-1, snap(boatZ));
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
      seaNoise.dispose();
    },
  };
}
