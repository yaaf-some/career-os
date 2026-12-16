/**
 * Living Stylized 3D Bay (`ADR-048`, `ADR-049`, `W3d`), drawn with `three/webgpu` (`WebGPURenderer`
 * with proactive adapter probe + automatic `WebGL 2` fallback), TSL compute wake/sonar & boids,
 * and single-pass MRT half-res selective HDR bloom + `PCFShadowMap`.
 */

import { clamp, float, max, mix, mrt, uniform, vec3 } from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  FogExp2,
  Group,
  HemisphereLight,
  LatheGeometry,
  Line,
  LineBasicNodeMaterial,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  RingGeometry,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three/webgpu';
import {
  type BayBottle,
  type BayBuoy,
  type BayReefStone,
  type BaySeabedItem,
  type BayWeight,
  BELOW_ANCHOR,
  type BoatState,
  boatWaterHeight,
  computeCameraPose,
  DEFAULT_ORBIT,
  DEFAULT_WORLD_TUNING,
  getLookdevPreset,
  HARBOUR,
  HARBOUR_BUILDINGS,
  type HarbourBuildingAnchor,
  type JoystickInput,
  type LookdevConfig,
  type LookdevPresetId,
  leviathanPose,
  SEABED_ANCHOR,
  type WorldTuning,
  waveHeight,
} from './bay';
import { bootRenderer } from './engine/boot';
import { type Backend, createTelemetryBridge, type SceneTelemetry } from './engine/bridge';
import { createSonarState } from './engine/sonar';
import {
  BoatTrait,
  createBayWorld,
  disposeBayWorld,
  EnvironmentTrait,
  InputTrait,
  pulseBaySonar,
  SonarTrait,
  stepBayWorld,
  syncBuoyEntities,
  TelemetryTrait,
  TuningTrait,
} from './engine/world';
import { createArchipelago } from './shaders/archipelago';
import { createBoidsSystem } from './shaders/boidsCompute';
import { buildDryHullMask } from './shaders/dryHullMask';
import { createOceanMesh } from './shaders/oceanMaterial';
import { createBayRenderPipeline } from './shaders/renderPipeline';
import { createSkyAndBeam } from './shaders/skyAndBeams';
import { createUnderwaterRig } from './shaders/underwater';
import { createWakeSonarSystem } from './shaders/wakeSonarCompute';

export type { Backend, SceneTelemetry };

export type HarbourLitState = {
  lighthouse: boolean;
  boathouse: boolean;
  office: boolean;
  urgent?: boolean;
};

export type HudScreenSpots = {
  cabin: { x: number; y: number; visible: boolean };
  harbour: { x: number; y: number; visible: boolean };
  below: { x: number; y: number; visible: boolean };
  seabedAnchor: { x: number; y: number; visible: boolean };
  openWater: { x: number; y: number; visible: boolean };
  buoys: Record<string, { x: number; y: number; visible: boolean }>;
  bottles: Record<string, { x: number; y: number; visible: boolean }>;
  stones: Record<string, { x: number; y: number; visible: boolean }>;
  weights: Record<string, { x: number; y: number; visible: boolean }>;
  seabed: Record<string, { x: number; y: number; visible: boolean }>;
  buildings: Record<HarbourBuildingAnchor['id'], { x: number; y: number; visible: boolean }>;
};

export type SceneOptions = {
  still: boolean;
  forceWebGL: boolean;
  lookdev?: LookdevConfig | null;
  tuning?: WorldTuning;
  lamp?: readonly [number, number, number];
  dayMix?: number;
  swell?: number;
  starry?: boolean;
  sentCount?: number;
  repliedCount?: number;
  holdCount?: number;
  harbourLit?: HarbourLitState;
  buoys?: readonly BayBuoy[];
  bottles?: readonly BayBottle[];
  nearStones?: readonly BayReefStone[];
  weights?: readonly BayWeight[];
  seabedItems?: readonly BaySeabedItem[];
  onShown: () => void;
  onLost: () => void;
  onFps?: (fps: number) => void;
  onTelemetry?: (telemetry: SceneTelemetry) => void;
  onHudUpdate?: (spots: HudScreenSpots) => void;
  onBoatUpdate?: (boat: BoatState) => void;
};

export type BoatScene = {
  backend: Backend;
  resize: (width: number, height: number) => void;
  setLamp: (rgb: readonly [number, number, number]) => void;
  setSolar: (dayMix: number, swell: number, starry?: boolean) => void;
  setSolarOverride: (dayMix: number | null, swell: number | null) => void;
  setTuning: (tuning: WorldTuning) => void;
  applyLookdevPreset: (presetId: LookdevPresetId, timeSec?: number) => void;
  setMilestones: (holdCount: number, sentCount: number, repliedCount?: number) => void;
  setHarbourState: (lit: HarbourLitState) => void;
  setBuoys: (buoys: readonly BayBuoy[]) => void;
  setBottles: (bottles: readonly BayBottle[]) => void;
  setNearStones: (stones: readonly BayReefStone[]) => void;
  setWeights: (weights: readonly BayWeight[]) => void;
  setSeabedItems: (items: readonly BaySeabedItem[]) => void;
  setJoystick: (joy: JoystickInput) => void;
  setAutoTarget: (target: { x: number; z: number } | null) => void;
  setOrbit: (yawDelta: number, pitchDelta: number) => void;
  setBelow: (below: boolean | 'surface' | 'below' | 'seabed') => void;
  setCastLine: (buoyId: string | null) => void;
  triggerPulse: (force?: boolean) => void;
  flare: () => void;
  dispose: () => void;
};

const FIXED_DT = 1 / 60;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Sculpted flared wooden trawler hull mesh (`BufferGeometry` multi-station loft). */
function buildHullGeometry(): BufferGeometry {
  const stations = [
    { x: -0.72, halfW: 0.24, keelY: -0.1, railY: 0.24 },
    { x: -0.35, halfW: 0.36, keelY: -0.14, railY: 0.24 },
    { x: 0.12, halfW: 0.38, keelY: -0.14, railY: 0.26 },
    { x: 0.52, halfW: 0.25, keelY: -0.1, railY: 0.32 },
    { x: 0.86, halfW: 0.02, keelY: 0.04, railY: 0.4 },
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    uvs.push(0, 0, 1, 0, 0.5, 1);
  };
  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    const k0p: [number, number, number] = [s0.x, s0.keelY, -s0.halfW * 0.45];
    const k1p: [number, number, number] = [s1.x, s1.keelY, -s1.halfW * 0.45];
    const r0p: [number, number, number] = [s0.x, s0.railY, -s0.halfW];
    const r1p: [number, number, number] = [s1.x, s1.railY, -s1.halfW];
    pushTri(k0p, k1p, r1p);
    pushTri(k0p, r1p, r0p);

    const k0s: [number, number, number] = [s0.x, s0.keelY, s0.halfW * 0.45];
    const k1s: [number, number, number] = [s1.x, s1.keelY, s1.halfW * 0.45];
    const r0s: [number, number, number] = [s0.x, s0.railY, s0.halfW];
    const r1s: [number, number, number] = [s1.x, s1.railY, s1.halfW];
    pushTri(k0s, r1s, k1s);
    pushTri(k0s, r0s, r1s);

    pushTri(r0p, r1p, r1s);
    pushTri(r0p, r1s, r0s);
    pushTri(k0p, k0s, k1s);
    pushTri(k0p, k1s, k1p);
  }
  const st = stations[0];
  pushTri([st.x, st.keelY, -st.halfW * 0.45], [st.x, st.railY, -st.halfW], [st.x, st.railY, st.halfW]);
  pushTri([st.x, st.keelY, -st.halfW * 0.45], [st.x, st.railY, st.halfW], [st.x, st.keelY, st.halfW * 0.45]);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.computeVertexNormals();
  return geo;
}

/** Smooth buoy bobber profile (`LatheGeometry`). */
function buildBuoyGeometry(): BufferGeometry {
  const pts = [
    new Vector2(0.01, -0.14),
    new Vector2(0.11, -0.09),
    new Vector2(0.14, 0.02),
    new Vector2(0.08, 0.14),
    new Vector2(0.05, 0.24),
    new Vector2(0.01, 0.28),
  ];
  return new LatheGeometry(pts, 12);
}

/** Sculpted glass bottle profile (`LatheGeometry`) for seaward Open water applications. */
function buildBottleGeometry(): BufferGeometry {
  const pts = [
    new Vector2(0.005, -0.17),
    new Vector2(0.088, -0.17),
    new Vector2(0.095, -0.02),
    new Vector2(0.045, 0.08),
    new Vector2(0.036, 0.17),
    new Vector2(0.048, 0.19),
    new Vector2(0.032, 0.2),
  ];
  return new LatheGeometry(pts, 14);
}

/** Starts the living 3D bay in `host`. Throws if neither WebGPU nor WebGL 2 can run cleanly. */
export async function startBoatScene(host: HTMLElement, opts: SceneOptions): Promise<BoatScene> {
  let lost = false;
  const booted = await bootRenderer({
    forceWebGL: opts.forceWebGL,
    onLost: () => {
      lost = true;
      opts.onLost();
    },
  });
  const { renderer, backend, timer, drs } = booted;

  const bayWorld = createBayWorld();
  const telemetryBridge = createTelemetryBridge((snap) => {
    opts.onTelemetry?.(snap);
  });

  const scene = new Scene();
  const fog = new FogExp2(0x1b3644, 0.019);
  scene.fog = fog;

  const camera = new PerspectiveCamera(44, 1, 0.25, 130);

  const geos: BufferGeometry[] = [];
  const mats: { dispose: () => void }[] = [];
  const trackGeo = <T extends BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends { dispose: () => void }>(m: T): T => {
    mats.push(m);
    return m;
  };

  // --- Shared Reactive State & Uniforms ---
  const lookdev = opts.lookdev ?? null;
  const frozen = opts.still || lookdev !== null;
  const frozenTime = lookdev?.timeSec ?? 0;
  let activeTuning: WorldTuning = opts.tuning ?? DEFAULT_WORLD_TUNING;
  bayWorld.boatEntity.set(TuningTrait, activeTuning);

  const initLamp = opts.lamp ?? [0.95, 0.65, 0.24];
  let baseDayMix = clamp01(lookdev ? lookdev.preset.dayMix : (opts.dayMix ?? 0));
  let baseSwell = clamp01(lookdev ? lookdev.preset.swell : (opts.swell ?? 0));
  let baseStarry = lookdev ? lookdev.preset.starry : (opts.starry ?? false);
  let overrideDayMix: number | null = lookdev ? lookdev.preset.dayMix : null;
  let overrideSwell: number | null = lookdev ? lookdev.preset.swell : null;

  let dayMix = baseDayMix;
  let swell = baseSwell;
  let holdCount = opts.holdCount ?? 0;
  let sentCount = opts.sentCount ?? 0;
  let repliedCount = opts.repliedCount ?? 0;
  let harbourLitState: HarbourLitState = opts.harbourLit ?? {
    lighthouse: false,
    boathouse: false,
    office: false,
    urgent: false,
  };
  let belowTarget = lookdev ? lookdev.preset.belowMix : 0;
  let belowMix = belowTarget;

  const uTime = uniform(0);
  const uSwell = uniform(swell);
  const uDay = uniform(dayMix);
  const uBelow = uniform(0);
  const uSeaMix = uniform(0);
  const uLampColor = uniform(new Color(initLamp[0], initLamp[1], initLamp[2]));
  const uLampPower = uniform(1);
  const uBoatPos = uniform(new Vector2(0.3, 1.5));
  const uSkyTop = uniform(new Color(0x15253c));
  const uSkyHor = uniform(new Color(0x28475a));
  const uWaterShallow = uniform(new Color(0x18555c));
  const uWaterDeep = uniform(new Color(0x062028));
  const uStarAlpha = uniform(1 - dayMix);

  // --- 1. Lights + 1024x1024 PCFShadowMap Directional Sun/Moon ---
  const hemi = new HemisphereLight(0x88b8c8, 0x0a1e26, 0.72);
  scene.add(hemi);
  const sunLight = new DirectionalLight(0xdff1ec, 0.88);
  sunLight.position.set(-8, 14, 10);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 42;
  sunLight.shadow.camera.left = -16;
  sunLight.shadow.camera.right = 16;
  sunLight.shadow.camera.top = 16;
  sunLight.shadow.camera.bottom = -16;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  const lanternLight = new PointLight(0xf3a73c, 2.8, 7.5, 1.4);
  scene.add(lanternLight);

  // --- 2. Archipelago, Sky & Selective Bloom ---
  const arch = createArchipelago(scene, uLampColor, uDay, sentCount, repliedCount);
  geos.push(...arch.geos);
  mats.push(...arch.mats);

  const skyRig = createSkyAndBeam(
    scene,
    arch.lighthouseBeamPivot,
    uSkyTop,
    uSkyHor,
    uStarAlpha,
    uLampColor,
    uDay,
    uBelow,
  );
  geos.push(...skyRig.geos);
  mats.push(...skyRig.mats);

  // --- 3. 128x128 Wake & Sonar Compute Field + Boat-Following Ocean ---
  const initBoat = bayWorld.boatEntity.get(BoatTrait)!;
  const wakeSonar = createWakeSonarSystem(backend, initBoat.x, initBoat.z);

  const oceanRig = createOceanMesh({
    uTime,
    uSwell,
    uDay,
    uBelow,
    uBoatPos,
    uLampColor,
    uLampPower,
    uSkyTop,
    uSkyHor,
    uWaterShallow,
    uWaterDeep,
    wakeSonarTex: wakeSonar.texture,
    uWakeOrigin: wakeSonar.uOrigin,
    uWakeSize: wakeSonar.uWorldSize,
  });
  trackGeo(oceanRig.geometry);
  trackMat(oceanRig.material);
  scene.add(oceanRig.mesh);

  const abyssGeo = trackGeo(new PlaneGeometry(92, 92, 1, 1));
  abyssGeo.rotateX(-Math.PI / 2);
  const abyssMat = trackMat(new MeshBasicNodeMaterial({ color: 0x020f15 }));
  const abyssFloor = new Mesh(abyssGeo, abyssMat);
  abyssFloor.position.y = -3.8;
  abyssFloor.renderOrder = 0;
  scene.add(abyssFloor);

  // --- 4. Sculpted Fishing Trawler (`boatGroup`) + Watertight Dry-Hull Mask ---
  const boatGroup = new Group();
  scene.add(boatGroup);

  const dryMask = buildDryHullMask();
  trackGeo(dryMask.geometry);
  trackMat(dryMask.material);
  boatGroup.add(dryMask.mesh);

  const hullMat = trackMat(new MeshStandardNodeMaterial({ color: 0x3b4852, roughness: 0.85 }));
  const cabMat = trackMat(new MeshStandardNodeMaterial({ color: 0x615548, roughness: 0.82 }));
  const darkWoodMat = trackMat(new MeshStandardNodeMaterial({ color: 0x1d282e, roughness: 0.9 }));

  const hullMesh = new Mesh(trackGeo(buildHullGeometry()), hullMat);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  boatGroup.add(hullMesh);

  const cabinMesh = new Mesh(trackGeo(new CylinderGeometry(0.26, 0.29, 0.34, 4)), cabMat);
  cabinMesh.rotation.y = Math.PI / 4;
  cabinMesh.position.set(-0.18, 0.4, 0);
  cabinMesh.castShadow = true;
  cabinMesh.receiveShadow = true;
  boatGroup.add(cabinMesh);

  const dayLampFade = clamp(
    float(1).sub(clamp(uDay.sub(0.38).div(0.42), float(0), float(1))),
    float(0),
    float(1),
  );
  const cabinWindowMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  const cabinWinGlow = uLampColor.mul(uLampPower).mul(dayLampFade);
  cabinWindowMat.colorNode = mix(vec3(0.14, 0.23, 0.27), cabinWinGlow, dayLampFade);
  cabinWindowMat.mrtNode = mrt({ emissive: cabinWinGlow });
  const cabinWin = new Mesh(trackGeo(new PlaneGeometry(0.24, 0.14)), cabinWindowMat);
  cabinWin.position.set(-0.18, 0.44, 0.22);
  boatGroup.add(cabinWin);

  const mast = new Mesh(trackGeo(new CylinderGeometry(0.025, 0.036, 0.95, 6)), darkWoodMat);
  mast.position.set(-0.18, 0.85, 0);
  mast.castShadow = true;
  boatGroup.add(mast);

  const boom = new Mesh(trackGeo(new CylinderGeometry(0.015, 0.015, 0.42, 6)), darkWoodMat);
  boom.rotation.z = Math.PI / 2 - 0.18;
  boom.position.set(-0.34, 1.15, 0);
  boom.castShadow = true;
  boatGroup.add(boom);

  const lanternPivot = new Group();
  lanternPivot.position.set(-0.5, 1.1, 0);
  boatGroup.add(lanternPivot);
  const lanternBulbMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  const bulbGlow = uLampColor.mul(uLampPower).mul(1.35).mul(dayLampFade);
  lanternBulbMat.colorNode = mix(vec3(0.22, 0.28, 0.3), bulbGlow, dayLampFade);
  lanternBulbMat.mrtNode = mrt({ emissive: bulbGlow });
  const lanternBulb = new Mesh(trackGeo(new OctahedronGeometry(0.08, 0)), lanternBulbMat);
  lanternBulb.position.y = -0.14;
  lanternPivot.add(lanternBulb);

  const pennantMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0xd98a3c, roughness: 0.7, side: DoubleSide }),
  );
  const pennant = new Mesh(trackGeo(new ConeGeometry(0.07, 0.28, 3)), pennantMat);
  pennant.rotation.z = Math.PI / 2;
  pennant.position.set(-0.3, 1.28, 0);
  pennant.visible = sentCount >= 1;
  boatGroup.add(pennant);

  const fisherBody = new Mesh(trackGeo(new CylinderGeometry(0.06, 0.09, 0.28, 7)), darkWoodMat);
  fisherBody.position.set(0.32, 0.36, 0.04);
  fisherBody.castShadow = true;
  boatGroup.add(fisherBody);
  const fisherHead = new Mesh(trackGeo(new SphereGeometry(0.07, 8, 8)), darkWoodMat);
  fisherHead.position.set(0.32, 0.54, 0.04);
  fisherHead.castShadow = true;
  boatGroup.add(fisherHead);

  const rodCurve = new CatmullRomCurve3([
    new Vector3(0.35, 0.38, 0.04),
    new Vector3(0.68, 0.62, 0.02),
    new Vector3(1.06, 0.78, 0),
  ]);
  const rodMesh = new Mesh(trackGeo(new TubeGeometry(rodCurve, 8, 0.012, 5, false)), darkWoodMat);
  boatGroup.add(rodMesh);

  // --- 5. Underwater Reef Stones, Skill Weights, Seabed Resting Plaques, Kelp & Articulated Leviathan ---
  const underwaterRig = createUnderwaterRig(scene, uLampColor, uDay, uBelow, uSeaMix);
  geos.push(...underwaterRig.geos);
  mats.push(...underwaterRig.mats);
  underwaterRig.applyStones(opts.nearStones ?? []);
  underwaterRig.applyWeights(opts.weights ?? []);
  underwaterRig.applySeabedItems(opts.seabedItems ?? []);

  // Articulated 10-segment deep abyssal Leviathan (`leviathanPose`) with sonar silhouette shimmer
  const uLeviathanGlow = uniform(new Color(0x000000));
  const leviathanSegCount = 10;
  const leviathanSegs: Mesh[] = [];
  const leviathanMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0x072129, roughness: 0.75, transparent: true }),
  );
  leviathanMat.emissiveNode = uLeviathanGlow;
  leviathanMat.opacityNode = mix(float(0.42), float(0.95), max(uBelow, float(1).sub(uDay)));
  const segGeo = trackGeo(new OctahedronGeometry(1, 1));
  for (let i = 0; i < leviathanSegCount; i++) {
    const m = new Mesh(segGeo, leviathanMat);
    m.renderOrder = 0;
    scene.add(m);
    leviathanSegs.push(m);
  }

  // 320 Bioluminescent Fish / Anomaly Boids (1 draw call, zero CPU readback on WebGPU)
  const boids = createBoidsSystem(backend);
  scene.add(boids.mesh);

  // Reusable Buoy + Orbiting Fish Shoal Pool (max 6)
  const buoyGeo = trackGeo(buildBuoyGeometry());
  const fishGeo = trackGeo(new OctahedronGeometry(0.09, 0));
  fishGeo.scale(1.65, 0.55, 0.45);
  const corkMat = trackMat(new MeshStandardNodeMaterial({ color: 0xd8c8a2, roughness: 0.75 }));
  const fishMat = trackMat(new MeshStandardNodeMaterial({ color: 0x6baeb0, roughness: 0.6 }));
  const buoyHotMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  buoyHotMat.colorNode = uLampColor;
  buoyHotMat.mrtNode = mrt({ emissive: uLampColor.mul(1.1) });

  type BuoyVisual = {
    group: Group;
    beacon: Mesh;
    fish: Mesh[];
    data: BayBuoy | null;
  };
  const buoyPool: BuoyVisual[] = [];
  for (let i = 0; i < 6; i++) {
    const group = new Group();
    const cork = new Mesh(buoyGeo, corkMat);
    cork.castShadow = true;
    const beacon = new Mesh(trackGeo(new SphereGeometry(0.065, 8, 8)), corkMat);
    beacon.position.y = 0.27;
    group.add(cork, beacon);
    const fish: Mesh[] = [];
    for (let f = 0; f < 4; f++) {
      const fm = new Mesh(fishGeo, fishMat);
      group.add(fm);
      fish.push(fm);
    }
    group.visible = false;
    group.renderOrder = 3;
    scene.add(group);
    buoyPool.push({ group, beacon, fish, data: null });
  }

  function applyBuoys(list: readonly BayBuoy[]) {
    syncBuoyEntities(bayWorld, list);
    for (let i = 0; i < buoyPool.length; i++) {
      const slot = buoyPool[i];
      const item = list[i] ?? null;
      slot.data = item;
      slot.group.visible = item !== null;
      if (item) {
        slot.beacon.material = item.highFit ? buoyHotMat : corkMat;
        const fishCount = item.highFit ? 4 : 2;
        for (let f = 0; f < slot.fish.length; f++) slot.fish[f].visible = f < fishCount;
      }
    }
  }
  applyBuoys(opts.buoys ?? []);

  // Reusable Seaward Drifting Glass Bottle Pool (max 5: 4 sea bottles + 1 edge bottle)
  const uUrgentPulse = uniform(0.75);
  const bottleGeo = trackGeo(buildBottleGeometry());
  const noteRollGeo = trackGeo(new CylinderGeometry(0.034, 0.034, 0.14, 8));
  const bottleCorkGeo = trackGeo(new CylinderGeometry(0.032, 0.026, 0.065, 8));
  const bottleRingGeo = trackGeo(new RingGeometry(0.22, 0.34, 18));
  bottleRingGeo.rotateX(-Math.PI / 2);

  const glassCalmMat = trackMat(
    new MeshStandardNodeMaterial({
      color: 0x5ca89a,
      roughness: 0.16,
      metalness: 0.14,
      transparent: true,
      opacity: 0.72,
    }),
  );
  const glassUrgentMat = trackMat(
    new MeshStandardNodeMaterial({
      color: 0x8ad0bc,
      roughness: 0.14,
      metalness: 0.16,
      transparent: true,
      opacity: 0.82,
    }),
  );
  glassUrgentMat.emissiveNode = uLampColor.mul(uUrgentPulse.mul(0.85));

  const paperRollMat = trackMat(new MeshStandardNodeMaterial({ color: 0xead8ae, roughness: 0.85 }));
  const bottleHaloMat = trackMat(
    new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide }),
  );
  bottleHaloMat.colorNode = uLampColor;
  bottleHaloMat.opacityNode = uUrgentPulse.mul(0.55);
  bottleHaloMat.mrtNode = mrt({ emissive: uLampColor.mul(uUrgentPulse.mul(0.9)) });

  type BottleVisual = {
    group: Group;
    tiltGroup: Group;
    glass: Mesh;
    halo: Mesh;
    data: BayBottle | null;
  };
  const bottlePool: BottleVisual[] = [];
  for (let i = 0; i < 5; i++) {
    const group = new Group();
    const tiltGroup = new Group();
    tiltGroup.rotation.z = 0.72;
    const glass = new Mesh(bottleGeo, glassCalmMat);
    glass.castShadow = true;
    const noteRoll = new Mesh(noteRollGeo, paperRollMat);
    noteRoll.position.y = -0.05;
    const cork = new Mesh(bottleCorkGeo, corkMat);
    cork.position.y = 0.21;
    tiltGroup.add(noteRoll, glass, cork);

    const halo = new Mesh(bottleRingGeo, bottleHaloMat);
    halo.position.y = 0.03;
    halo.visible = false;

    group.add(tiltGroup, halo);
    group.visible = false;
    group.renderOrder = 3;
    scene.add(group);
    bottlePool.push({ group, tiltGroup, glass, halo, data: null });
  }

  function applyBottles(list: readonly BayBottle[]) {
    for (let i = 0; i < bottlePool.length; i++) {
      const slot = bottlePool[i];
      const item = list[i] ?? null;
      slot.data = item;
      slot.group.visible = item !== null;
      if (item) {
        const urgent = item.due || item.kind === 'edge';
        slot.glass.material = urgent ? glassUrgentMat : glassCalmMat;
        slot.halo.visible = urgent;
      }
    }
  }
  applyBottles(opts.bottles ?? []);

  // 3D Arcing Cast Line during buoy catch
  const castLineGeo = trackGeo(new BufferGeometry());
  const castPts = new Float32Array(12 * 3);
  castLineGeo.setAttribute('position', new BufferAttribute(castPts, 3));
  const castLineMat = trackMat(
    new LineBasicNodeMaterial({ color: 0xdff1ec, transparent: true, opacity: 0.85 }),
  );
  const castLine = new Line(castLineGeo, castLineMat);
  castLine.visible = false;
  scene.add(castLine);

  renderer.setClearColor(0x040d14, 1);
  host.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-hidden', 'true');

  // --- 6. Single-Pass MRT RenderPipeline + Half-Res Selective Bloom ---
  const renderPipe = createBayRenderPipeline(renderer, scene, camera, backend);

  // Emit subtle arrival pulse if motion is allowed
  if (!frozen) {
    pulseBaySonar(bayWorld, true);
  }

  // --- Dynamic Simulation State ---
  let width = 1;
  let height = 1;
  let orbitYaw: number = lookdev ? lookdev.preset.orbitYaw : DEFAULT_ORBIT.yaw;
  let orbitPitch: number = lookdev ? lookdev.preset.orbitPitch : DEFAULT_ORBIT.pitch;
  if (lookdev) {
    const curBoat = bayWorld.boatEntity.get(BoatTrait);
    if (curBoat) {
      bayWorld.boatEntity.set(BoatTrait, {
        ...curBoat,
        x: lookdev.preset.boatX,
        z: lookdev.preset.boatZ,
        yaw: lookdev.preset.boatYaw,
        vx: 0,
        vz: 0,
        speed: 0,
      });
    }
    const curInput = bayWorld.boatEntity.get(InputTrait);
    if (curInput) {
      bayWorld.boatEntity.set(InputTrait, { ...curInput, camYaw: orbitYaw, autoTarget: null });
    }
  }
  let castBuoyId: string | null = null;
  let flareLeft = 0;
  let shown = false;
  let simTime = 0;
  let accum = 0;
  let currentFps = 0;
  let lastFrameMs = 16.6;
  let hidden = typeof document !== 'undefined' ? document.hidden : false;
  let skipDrsFrames = 2;

  const resize = (w: number, h: number) => {
    if (w <= 0 || h <= 0) return;
    width = w;
    height = h;
    renderer.setSize(w, h, true);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (frozen) draw(frozenTime, 0);
  };

  const applySolarColors = (d: number, sw: number, bMix: number, seaMix: number, st: boolean): number => {
    const nightTop = [0.06, 0.12, 0.22];
    const dayTop = [0.68, 0.81, 0.83];
    const nightHor = [0.12, 0.23, 0.31];
    const dayHor = [0.88, 0.93, 0.91];
    const duskTop = [0.34, 0.36, 0.48];
    const duskHor = [0.81, 0.56, 0.45];
    const abyssHor = [0.02, 0.11, 0.15];
    const seabedHor = [0.015, 0.085, 0.12];

    const twilight = Math.sin(clamp01(d) * Math.PI) ** 1.45;
    const baseTopR = lerp(nightTop[0], dayTop[0], d) * (1 - twilight * 0.52) + duskTop[0] * (twilight * 0.52);
    const baseTopG = lerp(nightTop[1], dayTop[1], d) * (1 - twilight * 0.52) + duskTop[1] * (twilight * 0.52);
    const baseTopB = lerp(nightTop[2], dayTop[2], d) * (1 - twilight * 0.52) + duskTop[2] * (twilight * 0.52);

    const baseHorR = lerp(nightHor[0], dayHor[0], d) * (1 - twilight * 0.58) + duskHor[0] * (twilight * 0.58);
    const baseHorG = lerp(nightHor[1], dayHor[1], d) * (1 - twilight * 0.58) + duskHor[1] * (twilight * 0.58);
    const baseHorB = lerp(nightHor[2], dayHor[2], d) * (1 - twilight * 0.58) + duskHor[2] * (twilight * 0.58);

    const depthHorR = lerp(abyssHor[0], seabedHor[0], seaMix);
    const depthHorG = lerp(abyssHor[1], seabedHor[1], seaMix);
    const depthHorB = lerp(abyssHor[2], seabedHor[2], seaMix);

    const topR = baseTopR * (1 - bMix) + depthHorR * bMix;
    const topG = baseTopG * (1 - bMix) + depthHorG * bMix;
    const topB = baseTopB * (1 - bMix) + depthHorB * bMix;
    uSkyTop.value.setRGB(topR, topG, topB);

    const horR = baseHorR * (1 - bMix) + depthHorR * bMix;
    const horG = baseHorG * (1 - bMix) + depthHorG * bMix;
    const horB = baseHorB * (1 - bMix) + depthHorB * bMix;
    uSkyHor.value.setRGB(horR, horG, horB);
    skyRig.bgColor.setRGB(horR, horG, horB);
    fog.color.setRGB(horR, horG, horB);

    // Clear starry post-send nights thin coastal mist; overdue swell thickens horizon fog
    const clearStarryNight = st && sw < 0.25 && d < 0.55;
    const baseFog =
      (clearStarryNight ? 0.0085 : lerp(0.017, 0.011, d) + sw * 0.022) * activeTuning.ocean.fogScale;
    fog.density = lerp(lerp(baseFog, 0.068, bMix), 0.082, seaMix);

    uWaterShallow.value.setRGB(lerp(0.09, 0.28, d), lerp(0.32, 0.56, d), lerp(0.36, 0.55, d));
    uWaterDeep.value.setRGB(lerp(0.02, 0.08, d), lerp(0.11, 0.26, d), lerp(0.15, 0.3, d));
    const starBoost = clearStarryNight ? 1.0 : 0.78;
    uStarAlpha.value = clamp01((1 - d * 1.35) * (1 - bMix * 1.3) * starBoost);

    sunLight.position.set(-10 + d * 20, 6 + Math.sin(clamp01(d) * Math.PI) * 12, 10 - d * 3);
    sunLight.intensity = lerp(0.68, 1.38, d);
    hemi.intensity = lerp(0.62, 1.15, d);
    return twilight * (1 - bMix);
  };

  const projVec = new Vector3();
  const projectSpot = (wx: number, wy: number, wz: number) => {
    projVec.set(wx, wy, wz).project(camera);
    const x = (projVec.x * 0.5 + 0.5) * width;
    const y = (0.5 - projVec.y * 0.5) * height;
    const visible = projVec.z >= -1 && projVec.z <= 1;
    return { x, y, visible };
  };

  const draw = (s: number, dt: number) => {
    if (lost) return;

    const targetDayMix = overrideDayMix ?? baseDayMix;
    const targetSwell = overrideSwell ?? baseSwell;
    dayMix += (targetDayMix - dayMix) * (dt > 0 ? Math.min(1, dt * 3) : 1);
    swell += (targetSwell - swell) * (dt > 0 ? Math.min(1, dt * 2.5) : 1);
    belowMix += (belowTarget - belowMix) * (dt > 0 ? Math.min(1, dt * 3.2) : 1);

    const opticalBelow = clamp01(belowMix);
    const seaMix = clamp01(belowMix - 1);

    const curEnv = bayWorld.boatEntity.get(EnvironmentTrait);
    if (curEnv) {
      bayWorld.boatEntity.set(EnvironmentTrait, {
        ...curEnv,
        dayMix,
        swell,
        belowMix: opticalBelow,
        holdCount,
        sentCount,
      });
    }

    uTime.value = s;
    uSwell.value = clamp01(swell * activeTuning.ocean.waveScale);
    uDay.value = dayMix;
    uBelow.value = opticalBelow;
    uSeaMix.value = seaMix;
    const twilightMix = applySolarColors(dayMix, swell, opticalBelow, seaMix, baseStarry);
    skyRig.update(s, frozen ? 0 : dt, dayMix, twilightMix, swell, opticalBelow);
    renderPipe.setDread(swell, opticalBelow);

    if (flareLeft > 0) {
      flareLeft = Math.max(0, flareLeft - dt);
      uLampPower.value = 1 + 1.25 * Math.sin((flareLeft / 1.8) * Math.PI);
    } else {
      const flicker = 0.92 + 0.05 * Math.sin(s * 7.1) + 0.03 * Math.sin(s * 17.3);
      uLampPower.value = flicker + Math.min(0.25, holdCount * 0.04);
    }

    let boat = bayWorld.boatEntity.get(BoatTrait)!;
    if (!frozen && dt > 0) {
      accum += dt;
      let steps = 0;
      while (accum >= FIXED_DT && steps < 3) {
        simTime += FIXED_DT;
        boat = stepBayWorld(bayWorld, FIXED_DT, simTime);
        accum -= FIXED_DT;
        steps++;
      }
      if (steps > 0) {
        opts.onBoatUpdate?.(boat);
      }
    }

    const sonar = bayWorld.boatEntity.get(SonarTrait) ?? createSonarState();
    const boatY = boatWaterHeight(boat, s, swell);
    boatGroup.position.set(boat.x, boatY, boat.z);
    boatGroup.rotation.set(boat.roll, boat.yaw, boat.pitch, 'YXZ');
    uBoatPos.value.set(boat.x, boat.z);

    // Quantized boat-following ocean grid snap & compute passes
    oceanRig.snapToBoat(boat.x, boat.z);
    abyssFloor.position.set(boat.x, -3.8, boat.z);

    if (!frozen) {
      wakeSonar.update(renderer, boat, sonar, dt);
      boids.update(renderer, boat.x, boat.z, sonar, s, dt, opticalBelow);
    }

    lanternPivot.rotation.z = Math.sin(s * 2.4) * 0.08 + boat.bank * 0.4;
    lanternLight.position.set(boat.x, boatY + 0.9, boat.z);
    lanternLight.color.copy(uLampColor.value);
    lanternLight.intensity = (2.4 + Math.min(1.2, sentCount * 0.15)) * uLampPower.value * (1 - dayMix * 0.88);

    // Lighthouse sweep rotation & independent Harbour building window glow (#450 W5)
    const lhPulse = harbourLitState.urgent ? 1.5 + 0.45 * Math.sin(s * 3.4) : 1.35;
    arch.lighthouseBeamPivot.rotation.y = s * (harbourLitState.lighthouse ? 0.92 : 0.65);
    arch.setBuildingGlow({
      lighthouse: harbourLitState.lighthouse ? lhPulse : 0.65,
      boathouse: harbourLitState.boathouse ? 1.45 : 0.38,
      office: harbourLitState.office ? 1.48 : 0.36,
      sentCount,
      repliedCount,
    });

    // Underwater kelp, light shafts, reef stones, skill weights & seabed plaques (#451 W6)
    underwaterRig.update(s, opticalBelow, seaMix);

    // Articulated abyssal Leviathan patrol + eerie sonar silhouette response
    const lSegs = leviathanPose(s, swell, leviathanSegCount);
    const lDist = sonar.active ? Math.hypot(lSegs[0].x - sonar.originX, lSegs[0].z - sonar.originZ) : 99;
    const lPulse = sonar.active ? Math.max(0, 1 - Math.abs(lDist - sonar.radius) / 2.2) * sonar.intensity : 0;
    uLeviathanGlow.value.setRGB(lPulse * 0.14, lPulse * 0.56, lPulse * 0.52);

    for (let i = 0; i < lSegs.length; i++) {
      const seg = lSegs[i];
      const mesh = leviathanSegs[i];
      mesh.position.set(seg.x, seg.y, seg.z);
      mesh.rotation.y = seg.yaw;
      mesh.scale.set(seg.radius * 1.55, seg.radius * 0.72, seg.radius);
      mesh.visible = true;
    }

    // Bobbing buoys + circling underwater fish shoals
    let activeCastBuoy: BuoyVisual | null = null;
    for (const slot of buoyPool) {
      if (!slot.data) continue;
      const by = waveHeight(slot.data.x, slot.data.z, s, swell);
      slot.group.position.set(slot.data.x, by, slot.data.z);
      slot.group.rotation.z = Math.sin(s * 1.8 + slot.data.slotIndex) * 0.09;
      for (let f = 0; f < slot.fish.length; f++) {
        const fm = slot.fish[f];
        if (!fm.visible) continue;
        const ang = s * (1.35 + f * 0.22) + f * 1.55 + slot.data.slotIndex;
        const rad = slot.data.highFit ? 0.48 : 0.62;
        fm.position.set(Math.cos(ang) * rad, -0.55 + Math.sin(s * 2 + f) * 0.06, Math.sin(ang) * rad);
        fm.rotation.y = -ang;
      }
      if (slot.data.id === castBuoyId) activeCastBuoy = slot;
    }

    // Drifting seaward Open water glass bottles catching moonlight/bloom
    uUrgentPulse.value = 0.58 + 0.42 * Math.sin(s * 3.1);
    for (const slot of bottlePool) {
      if (!slot.data) continue;
      const b = slot.data;
      const by = waveHeight(b.x, b.z, s, swell);
      slot.group.position.set(b.x, by, b.z);
      slot.group.rotation.y = b.slotIndex * 1.1 + s * 0.14;
      slot.tiltGroup.rotation.z = 0.72 + Math.sin(s * 1.45 + b.slotIndex) * 0.14;
      if (slot.halo.visible) {
        const hs = 1 + 0.16 * Math.sin(s * 2.8 + b.slotIndex);
        slot.halo.scale.set(hs, 1, hs);
      }
    }

    // Arcing 3D fishing line to active catch buoy
    if (activeCastBuoy?.data) {
      castLine.visible = true;
      const tipWorld = new Vector3(1.06, 0.78, 0).applyMatrix4(boatGroup.matrixWorld);
      const endX = activeCastBuoy.data.x;
      const endZ = activeCastBuoy.data.z;
      const endY = waveHeight(endX, endZ, s, swell) + 0.14;
      const arr = (castLineGeo.getAttribute('position') as BufferAttribute).array as Float32Array;
      for (let i = 0; i < 12; i++) {
        const u = i / 11;
        const arc = Math.sin(u * Math.PI) * 0.42;
        arr[i * 3] = lerp(tipWorld.x, endX, u);
        arr[i * 3 + 1] = lerp(tipWorld.y, endY, u) + arc;
        arr[i * 3 + 2] = lerp(tipWorld.z, endZ, u);
      }
      castLineGeo.getAttribute('position').needsUpdate = true;
    } else {
      castLine.visible = false;
    }

    // Camera rig + Sky dome tracking
    const pose = computeCameraPose(
      boat.x,
      boat.z,
      orbitYaw,
      orbitPitch,
      belowMix,
      width / Math.max(1, height),
    );
    camera.fov = pose.fov;
    camera.position.set(pose.eyeX, pose.eyeY, pose.eyeZ);
    camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    skyRig.skyDome.position.set(pose.targetX, 0, pose.targetZ);
    skyRig.stars.position.set(pose.targetX, 0, pose.targetZ);

    renderPipe.render();

    const drawCalls = renderer.info?.render?.drawCalls ?? 0;
    const snap: SceneTelemetry = {
      backend,
      fps: currentFps,
      frameMs: lastFrameMs,
      dpr: drs.currentDpr,
      drawCalls,
      paused: hidden,
    };
    bayWorld.boatEntity.set(TelemetryTrait, {
      fps: currentFps,
      frameMs: lastFrameMs,
      dpr: drs.currentDpr,
      drawCalls,
      paused: hidden,
    });
    telemetryBridge.maybeEmit(performance.now(), snap, !shown);

    if (opts.onHudUpdate) {
      const buoysOut: Record<string, { x: number; y: number; visible: boolean }> = {};
      for (const slot of buoyPool) {
        if (!slot.data) continue;
        const by = waveHeight(slot.data.x, slot.data.z, s, swell);
        buoysOut[slot.data.id] = projectSpot(slot.data.x, by + 0.35, slot.data.z);
      }
      const bottlesOut: Record<string, { x: number; y: number; visible: boolean }> = {};
      for (const slot of bottlePool) {
        if (!slot.data) continue;
        const by = waveHeight(slot.data.x, slot.data.z, s, swell);
        projVec.set(slot.data.x, by + 0.28, slot.data.z).project(camera);
        const bx = (projVec.x * 0.5 + 0.5) * width;
        const byPx = (0.5 - projVec.y * 0.5) * height;
        const onScreen =
          projVec.z >= -1 && projVec.z <= 1 && Math.abs(projVec.x) <= 1.05 && Math.abs(projVec.y) <= 1.05;
        bottlesOut[slot.data.id] = { x: bx, y: byPx, visible: onScreen };
      }
      const buildingsOut = {} as Record<
        HarbourBuildingAnchor['id'],
        { x: number; y: number; visible: boolean }
      >;
      for (const bld of HARBOUR_BUILDINGS) {
        projVec.set(bld.x, bld.y, bld.z).project(camera);
        const bx = (projVec.x * 0.5 + 0.5) * width;
        const byPx = (0.5 - projVec.y * 0.5) * height;
        const onScreen =
          projVec.z >= -1 && projVec.z <= 1 && Math.abs(projVec.x) <= 1.08 && Math.abs(projVec.y) <= 1.08;
        buildingsOut[bld.id] = { x: bx, y: byPx, visible: onScreen };
      }
      const stonesOut: Record<string, { x: number; y: number; visible: boolean }> = {};
      for (const slot of underwaterRig.stonePool) {
        if (!slot.data) continue;
        stonesOut[slot.data.id] = projectSpot(slot.data.x, slot.data.y + 0.2, slot.data.z);
      }
      const weightsOut: Record<string, { x: number; y: number; visible: boolean }> = {};
      for (const slot of underwaterRig.weightPool) {
        if (!slot.data) continue;
        weightsOut[slot.data.id] = projectSpot(slot.data.x, slot.data.y + 0.25, slot.data.z);
      }
      const seabedOut: Record<string, { x: number; y: number; visible: boolean }> = {};
      for (const slot of underwaterRig.seabedPool) {
        if (!slot.data) continue;
        seabedOut[slot.data.id] = projectSpot(slot.data.x, slot.data.y + 0.14, slot.data.z);
      }
      opts.onHudUpdate({
        cabin: projectSpot(boat.x, boatY + 0.5, boat.z),
        harbour: projectSpot(HARBOUR.x + 1.4, 1.35, HARBOUR.z + 1.2),
        below: projectSpot(BELOW_ANCHOR.x, BELOW_ANCHOR.y, BELOW_ANCHOR.z),
        seabedAnchor: projectSpot(SEABED_ANCHOR.x, SEABED_ANCHOR.y, SEABED_ANCHOR.z),
        openWater: projectSpot(6.8, 0.25, -2.2),
        buoys: buoysOut,
        bottles: bottlesOut,
        stones: stonesOut,
        weights: weightsOut,
        seabed: seabedOut,
        buildings: buildingsOut,
      });
    }

    if (!shown) {
      shown = true;
      opts.onShown();
    }
  };

  resize(host.clientWidth, host.clientHeight);

  let frames = 0;
  let since = performance.now();

  const unsubVis = booted.onVisibility((isHidden) => {
    hidden = isHidden;
    if (!isHidden) skipDrsFrames = 3;
    telemetryBridge.maybeEmit(
      performance.now(),
      {
        backend,
        fps: currentFps,
        frameMs: lastFrameMs,
        dpr: drs.currentDpr,
        drawCalls: renderer.info?.render?.drawCalls ?? 0,
        paused: isHidden,
      },
      true,
    );
  });

  if (frozen) {
    draw(frozenTime, 0);
  } else {
    booted.startLoop((nowMs: number) => {
      timer.update(nowMs);
      const rawDt = timer.getDelta();
      const rawMs = rawDt * 1000;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      if (skipDrsFrames > 0) {
        skipDrsFrames--;
      } else if (rawMs > 0) {
        lastFrameMs = lastFrameMs * 0.85 + Math.min(100, rawMs) * 0.15;
        const nextDpr = drs.recordFrame(rawMs);
        if (nextDpr !== null) {
          renderer.setPixelRatio(nextDpr);
          renderer.setSize(width, height, true);
        }
      }

      draw(timer.getElapsed(), dt);

      frames++;
      const perfNow = performance.now();
      if (perfNow - since >= 1000) {
        currentFps = Math.round((frames * 1000) / (perfNow - since));
        opts.onFps?.(currentFps);
        frames = 0;
        since = perfNow;
      }
    });
  }

  return {
    backend,
    resize,
    setLamp: (rgb) => {
      uLampColor.value.setRGB(rgb[0], rgb[1], rgb[2]);
      if (frozen) draw(frozenTime, 0);
    },
    setSolar: (d, sw, st = false) => {
      baseDayMix = clamp01(d);
      baseSwell = clamp01(sw);
      baseStarry = st;
      if (frozen) {
        dayMix = overrideDayMix ?? baseDayMix;
        swell = overrideSwell ?? baseSwell;
        draw(frozenTime, 0);
      }
    },
    setSolarOverride: (d, sw) => {
      overrideDayMix = d === null ? null : clamp01(d);
      overrideSwell = sw === null ? null : clamp01(sw);
      if (frozen) {
        dayMix = overrideDayMix ?? baseDayMix;
        swell = overrideSwell ?? baseSwell;
        draw(frozenTime, 0);
      }
    },
    setTuning: (nextTuning) => {
      activeTuning = nextTuning;
      bayWorld.boatEntity.set(TuningTrait, nextTuning);
      if (frozen) draw(frozenTime, 0);
    },
    applyLookdevPreset: (presetId, timeSec) => {
      const preset = getLookdevPreset(presetId);
      if (!preset) return;
      overrideDayMix = preset.dayMix;
      overrideSwell = preset.swell;
      dayMix = preset.dayMix;
      swell = preset.swell;
      baseStarry = preset.starry;
      belowTarget = preset.belowMix;
      belowMix = preset.belowMix;
      orbitYaw = preset.orbitYaw;
      orbitPitch = preset.orbitPitch;
      const curBoat = bayWorld.boatEntity.get(BoatTrait);
      if (curBoat) {
        const snapped = {
          ...curBoat,
          x: preset.boatX,
          z: preset.boatZ,
          yaw: preset.boatYaw,
          vx: 0,
          vz: 0,
          speed: 0,
        };
        bayWorld.boatEntity.set(BoatTrait, snapped);
        opts.onBoatUpdate?.(snapped);
      }
      const curInput = bayWorld.boatEntity.get(InputTrait);
      if (curInput) {
        bayWorld.boatEntity.set(InputTrait, { ...curInput, camYaw: orbitYaw, autoTarget: null });
      }
      draw(timeSec ?? preset.defaultTimeSec, 0);
    },
    setMilestones: (hold, sent, replied = repliedCount) => {
      holdCount = hold;
      sentCount = sent;
      repliedCount = replied;
      arch.dockMilestone.visible = sent >= 1;
      arch.dockPennant.visible = sent >= 3 || replied >= 1;
      pennant.visible = sent >= 1;
      if (opts.still) draw(0, 0);
    },
    setHarbourState: (lit) => {
      harbourLitState = lit;
      if (opts.still) draw(0, 0);
    },
    setBuoys: (buoys) => {
      applyBuoys(buoys);
      if (opts.still) draw(0, 0);
    },
    setBottles: (bottles) => {
      applyBottles(bottles);
      if (opts.still) draw(0, 0);
    },
    setNearStones: (stones) => {
      underwaterRig.applyStones(stones);
      if (opts.still) draw(0, 0);
    },
    setWeights: (weights) => {
      underwaterRig.applyWeights(weights);
      if (opts.still) draw(0, 0);
    },
    setSeabedItems: (items) => {
      underwaterRig.applySeabedItems(items);
      if (opts.still) draw(0, 0);
    },
    setJoystick: (next) => {
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (!cur) return;
      bayWorld.boatEntity.set(InputTrait, {
        ...cur,
        joy: next,
        autoTarget: next.active ? null : cur.autoTarget,
      });
    },
    setAutoTarget: (t) => {
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (!cur) return;
      bayWorld.boatEntity.set(InputTrait, { ...cur, autoTarget: t });
      if (opts.still && t) {
        const boatCur = bayWorld.boatEntity.get(BoatTrait);
        if (boatCur) {
          const snapped = { ...boatCur, x: t.x, z: t.z, vx: 0, vz: 0, speed: 0 };
          bayWorld.boatEntity.set(BoatTrait, snapped);
          opts.onBoatUpdate?.(snapped);
        }
        draw(0, 0);
      }
    },
    setOrbit: (yd, pd) => {
      orbitYaw = Math.max(-0.85, Math.min(0.65, orbitYaw + yd));
      orbitPitch = Math.max(0.28, Math.min(0.75, orbitPitch + pd));
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (cur) bayWorld.boatEntity.set(InputTrait, { ...cur, camYaw: orbitYaw });
      if (opts.still) draw(0, 0);
    },
    setBelow: (b) => {
      belowTarget = b === 'seabed' ? 2 : b === true || b === 'below' ? 1 : 0;
      if (opts.still) {
        belowMix = belowTarget;
        draw(0, 0);
      }
    },
    setCastLine: (id) => {
      castBuoyId = id;
      if (opts.still) draw(0, 0);
    },
    triggerPulse: (force = false) => {
      if (opts.still) return;
      pulseBaySonar(bayWorld, force);
    },
    flare: () => {
      if (opts.still) return;
      flareLeft = 1.8;
      pulseBaySonar(bayWorld, true);
    },
    dispose: () => {
      unsubVis();
      telemetryBridge.reset();
      renderPipe.dispose();
      wakeSonar.dispose();
      boids.dispose();
      disposeBayWorld(bayWorld);
      booted.dispose();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
