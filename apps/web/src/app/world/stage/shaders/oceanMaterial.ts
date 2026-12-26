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
  mx_noise_float,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  sqrt,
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
import { BREAKER_Z, COVE_WALL_RADIUS, MOUTH_WIDTH, WATER_BANDS } from '../engine/sdf';
import { WAVE_COMPONENTS } from '../engine/swells';
import type { LampReflections } from './lampReflections';
import { marshMask } from './marshZone';
import { SHORE_FOAM } from './oceanLook';
import {
  BATHY_RANGE_MAX,
  createCoveSdfLut,
  createSeaNoiseLut,
  SDF_LUT_HALF_EXTENT,
  SDF_LUT_MIN,
  SDF_LUT_RANGE,
  SDF_LUT_SPAN_WORLD,
} from './oceanLuts';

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
  coherentPilot?: boolean;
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
  // World XZ coordinates for each grid vertex (snapped to vertex spacing to kill swimming).
  const worldXZ = vec2(positionLocal.x.add(uOceanOrigin.x), positionLocal.z.add(uOceanOrigin.y));
  const vertSdfUv = clamp(worldXZ.add(SDF_LUT_HALF_EXTENT).mul(invSdfSpan), 0, 1);
  const vertDist = texture(sdfLut, vertSdfUv).x.mul(SDF_LUT_RANGE).add(SDF_LUT_MIN);
  const vertShelter = openSea
    ? float(1)
    : float(0.12).add(smoothstep(float(0), float(8.5), vertDist).mul(0.88));
  const waveBoost = mix(float(1.55), float(1.0), u.uDay);
  const waveScale = float(1).add(u.uSwell.mul(1.45)).mul(vertShelter).mul(waveBoost);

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
  const fragShoreSdf = openSea ? float(10.5) : sdfSample.z.mul(SDF_LUT_RANGE).add(SDF_LUT_MIN);
  const range = openSea ? float(WATER_BANDS.deep + 4) : sdfSample.y.mul(BATHY_RANGE_MAX);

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
  // Broad wind patches: smooth, stretched by the warp, never round.
  const wind = smoothstep(float(0.4), float(0.72), nB.x.mul(0.6).add(nA.y.mul(0.4)));
  // Caustic / lace lines: iso-contours of the smooth field, so they curve and loop, never meet at hexagons.
  const vorEdge = abs(nA.x.mul(0.55).add(nB.y.mul(0.45)).sub(0.5)).mul(0.62);
  const vorCellVec = vec2(nA.z.sub(0.5), nB.w.sub(0.5)).mul(0.8);

  // Subtle balanced ripple normal perturbation for broken nautical glints without corduroy striping
  const facetStrength = float(0.028).mul(fragShelter);
  const ripX = vorCellVec.x.add(rippleNoise.r.sub(0.5).mul(1.2)).mul(facetStrength);
  const ripZ = vorCellVec.y.add(rippleNoise.g.sub(0.5).mul(1.4)).mul(facetStrength);
  const nW = normalize((u.coherentPilot ? vec3(0, 1, 0) : macroNormal).add(vec3(ripX, float(0), ripZ)));

  // Shallow -> Deep bathymetry factor (drives water opacity)
  const shallowToDeep = smoothstep(float(WATER_BANDS.shelf), float(WATER_BANDS.deep), range);
  // Bell Marsh: silted bottle-green water with drifting rafts of duckweed.
  const marsh = openSea ? float(0) : marshMask(fragXZ);
  const weed = smoothstep(0.6, 0.68, nB.x.mul(0.3).add(rippleNoise.r.mul(0.7)))
    .mul(float(1).sub(smoothstep(2, 9, fragSdf)))
    .mul(marsh);

  // Shore waterline band (visible rocks/cliffs only — excludes hidden placeholder town disks),
  // hull ring & storm whitecaps
  const shoreMask = smoothstep(float(SHORE_FOAM.width), float(0.0), fragShoreSdf).mul(
    smoothstep(float(-0.2), float(0.08), fragShoreSdf),
  );
  const stormCrest = smoothstep(float(0.42), float(0.95), u.uSwell)
    .mul(smoothstep(float(0.1), float(0.5), positionWorld.y))
    .mul(smoothstep(float(0.3), float(0.75), wind.mul(0.5).add(nA.x.mul(0.5))))
    .mul(smoothstep(float(0.06), float(0.012), vorEdge).mul(0.8));

  // View vector & tight rippled sun/moon specular glint terms
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndotv = clamp(abs(dot(nW, viewDir)), float(0), float(1));
  const lightDir = normalize(u.uSunDir);
  const halfVec = normalize(lightDir.add(viewDir));
  const ndoth = clamp(dot(nW, halfVec), float(0), float(1));
  const specCore = pow(ndoth, float(180)).mul(mix(float(0.12), float(0.28), u.uDay));
  const specSheen = pow(ndoth, float(32))
    .mul(mix(float(0.018), float(0.04), u.uDay))
    .mul(float(1).sub(u.uSwell.mul(0.85)));

  // Vector from fragment to boat bow lantern for warm ripple-broken water reflection
  const lVec = vec3(u.uBoatPos.x, float(0.74), u.uBoatPos.y).sub(positionWorld);

  // Bioluminescent sonar glow painted over water & shoreline cliffs
  const sonarColor = vec3(0.16, 0.78, 0.7).mul(sonarWave.mul(sonarWave).mul(0.54));

  // Procedural noise offsets bend and break each lamp reflection column so it moves with the sea.
  const flow = fragXZ.add(warp.mul(0.45)).add(vec2(u.uTime.mul(0.11), u.uTime.mul(-0.07)));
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

  // Waterline hull distance: darker sea and crisp foam collar against the GLB hull silhouette.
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
  const lampRipple = short.mul(0.22).add(rippleNoise.r.sub(0.5).mul(0.3));

  // Stylized Dredge water:
  // - Shallow-to-deep ramp from `fragSdf` so turquoise faceted shallows hug piers & rocks while
  //   open water shifts into calm teal-blue (day) or dark Prussian indigo (night).
  // - Layered camera-aligned swells and stretched crest streaks stay horizontal from every angle.
  const shoreBlend = smoothstep(float(1.8), float(9.5), fragSdf);
  const farBlend = smoothstep(float(7.5), float(19.0), fragSdf);
  const midDeep = mix(u.uWaterShallow, u.uWaterDeep, shoreBlend);
  const deepCol = mix(midDeep, u.uWaterAbyss, farBlend);

  // Soft organic shallow-water variation using domain-warped sea noise (no hard triangle facets).
  const shallowVar = smoothstep(float(0.28), float(0.76), nA.y.mul(0.6).add(nB.x.mul(0.4)));
  const shoreShallow = smoothstep(float(5.6), float(0.6), fragSdf).mul(float(1).sub(marsh));
  const shallowDay = mix(vec3(0.026, 0.135, 0.155), vec3(0.056, 0.235, 0.23), shallowVar);
  const shallowNight = mix(vec3(0.008, 0.036, 0.062), vec3(0.019, 0.098, 0.12), shallowVar);
  const shallowCol = mix(shallowNight, shallowDay, u.uDay);
  const withShallow = mix(deepCol, shallowCol, shoreShallow.mul(mix(float(0.55), float(0.76), u.uDay)));

  // Constant per-frame camera-aligned wave axes (using boat-to-camera, NOT per-pixel viewDir!)
  // keep swells, streaks, and lamp bars straight & horizontal from ALL 360° angles.
  const camDirXZ = normalize(
    vec2(cameraPosition.x.sub(u.uBoatPos.x), cameraPosition.z.sub(u.uBoatPos.y)).add(vec2(0, 1e-6)),
  );
  const camRightXZ = vec2(camDirXZ.y.negate(), camDirXZ.x);
  const windDir = vec2(0.37, 0.929);
  const windAcross = vec2(-0.929, 0.37);
  const uAlong = dot(fragXZ, u.coherentPilot ? windDir : camDirXZ);
  const uAcross = dot(fragXZ, u.coherentPilot ? windAcross : camRightXZ);

  // Layered directional painted swells
  const swellA = sin(
    uAlong
      .mul(u.coherentPilot ? 8.6 : 1.55)
      .add(nA.x.mul(3.4))
      .sub(u.uTime.mul(1.05)),
  );
  const swellB = sin(
    uAlong
      .mul(u.coherentPilot ? 14.2 : 2.7)
      .sub(uAcross.mul(u.coherentPilot ? 3.1 : 0.28))
      .add(nB.y.mul(2.8))
      .sub(u.uTime.mul(0.8)),
  );
  const swellCombined = swellA.mul(0.6).add(swellB.mul(0.4));
  const troughBand = smoothstep(float(-0.46), float(-0.16), swellCombined);
  const troughTint = u.coherentPilot
    ? mix(vec3(0.83, 0.88, 0.92), vec3(0.91, 0.94, 0.96), u.uDay)
    : mix(vec3(0.48, 0.6, 0.8), vec3(0.76, 0.84, 0.9), u.uDay);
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
  const streakBand = smoothstep(float(0.64), float(0.74), stretchA.r.mul(0.55).add(stretchB.g.mul(0.45))).mul(
    smoothstep(float(-0.15), float(0.35), swellCombined),
  );
  const thinGlint = smoothstep(float(0.74), float(0.85), stretchB.r.mul(0.65).add(stretchA.g.mul(0.35))).mul(
    smoothstep(float(0.05), float(0.48), swellCombined),
  );
  const ridgeCol = mix(vec3(0.05, 0.145, 0.24), vec3(0.075, 0.24, 0.31), u.uDay);
  const glintCol = mix(vec3(0.16, 0.34, 0.48), vec3(0.32, 0.54, 0.58), u.uDay);
  const oceanTextured = mix(
    mix(waterSwell, ridgeCol, streakBand.mul(u.coherentPilot ? 0.1 : mix(float(0.46), float(0.42), u.uDay))),
    glintCol,
    thinGlint.mul(u.coherentPilot ? 0.12 : mix(float(0.2), float(0.28), u.uDay)),
  );
  // Preserve Bell Marsh's signature murky bottle-green/jade water (original-bell-marsh-full.webp).
  const marshDay = mix(vec3(0.025, 0.095, 0.072), vec3(0.085, 0.185, 0.082), weed);
  const marshNight = mix(vec3(0.008, 0.036, 0.03), vec3(0.03, 0.082, 0.042), weed);
  const marshCol = mix(marshNight, marshDay, u.uDay);
  // Fine continuous wind texture sampled in world units. Two broken, unrelated directions
  // retain small brush-like streaks close up instead of faceted macro-normal bands.
  const fineA = texture(
    seaNoise,
    vec2(uAcross.mul(0.64), uAlong.mul(2.9)).add(vec2(nB.x.mul(0.32), u.uTime.mul(-0.12))),
  );
  const fineB = texture(
    seaNoise,
    vec2(uAcross.mul(1.3).add(uAlong.mul(0.44)), uAlong.mul(4.2)).add(vec2(u.uTime.mul(0.04), nA.y.mul(0.2))),
  );
  const fine = smoothstep(0.43, 0.71, fineA.r.mul(0.66).add(fineB.g.mul(0.34)));
  const broken = smoothstep(0.57, 0.84, fineA.g.mul(0.58).add(fineB.r.mul(0.42))).mul(fine);
  const waterGrain = mix(withShallow.mul(0.94), withShallow.mul(1.06), fine);
  const waterInk = mix(waterGrain, glintCol, broken.mul(0.065).mul(fragShelter));
  const waterTextured = mix(u.coherentPilot ? waterInk : oceanTextured, marshCol, marsh.mul(0.82));

  // Subtle sky Fresnel + crisp directional sun/moon glints
  const crispSkyRefl = mix(u.uSkyHor, u.uSkyTop, float(0.32));
  const seaFresnel = pow(float(1).sub(ndotv), float(4.2)).mul(mix(float(0.14), float(0.18), u.uDay));
  const specTick = smoothstep(float(0.26), float(0.32), specCore.add(specSheen.mul(0.55))).mul(
    mix(float(0.3), float(0.72), u.uDay),
  );

  // Ripple-broken warm bow-lantern reflection underneath the boat (horizontal from any angle)
  const boatBar = smoothstep(
    float(-0.22),
    float(0.28),
    sin(uAlong.mul(7.6).sub(u.uTime.mul(2.4)).add(nB.x.mul(3.0))),
  );
  const boatGlow = (u.coherentPilot ? exp(dot(lVec, lVec).mul(-4.8)) : exp(dot(lVec, lVec).mul(-0.92)))
    .mul(u.uLampPower)
    .mul(u.coherentPilot ? rippleNoise.r.mul(0.32).add(0.68) : boatBar.mul(0.72).add(0.28))
    .mul(float(1).sub(u.uDay.mul(0.92)));
  const baseSea = mix(waterTextured, crispSkyRefl, seaFresnel)
    .add(u.uSunColor.mul(specTick.mul(thinGlint).mul(0.3)))
    .add(u.uLampColor.rgb.mul(vec3(1.0, 0.68, 0.26)).mul(boatGlow.mul(u.coherentPilot ? 0.18 : 0.95)))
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
    .mul(u.coherentPilot ? 0.65 : 2.35);

  // Broken stylized shore foam hugging pilings/rocks + crisp boat wake
  // A break mask with no nonzero floor; calm shore water must have gaps.
  const foamBreak = smoothstep(
    float(SHORE_FOAM.breakLow),
    float(SHORE_FOAM.breakHigh),
    nB.x.mul(0.55).add(rippleNoise.g.mul(0.6)),
  );
  const shorePulse = sin(fragShoreSdf.mul(5.2).sub(u.uTime.mul(1.8)))
    .mul(0.5)
    .add(0.5)
    .mul(SHORE_FOAM.pulseRange)
    .add(SHORE_FOAM.minPulse);
  const cleanShore = shoreMask.mul(foamBreak).mul(shorePulse);
  // Foam follows the advected wake field, not a solid thresholded white footprint.
  // World-space noise breaks the two shoulders while preserving a quieter center.
  // Sample a finer scale than the broad sea swells so the small wake has broken crests.
  const wakeGrain = texture(seaNoise, fragXZ.mul(0.46).add(vec2(nA.x.mul(0.17), nB.y.mul(0.19))));
  const wakeBreak = smoothstep(float(0.32), float(0.72), wakeGrain.y);
  const cleanWake = smoothstep(float(0.1), float(0.66), wakeRaw)
    .mul(float(0.25).add(wakeBreak.mul(0.75)))
    .mul(0.62);
  const cleanFoam = clamp(cleanShore.mul(0.76).add(stormCrest.mul(0.72)), float(0), float(0.92));
  const foamCol = mix(vec3(0.34, 0.5, 0.64), vec3(0.88, 0.96, 1.0), u.uDay);
  const wakeCol = mix(vec3(0.27, 0.43, 0.5), vec3(0.63, 0.75, 0.76), u.uDay);
  const seaOpen = mix(mix(baseSea.add(crispLamp), foamCol, cleanFoam), wakeCol, cleanWake);
  const lipCol = mix(vec3(0.48, 0.66, 0.78), vec3(0.9, 0.96, 1.0), u.uDay);
  const hullLip = smoothstep(float(u.coherentPilot ? 0.055 : 0.11), float(0.035), hullDist).mul(
    float(u.coherentPilot ? 0.035 : 0.28),
  );
  material.colorNode = mix(
    seaOpen.mul(float(1).sub(shade.mul(u.coherentPilot ? 0.16 : 0.36))),
    lipCol,
    hullLip,
  );
  // Dense murky shallows darkening smoothly into opaque ink navy abyss
  const depthOpacity = mix(float(0.88), float(0.99), shallowToDeep);
  material.opacityNode = clamp(
    depthOpacity.add(cleanFoam.mul(0.22)).add(sonarWave.mul(0.15)).add(shade.mul(0.1)),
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
