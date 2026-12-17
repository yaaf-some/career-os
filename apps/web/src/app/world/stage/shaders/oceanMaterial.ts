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
import {
  BATHY_RANGE_MAX,
  createCoveSdfLut,
  createVoronoiLut,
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
  const channel = smoothstep(MOUTH_WIDTH + 3, MOUTH_WIDTH - 2, abs(worldXZ.x));
  const lip = smoothstep(-4, 0, front)
    .mul(smoothstep(5, 0, front))
    .mul(channel);
  const chop = sin(worldXZ.x.mul(1.34).sub(u.uTime.mul(1.72)))
    .mul(0.38)
    .add(sin(worldXZ.x.mul(0.18).add(u.uTime.mul(0.5))).mul(0.85));
  const swell = lip.mul(crossSea.mul(0.54).add(chop).add(2.65).add(u.uSwell.mul(0.72)));
  nzSum = nzSum.sub(front.mul(swell).mul(0.32));
  const horizon = max(positionLocal.z.sub(57), float(0)).mul(22);
  material.positionNode = vec3(
    positionLocal.x.add(dispX),
    wySum.add(swell),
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

  const vorA = texture(voronoiLut, vorUvA);
  const vorB = texture(voronoiLut, vorUvB);
  // Wind stretches the second layer across the sun path. Reuse it for broken
  // whitecaps instead of outlining every cell in the foam.
  const wind = smoothstep(float(0.24), float(0.62), vorB.x);
  const vorEdge = vorA.y.add(smoothstep(float(0.25), float(0.85), vorB.x).mul(0.16));
  const cellVecA = vorA.zw.sub(0.5).mul(2);
  const cellVecB = vorB.zw.sub(0.5).mul(2);
  const vorCellVec = mix(cellVecA, cellVecB, float(0.5)).mul(0.55);

  // Subtle fine-scale facet normal perturbation for live sun/moon glints (no sharp shard mosaic)
  const facetStrength = float(0.014).mul(fragShelter);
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
  const shallowCaustic = smoothstep(0.075, 0.008, vorEdge).mul(shelf).mul(u.uDay.mul(0.24).add(0.04));
  const deepMix = mix(u.uWaterShallow, u.uWaterDeep, shallowToDeep);
  const rockTint = mix(deepMix, vec3(0.009, 0.078, 0.084), stones.mul(0.76));
  const baseWater = mix(rockTint, u.uWaterAbyss, deepToAbyss).add(
    u.uWaterShallow.mul(crestSubsurface.add(shallowCaustic)),
  );

  // Crisp stepped lacy cellular Voronoi foam bands along cliff SDF, hull & wake
  const foamLace = smoothstep(float(0.22), float(0.04), vorEdge).mul(1.05);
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
  const wakeStepped = smoothstep(float(0.1), float(0.52), wakeRaw).mul(
    float(0.32).add(wind.mul(0.34)).add(foamLace.mul(0.28)),
  );

  // Delicate lacy storm whitecaps strictly on highest outer Gerstner crests
  const stormCrest = smoothstep(float(0.42), float(0.95), u.uSwell)
    .mul(smoothstep(float(0.18), float(0.28), positionWorld.y))
    .mul(smoothstep(float(0.26), float(0.72), wind.mul(vorA.x.add(0.24))))
    .mul(float(0.48).add(foamLace.mul(0.52)));

  const breaking = smoothstep(1.75, 3.25, positionWorld.y.add(vorCellVec.y.mul(1.7))).mul(
    foamLace.mul(0.5).add(0.64),
  );
  const wash = smoothstep(44, 52, fragXZ.y)
    .mul(smoothstep(58, 54, fragXZ.y))
    .mul(smoothstep(MOUTH_WIDTH + 2, MOUTH_WIDTH, abs(fragXZ.x)))
    .mul(smoothstep(0.13, 0.02, vorEdge))
    .mul(
      sin(fragXZ.y.mul(3).add(u.uTime.mul(3)))
        .mul(0.14)
        .add(0.21),
    );
  const foamAmt = clamp(
    breaking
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
  const streak = smoothstep(float(0.1), float(0.0), alignment.add(vorA.x.sub(0.42).mul(0.05)))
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
  const lampPath = smoothstep(0.53, 0.03, abs(offset))
    .mul(smoothstep(-0.1, 0.65, toDock))
    .mul(smoothstep(8, 0, range))
    .mul(smoothstep(0, 0.55, viewDir.z))
    .mul(float(1).sub(u.uDay))
    .mul(wind);
  const waterLit = mix(baseWater, skyRefl, fresnel)
    .add(u.uLampColor.mul(lampPath.mul(0.72)))
    .add(specLight)
    .add(u.uLampColor.mul(lAtten.mul(lWrap).mul(0.36)))
    .add(sonarColor);

  const wallLight = smoothstep(0.45, 2.6, positionWorld.y);
  material.colorNode = mix(waterLit.add(vec3(0.018, 0.18, 0.19).mul(wallLight)), foamColor, foamAmt);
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
    const sz = Math.max(-1, snap(boatZ));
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
    },
  };
}
