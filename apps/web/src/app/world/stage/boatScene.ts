/**
 * Living Stylized 3D Bay (`ADR-048`, `ADR-049`, `W3d`), drawn with `three/webgpu` (`WebGPURenderer`
 * with proactive adapter probe + automatic `WebGL 2` fallback), TSL compute wake/sonar & boids,
 * and single-pass MRT half-res selective HDR bloom + `PCFShadowMap`.
 */

import {
  clamp,
  densityFogFactor,
  exponentialHeightFogFactor,
  float,
  fog,
  max,
  mix,
  mrt,
  normalize,
  positionLocal,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  InstancedMesh,
  LatheGeometry,
  Line,
  LineBasicNodeMaterial,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
  OctahedronGeometry,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three/webgpu';
import {
  type BayBottle,
  type BayBuoy,
  type BoatState,
  boatWaterHeight,
  CONTENT_TOWN,
  computeCameraPose,
  DEFAULT_ORBIT,
  DEFAULT_WORLD_TUNING,
  getLookdevPreset,
  type JoystickInput,
  type LookdevConfig,
  type LookdevPresetId,
  leviathanPose,
  OPEN_WATER_ANCHOR,
  SETTINGS_TOWN,
  SHOAL,
  type Sighting,
  type WorldTuning,
  waveHeight,
} from './bay';
import { bootRenderer } from './engine/boot';
import { type Backend, createTelemetryBridge, type SceneTelemetry } from './engine/bridge';
import { createSonarState } from './engine/sonar';
import { LANTERN_POOL, surfacing, workCycle } from './engine/voyageLife';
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
import { gildedFish, swimPath } from './shaders/gildedFish';
import { worker } from './shaders/harbourLife';
import { createOceanMesh } from './shaders/oceanMaterial';
import { createBayRenderPipeline } from './shaders/renderPipeline';
import { createSkyAndBeam } from './shaders/skyAndBeams';
import { createBrushstrokeTexture } from './shaders/stylizedMaterial';
import { createTrawlerRig } from './shaders/trawlerMesh';
import { createWakeSonarSystem } from './shaders/wakeSonarCompute';
import { bellwatchHeights, deckGear, millhavenSlip } from './shaders/workingHarbour';

export type { Backend, SceneTelemetry };

export type HarbourLitState = {
  lighthouse: boolean;
  signal?: boolean;
  boathouse: boolean;
  office: boolean;
  urgent?: boolean;
};

export type HudScreenSpots = {
  cabin: { x: number; y: number; visible: boolean };
  settingsTown: { x: number; y: number; visible: boolean };
  contentTown: { x: number; y: number; visible: boolean };
  openWater: { x: number; y: number; visible: boolean };
  buoys: Record<string, { x: number; y: number; visible: boolean }>;
  bottles: Record<string, { x: number; y: number; visible: boolean }>;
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
  showcase?: boolean;
  dawn?: boolean;
  onShown: () => void;
  onLost: () => void;
  onFps?: (fps: number) => void;
  onTelemetry?: (telemetry: SceneTelemetry) => void;
  onHudUpdate?: (spots: HudScreenSpots) => void;
  onSighting?: (kind: Sighting) => void;
  onAmbience?: (seconds: number, x: number, z: number, speed: number, rain: number) => void;
  onBoatUpdate?: (boat: BoatState) => void;
};

export type BoatScene = {
  backend: Backend;
  resize: (width: number, height: number) => void;
  setLamp: (rgb: readonly [number, number, number]) => void;
  setSolar: (dayMix: number, swell: number, starry?: boolean, dawn?: boolean) => void;
  setShowcase: (enabled: boolean) => void;
  zoomBy: (ratio: number) => void;
  setSolarOverride: (dayMix: number | null, swell: number | null) => void;
  setTuning: (tuning: WorldTuning) => void;
  applyLookdevPreset: (presetId: LookdevPresetId, timeSec?: number) => void;
  setMilestones: (holdCount: number, sentCount: number, repliedCount?: number) => void;
  setHarbourState: (lit: HarbourLitState) => void;
  setBuoys: (buoys: readonly BayBuoy[]) => void;
  setBottles: (bottles: readonly BayBottle[]) => void;
  setJoystick: (joy: JoystickInput) => void;
  setAutoTarget: (target: { x: number; z: number } | null) => void;
  faceDirection: (south: boolean) => void;
  setOrbit: (yawDelta: number, pitchDelta: number) => void;
  setCastLine: (buoyId: string | null) => void;
  triggerPulse: (force?: boolean) => void;
  flare: () => void;
  dispose: () => void;
};

const FIXED_DT = 1 / 60;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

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
  const uFogColor = uniform(new Color(0x1b3644));
  const uFogDensity = uniform(0.019);
  const uHeightFogDensity = uniform(0.019 / 4.8);
  const mistFactor = max(
    exponentialHeightFogFactor(uHeightFogDensity, float(4.8)) as unknown as Node<'float'>,
    densityFogFactor(uFogDensity.mul(0.45)),
  );
  (scene as Scene & { fogNode?: ReturnType<typeof fog> | null }).fogNode = fog(uFogColor, mistFactor);

  // One-time procedural sky PMREM IBL (`ADR-050`, zero external HDRI)
  const iblScene = new Scene();
  const iblGeo = new SphereGeometry(12, 16, 12);
  const iblMat = new MeshBasicNodeMaterial({ side: BackSide, fog: false });
  const iblUp = clamp(normalize(positionLocal).y, float(-1), float(1));
  const iblUpper = smoothstep(float(0), float(0.75), iblUp);
  const iblLower = smoothstep(float(-0.4), float(0.05), iblUp);
  iblMat.colorNode = mix(
    vec3(0.08, 0.16, 0.22),
    mix(vec3(0.56, 0.68, 0.72), vec3(0.32, 0.48, 0.64), iblUpper),
    iblLower,
  );
  iblScene.add(new Mesh(iblGeo, iblMat));
  const pmrem = new PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(iblScene, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  iblGeo.dispose();
  iblMat.dispose();

  const camera = new PerspectiveCamera(44, 1, 0.25, 175);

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
    signal: false,
    boathouse: false,
    office: false,
    urgent: false,
  };

  const uTime = uniform(0);
  const uShowcase = uniform(opts.showcase ? 1 : 0);
  const uRain = uniform(new Vector2());
  const uPassing = uniform(new Vector2());
  const uHeading = uniform(new Vector2(1, 0));
  const uDisturbance = uniform(new Vector2());
  let surfacedAt = -Infinity;
  let dawn = opts.dawn ?? false;
  const uSwell = uniform(swell);
  const uDay = uniform(dayMix);
  const uLampColor = uniform(new Color(initLamp[0], initLamp[1], initLamp[2]));
  const uLampPower = uniform(1);
  const uBoatPos = uniform(new Vector2(0.3, 1.5));
  const uSkyTop = uniform(new Color(0x15253c));
  const uSkyHor = uniform(new Color(0x28475a));
  const uWaterShallow = uniform(new Color(0x18555c));
  const uWaterDeep = uniform(new Color(0x062028));
  const uWaterAbyss = uniform(new Color(0x020c12));
  const uSunDir = uniform(new Vector3(-14, 14, -36).normalize());
  const uSunColor = uniform(new Color(0xcbdcd8));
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
  scene.add(sunLight.target);

  const lanternLight = new PointLight(0xf3a73c, 2.8, 7.5, 1.4);
  scene.add(lanternLight);

  // --- 2. Painterly Brushstroke Texture, Archipelago, Sky & Selective Bloom ---
  const brushTex = createBrushstrokeTexture();
  const arch = createArchipelago(
    scene,
    uBoatPos,
    uLampColor,
    uDay,
    uSunDir,
    uSkyHor,
    uTime,
    uSwell,
    brushTex,
    sentCount,
    repliedCount,
  );
  geos.push(...arch.geos);
  mats.push(...arch.mats);

  const skyRig = createSkyAndBeam(
    scene,
    arch.lighthouseBeamPivot,
    uShowcase,
    uTime,
    uRain,
    uSkyTop,
    uSkyHor,
    uStarAlpha,
    uLampColor,
    uDay,
  );
  geos.push(...skyRig.geos);
  mats.push(...skyRig.mats);

  // --- 3. 128x128 Wake & Sonar Compute Field + Boat-Following Ocean ---
  const initBoat = bayWorld.boatEntity.get(BoatTrait)!;
  const wakeSonar = createWakeSonarSystem(backend, initBoat.x, initBoat.z);

  const uFish = uniform(new Vector3());
  const uFishDir = uniform(new Vector2());
  const oceanRig = createOceanMesh({
    uFish,
    uFishDir,
    uPassing,
    uHeading,
    uDisturbance,
    uTime,
    uShowcase,
    uRain,
    uSwell,
    uDay,
    uBoatPos,
    uLampColor,
    uLampPower,
    uSkyTop,
    uSkyHor,
    uWaterShallow,
    uWaterDeep,
    uWaterAbyss,
    uSunDir,
    uSunColor,
    wakeSonarTex: wakeSonar.texture,
    uWakeOrigin: wakeSonar.uOrigin,
    uWakeSize: wakeSonar.uWorldSize,
    onBindWakeNode: wakeSonar.bindTextureNode,
  });
  trackGeo(oceanRig.geometry);
  trackMat(oceanRig.material);
  scene.add(oceanRig.mesh);

  const abyssGeo = trackGeo(new PlaneGeometry(140, 140, 1, 1));
  abyssGeo.rotateX(-Math.PI / 2);
  const abyssMat = trackMat(new MeshBasicNodeMaterial({ color: 0x020f15 }));
  const abyssFloor = new Mesh(abyssGeo, abyssMat);
  abyssFloor.position.y = -3.8;
  abyssFloor.renderOrder = 0;
  scene.add(abyssFloor);

  // --- 4. Multi-part Dredge-style Fishing Trawler (`trawlerMesh.ts`) + Watertight Dry-Hull Mask ---
  const trawler = createTrawlerRig(uLampColor, uLampPower, uDay, uSunDir, uSkyHor, brushTex, sentCount);
  const { boatGroup, lanternPivot, pennant, rodTipLocal } = trawler;
  geos.push(...trawler.geos);
  mats.push(...trawler.mats);
  const craft: Mesh[] = [];
  const workers: { body: Mesh; arm: Mesh; keeper: boolean }[] = [];
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    const heights = bellwatchHeights();
    for (const keeper of [true, false]) {
      const parts = worker(keeper);
      const body = new Mesh(trackGeo(parts.body), arch.waterfrontMat);
      const arm = new Mesh(trackGeo(parts.arm), arch.waterfrontMat);
      arm.position.set(0.108, 0.358, 0);
      body.add(arm);
      body.scale.setScalar(keeper ? 0.86 : 0.89);
      if (keeper) {
        body.position.set(0.09, 3.44, 0.107);
        body.rotation.y = Math.PI;
        arch.settingsGroup.add(body);
      } else {
        body.position.set(2.36, 1.13, 4.03);
        body.rotation.y = Math.PI - 0.55;
        arch.contentGroup.add(body);
      }
      workers.push({ body, arm, keeper });
    }
    for (const [parent, geometry, material] of [
      [boatGroup, deckGear(), arch.waterfrontMat],
      [arch.settingsGroup, heights.wood, arch.waterfrontMat],
      [arch.settingsGroup, heights.lights, arch.winMat],
      [arch.contentGroup, millhavenSlip(), arch.waterfrontMat],
    ] as const) {
      const part = new Mesh(trackGeo(geometry), material);
      part.visible = !!opts.showcase;
      part.castShadow = part.receiveShadow = material !== arch.winMat;
      parent.add(part);
      craft.push(part);
    }
  }
  scene.add(boatGroup);

  const dryMask = buildDryHullMask();
  trackGeo(dryMask.geometry);
  trackMat(dryMask.material);
  boatGroup.add(dryMask.mesh);

  // --- 5. Articulated Deep Abyssal Leviathan Patrol ---
  // Articulated 10-segment deep abyssal Leviathan (`leviathanPose`) with sonar silhouette shimmer
  const uLeviathanGlow = uniform(new Color(0x000000));
  const leviathanSegCount = 10;
  const leviathanSegs: Mesh[] = [];
  const spineGeo = trackGeo(new CylinderGeometry(0.025, 0.32, 0.84, 5));
  const leviathanMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0x072129, roughness: 0.75, transparent: true }),
  );
  leviathanMat.emissiveNode = uLeviathanGlow;
  leviathanMat.opacityNode = mix(float(0.42), float(0.95), float(1).sub(uDay));
  const segGeo = trackGeo(new OctahedronGeometry(1, 1));
  for (let i = 0; i < leviathanSegCount; i++) {
    const m = new Mesh(segGeo, leviathanMat);
    m.renderOrder = 0;
    scene.add(m);
    if (i > 0 && i < 8 && import.meta.env.VITE_DEMO_MODE === 'true') {
      const fin = new Mesh(spineGeo, leviathanMat);
      fin.position.set(-0.06, 1.2, 0);
      fin.rotation.z = 0.43;
      fin.scale.set(0.62, 1.6, 0.43);
      m.add(fin);
    }
    leviathanSegs.push(m);
  }

  // 320 Bioluminescent Fish / Anomaly Boids (1 draw call, zero CPU readback on WebGPU)
  const boids = createBoidsSystem(backend);
  scene.add(boids.mesh);

  // Reusable Buoy + Orbiting Fish Shoal Pool (max 6)
  const buoyGeo = trackGeo(buildBuoyGeometry());
  const fishGeo = trackGeo(new OctahedronGeometry(0.09, 0));
  fishGeo.scale(1.65, 0.55, 0.45);
  // A free-swimming school is independent of the job-backed buoy pool.
  const silver = trackMat(new MeshBasicNodeMaterial({ color: 0xa0f6e2 }));
  const school = new InstancedMesh(fishGeo, silver, 16);
  school.position.set(SHOAL.x, 0, SHOAL.z);
  school.frustumCulled = false;
  scene.add(school);
  const gold = gildedFish();
  const gilded = new Mesh(
    trackGeo(gold.geometry),
    trackMat(new MeshBasicNodeMaterial({ vertexColors: true, side: DoubleSide })),
  );
  scene.add(gilded);
  const fishMatrix = new Matrix4();
  const seen = new Set<Sighting>();
  function sight(kind: Sighting) {
    if (seen.has(kind) || lookdev) return;
    seen.add(kind);
    opts.onSighting?.(kind);
  }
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
  const glintGeo = trackGeo(new OctahedronGeometry(0.042, 0));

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
  const glintMat = trackMat(new MeshBasicNodeMaterial({ color: 0xe2fffa }));
  glintMat.mrtNode = mrt({ emissive: vec3(0.58, 0.85, 0.8).mul(uUrgentPulse) });
  const edgeGlass = trackMat(new MeshStandardNodeMaterial({ color: 0xbb6254, roughness: 0.2 }));
  edgeGlass.emissiveNode = vec3(0.8, 0.12, 0.04).mul(uUrgentPulse);

  type BottleVisual = {
    group: Group;
    tiltGroup: Group;
    glass: Mesh;
    glint: Mesh;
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

    const glint = new Mesh(glintGeo, glintMat);
    glint.position.set(-0.05, 0.14, 0.05);
    tiltGroup.add(glint);
    tiltGroup.scale.setScalar(1.45);
    group.add(tiltGroup);
    group.visible = false;
    group.renderOrder = 3;
    scene.add(group);
    bottlePool.push({ group, tiltGroup, glass, glint, data: null });
  }

  function applyBottles(list: readonly BayBottle[]) {
    for (let i = 0; i < bottlePool.length; i++) {
      const slot = bottlePool[i];
      const item = list[i] ?? null;
      slot.data = item;
      slot.group.visible = item !== null;
      if (item) {
        slot.glass.material = item.kind === 'edge' ? edgeGlass : item.due ? glassUrgentMat : glassCalmMat;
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

  // --- Dynamic Simulation State ---
  let width = 1;
  let height = 1;
  let orbitYaw: number = lookdev ? lookdev.preset.orbitYaw : DEFAULT_ORBIT.yaw;
  let orbitPitch: number = lookdev ? lookdev.preset.orbitPitch : DEFAULT_ORBIT.pitch;
  let activeCamDistScale: number = lookdev?.preset.camDistScale ?? 1;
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

  const applySolarColors = (d: number, sw: number, st: boolean): number => {
    const nightTop = [0.04, 0.09, 0.18];
    const dayTop = [0.18, 0.42, 0.62];
    const nightHor = [0.09, 0.19, 0.27];
    const dayHor = [0.46, 0.66, 0.72];
    const duskTop = [0.55, 0.085, 0.23];
    const duskHor = [1.65, 0.32, 0.105];

    const twilight = Math.sin(clamp01(d) * Math.PI) ** 1.45;
    const topR = lerp(nightTop[0], dayTop[0], d) * (1 - twilight * 0.56) + duskTop[0] * (twilight * 0.56);
    const topG = lerp(nightTop[1], dayTop[1], d) * (1 - twilight * 0.56) + duskTop[1] * (twilight * 0.56);
    const topB = lerp(nightTop[2], dayTop[2], d) * (1 - twilight * 0.56) + duskTop[2] * (twilight * 0.56);

    const horR = lerp(nightHor[0], dayHor[0], d) * (1 - twilight * 0.62) + duskHor[0] * (twilight * 0.62);
    const horG = lerp(nightHor[1], dayHor[1], d) * (1 - twilight * 0.62) + duskHor[1] * (twilight * 0.62);
    const horB = lerp(nightHor[2], dayHor[2], d) * (1 - twilight * 0.62) + duskHor[2] * (twilight * 0.62);

    const sunset = twilight * (1 - 0.85 * sw);
    uSkyTop.value.setRGB(
      lerp(topR, duskTop[0], sunset),
      lerp(topG, duskTop[1], sunset),
      lerp(topB, duskTop[2], sunset),
    );
    uSkyHor.value.setRGB(
      lerp(horR, duskHor[0], sunset),
      lerp(horG, duskHor[1], sunset),
      lerp(horB, duskHor[2], sunset),
    );
    skyRig.bgColor.setRGB(horR, horG, horB);
    uFogColor.value.setRGB(horR * 0.55, horG * 0.48, horB * 0.74);

    // Clear starry post-send nights thin coastal mist; overdue swell thickens low sea fog
    const clearStarryNight = st && sw < 0.25 && d < 0.55;
    const baseFogDensity =
      (clearStarryNight ? 0.007 : lerp(0.013, 0.0075, d) + sw * 0.013) * activeTuning.ocean.fogScale;
    uFogDensity.value = baseFogDensity;
    uHeightFogDensity.value = baseFogDensity / 8;

    uWaterShallow.value.setRGB(lerp(0.05, 0.04, d), lerp(0.26, 0.36, d), lerp(0.28, 0.33, d));
    uWaterDeep.value.setRGB(lerp(0.015, 0.018, d), lerp(0.085, 0.125, d), lerp(0.15, 0.23, d));
    uWaterAbyss.value.setRGB(lerp(0.005, 0.006, d), lerp(0.024, 0.038, d), lerp(0.055, 0.095, d));
    const starBoost = clearStarryNight ? 1.0 : 0.78;
    uStarAlpha.value = clamp01((1 - d * 1.35) * starBoost);

    const celT = clamp01((d - 0.18) / 0.37);
    const celBlend = celT * celT * (3 - 2 * celT);
    uSunDir.value
      .set(
        lerp(-14, -5 + d * 16, Math.min(1, celBlend * 3)),
        lerp(16, 7 + d * 11, celBlend),
        lerp(-36, -38, celBlend),
      )
      .normalize();
    const specR = lerp(0.36, 0.46, d) * (1 - twilight * 0.45) + 0.58 * (twilight * 0.45);
    const specG = lerp(0.42, 0.46, d) * (1 - twilight * 0.45) + 0.38 * (twilight * 0.45);
    const specB = lerp(0.46, 0.42, d) * (1 - twilight * 0.45) + 0.24 * (twilight * 0.45);
    uSunColor.value.setRGB(specR + 1.25 * sunset, specG * (1 - 0.48 * sunset), specB * (1 - 0.82 * sunset));

    sunLight.position.set(-10 + d * 20, 6 + Math.sin(clamp01(d) * Math.PI) * 12, 10 - d * 3);
    sunLight.color.setRGB(
      lerp(0.75, 1.0, d) * (1 - twilight * 0.35) + 1.0 * (twilight * 0.35),
      lerp(0.84, 0.96, d) * (1 - twilight * 0.35) + 0.72 * (twilight * 0.35),
      lerp(0.88, 0.88, d) * (1 - twilight * 0.35) + 0.52 * (twilight * 0.35),
    );
    sunLight.intensity = lerp(0.68, 1.32, d);
    hemi.intensity = lerp(0.58, 1.05, d);
    scene.environmentIntensity = lerp(0.3, 0.68, d);
    if (uShowcase.value) {
      // Use the same clock and solar elevation across modes. Dawn is cool,
      // with a warm horizon, while the dusk palette reaches into the water.
      const morning = dawn && !lookdev ? twilight : 0;
      const amber = twilight * (1 - morning);
      const cloud = clamp01(
        1 - Math.hypot(uRain.value.x - uBoatPos.value.x, uRain.value.y - uBoatPos.value.y) / 17,
      );
      uSkyTop.value.setRGB(
        0.009 + d * 0.13 + amber * 0.19,
        0.026 + d * 0.27,
        0.074 + d * 0.31 + amber * 0.06,
      );
      uSkyHor.value.setRGB(
        0.11 + d * 0.67 + amber * 0.84 + morning * 0.17,
        0.21 + d * 0.64 + amber * 0.08,
        0.29 + d * 0.54 - amber * 0.11,
      );
      uFogColor.value.setRGB(0.055 + d * 0.47 + amber * 0.34, 0.13 + d * 0.5, 0.19 + d * 0.43 - amber * 0.07);
      uFogDensity.value = (0.018 + morning * 0.014 + sw * 0.01 + cloud * 0.009) * activeTuning.ocean.fogScale;
      uHeightFogDensity.value = uFogDensity.value / 6;
      uWaterShallow.value.setRGB(0.016 + d * 0.017, 0.17 + d * 0.32, 0.18 + d * 0.22);
      uWaterDeep.value.setRGB(0.006 + d * 0.01, 0.04 + d * 0.092, 0.065 + d * 0.09);
      uWaterAbyss.value.setRGB(0.003, 0.013 + d * 0.02, 0.03 + d * 0.043);
      hemi.intensity = 0.46 + d * 0.41;
      sunLight.intensity *= 1.23 - cloud * 0.65;
      scene.environmentIntensity *= 0.8;
    }
    return twilight;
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

    const waveSwell = clamp01(swell * activeTuning.ocean.waveScale);
    const curEnv = bayWorld.boatEntity.get(EnvironmentTrait);
    if (curEnv) {
      bayWorld.boatEntity.set(EnvironmentTrait, {
        ...curEnv,
        dayMix,
        swell: waveSwell,
        holdCount,
        sentCount,
      });
    }

    uTime.value = s;
    // One world-space front crosses both sailing routes, even while hidden.
    uRain.value.set(30 * Math.sin(s * 0.047 - 0.8), -6 + 13 * Math.sin(s * 0.031));
    uSwell.value = waveSwell;
    uDay.value = dayMix;
    const twilightMix = applySolarColors(dayMix, swell, baseStarry);
    skyRig.update(s, frozen ? 0 : dt, dayMix, twilightMix, swell);
    renderPipe.setDread(swell);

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
        accum -= FIXED_DT;
        // Sample the rendered wave clock even after a long frame caps physics catch-up.
        boat = stepBayWorld(bayWorld, FIXED_DT, s - accum);
        steps++;
      }
      if (steps > 0) {
        opts.onBoatUpdate?.(boat);
      }
    }

    const sonar = bayWorld.boatEntity.get(SonarTrait) ?? createSonarState();
    const boatY = boatWaterHeight(boat, s, waveSwell);
    boatGroup.position.set(boat.x, boatY, boat.z);
    boatGroup.rotation.set(boat.roll, boat.yaw, boat.pitch, 'YXZ');
    uBoatPos.value.set(boat.x, boat.z);
    const showcase = !!uShowcase.value;
    const rainDistance = Math.hypot(boat.x - uRain.value.x, boat.z - uRain.value.y);
    const shower = showcase ? clamp01((15 - rainDistance) / 10) : 0;
    if (shower > 0.72) sight('rain');
    if (showcase && dayMix < 0.36 && Math.hypot(boat.x - LANTERN_POOL.x, boat.z - LANTERN_POOL.z) < 5)
      sight('pool');
    opts.onAmbience?.(s, boat.x, boat.z, boat.speed, shower);
    const { pull, stroke } = workCycle(s);
    for (const { keeper, body, arm } of workers) {
      const town = keeper ? SETTINGS_TOWN : CONTENT_TOWN;
      body.visible = showcase && Math.hypot(boat.x - town.x, boat.z - town.z) < 22;
      body.rotation.x = keeper ? -0.12 * pull : 0.17 * stroke;
      arm.rotation.x = keeper ? -0.67 + pull * 1.17 : -1.08 + stroke * 1.13;
    }

    // Quantized boat-following ocean grid snap & compute passes
    oceanRig.snapToBoat(boat.x, boat.z);

    if (!frozen) {
      wakeSonar.update(renderer, boat, sonar, dt);
      boids.update(renderer, boat.x, boat.z, sonar, s, dt);
    }

    lanternPivot.rotation.z = Math.sin(s * 2.4) * 0.08 + boat.bank * 0.4;
    lanternLight.position.set(boat.x, boatY + 0.9, boat.z);
    lanternLight.color.copy(uLampColor.value);
    lanternLight.intensity = (2.4 + Math.min(1.2, sentCount * 0.15)) * uLampPower.value * (1 - dayMix * 0.88);

    // Keep directional shadow frustum centered near the boat so shadows stay crisp across the 52u cove
    sunLight.target.position.set(boat.x, 0, boat.z);
    sunLight.position.set(
      boat.x - 10 + dayMix * 20,
      6 + Math.sin(clamp01(dayMix) * Math.PI) * 12,
      boat.z + 10 - dayMix * 3,
    );

    // Lighthouse sweep rotation & independent Two-Town building window glows (#450 W5, #537)
    const lhPulse = harbourLitState.urgent ? 1.5 + 0.45 * Math.sin(s * 3.4) : 1.35;
    arch.lighthouseBeamPivot.rotation.y = s * (harbourLitState.lighthouse ? 0.92 : 0.65);
    arch.wheel.rotation.z = -s * 0.19;
    arch.setBuildingGlow({
      lighthouse: harbourLitState.lighthouse ? lhPulse : 0.65,
      signal: harbourLitState.signal ? 1.35 : 0.55,
      boathouse: harbourLitState.boathouse ? 1.45 : 0.38,
      office: harbourLitState.office ? 1.48 : 0.36,
      sentCount,
      repliedCount,
    });

    // Articulated abyssal Leviathan patrol + eerie sonar silhouette response
    const lSegs = leviathanPose(s, swell, leviathanSegCount);
    const proximity = Math.hypot(boat.x - lSegs[0].x, boat.z - lSegs[0].z);
    const event = surfacing(s, surfacedAt, proximity < 10 && boat.z > 15, frozen);
    surfacedAt = event.started;
    const breach = showcase ? event.rise : clamp01((12 - proximity) / 5);
    const mid = lSegs[3];
    uPassing.value.set(mid.x, mid.z);
    uHeading.value.set(Math.cos(mid.yaw), -Math.sin(mid.yaw));
    uDisturbance.value.set(showcase ? event.ripple : 0, showcase ? event.shadow : 0);
    if (showcase ? breach > 0.48 && Math.hypot(boat.x - mid.x, boat.z - mid.z) < 13 : proximity < 7)
      sight('leviathan');
    if (boat.z >= 37 && Math.abs(boat.x) < 16) sight('breakers');
    // A single gilded fish joins the school only during twilight.
    gilded.visible = twilightMix > 0.72;
    if (gilded.visible) {
      const p = swimPath(s, SHOAL, boat, uSwell.value);
      const next = swimPath(s + 0.04, SHOAL, boat, uSwell.value);
      const dx = next.x - p.x,
        dz = next.z - p.z;
      gilded.position.set(p.x, p.y, p.z);
      const pitch = Math.atan2(next.y - p.y, Math.max(0.05, Math.hypot(dx, dz)));
      gilded.rotation.set(0, Math.atan2(-dz, dx), pitch, 'YXZ');
      gold.swim(s);
      uFish.value.set(p.x, p.z, clamp01((p.depth + 0.14) * 5) * clamp01(Math.hypot(dx, dz) * 12));
      uFishDir.value.set(dx, dz).normalize();
    } else uFish.value.z = 0;
    if (Math.hypot(boat.x - SHOAL.x, boat.z - SHOAL.z) < 4) {
      sight('silver');
      if (gilded.visible) sight('gold');
    }
    for (let i = 0; i < school.count; i++) {
      const phase = s * 0.83 + i * 0.41 + Math.sin(i + s) * 0.22;
      const radius = 1.5 + (i % 4) * 0.32;
      const x = Math.cos(phase) * radius;
      const z = Math.sin(phase) * radius * 0.68 - 1;
      const surface = waveHeight(x + SHOAL.x, z + SHOAL.z, s, uSwell.value);
      fishMatrix.makeRotationY(
        Math.atan2(-0.68 * Math.cos(phase), -Math.sin(phase)) + Math.sin(s * 10 + i) * 0.18,
      );
      fishMatrix.setPosition(x, surface + Math.sin(phase * 3 + i) * 0.067 - 0.03, z);
      school.setMatrixAt(i, fishMatrix);
    }
    school.instanceMatrix.needsUpdate = true;
    const lDist = sonar.active ? Math.hypot(lSegs[0].x - sonar.originX, lSegs[0].z - sonar.originZ) : 99;
    const lPulse = sonar.active ? Math.max(0, 1 - Math.abs(lDist - sonar.radius) / 2.2) * sonar.intensity : 0;
    uLeviathanGlow.value.setRGB(
      lPulse * 0.14,
      lPulse * 0.56 + breach * 0.024,
      lPulse * 0.52 + breach * 0.034,
    );

    for (let i = 0; i < lSegs.length; i++) {
      const seg = lSegs[i];
      const mesh = leviathanSegs[i];
      // Dive under a crossing hull, including the trailing fins.
      const lift = showcase
        ? breach * clamp01((Math.hypot(boat.x - seg.x, boat.z - seg.z) - 1.55) / 1.65)
        : breach;
      mesh.position.set(
        seg.x,
        seg.y * (1 - lift) + lift * (0.08 + Math.sin(s * 1.3 - i * 0.65) * 0.23),
        seg.z,
      );
      mesh.rotation.y = seg.yaw;
      if (mesh.children[0]) mesh.children[0].visible = showcase && lift > 0.15;
      mesh.scale.set(seg.radius * 3.25, seg.radius * 1.2, seg.radius * 1.55);
      mesh.visible = true;
    }

    // Bobbing buoys + circling underwater fish shoals
    let activeCastBuoy: BuoyVisual | null = null;
    for (const slot of buoyPool) {
      if (!slot.data) continue;
      const by = waveHeight(slot.data.x, slot.data.z, s, waveSwell);
      slot.group.position.set(slot.data.x, by, slot.data.z);
      slot.group.rotation.z = Math.sin(s * 1.8 + slot.data.slotIndex) * 0.09;
      for (let f = 0; f < slot.fish.length; f++) {
        const fm = slot.fish[f];
        if (!fm.visible) continue;
        const ang = s * (1.35 + f * 0.22) + f * 1.55 + slot.data.slotIndex;
        const rad = slot.data.highFit ? 0.48 : 0.62;
        fm.position.set(Math.cos(ang) * rad, -0.55 + Math.sin(s * 2 + f) * 0.06, Math.sin(ang) * rad);
        fm.rotation.y = -ang - Math.PI / 2 + Math.sin(s * 10 + f) * 0.15;
      }
      if (slot.data.id === castBuoyId) activeCastBuoy = slot;
    }

    // Drifting seaward Open water glass bottles catching moonlight/bloom
    uUrgentPulse.value = 0.58 + 0.42 * Math.sin(s * 3.1);
    for (const slot of bottlePool) {
      if (!slot.data) continue;
      const b = slot.data;
      const by = waveHeight(b.x, b.z, s, waveSwell);
      slot.group.position.set(b.x, by + 0.075, b.z);
      slot.group.rotation.y = b.slotIndex * 1.1 + s * 0.14;
      slot.tiltGroup.rotation.z = 0.72 + Math.sin(s * 1.45 + b.slotIndex) * 0.14;
      const sparkle = 0.45 + Math.max(0, Math.sin(2.4 * s + b.slotIndex * 2)) ** 8;
      slot.glint.scale.set(sparkle, sparkle * 1.8, sparkle);
    }

    // Arcing 3D fishing line to active catch buoy
    if (activeCastBuoy?.data) {
      castLine.visible = true;
      const tipWorld = rodTipLocal.clone().applyMatrix4(boatGroup.matrixWorld);
      const endX = activeCastBuoy.data.x;
      const endZ = activeCastBuoy.data.z;
      const endY = waveHeight(endX, endZ, s, waveSwell) + 0.14;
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
      width / Math.max(1, height),
      activeCamDistScale,
    );
    camera.fov = pose.fov;
    camera.position.set(pose.eyeX, pose.eyeY, pose.eyeZ);
    camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);
    skyRig.updateBanks(pose.yaw);
    arch.updatePlumes(s, swell, camera.quaternion);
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
        const by = waveHeight(slot.data.x, slot.data.z, s, waveSwell);
        buoysOut[slot.data.id] = projectSpot(slot.data.x, by + 0.35, slot.data.z);
      }
      const bottlesOut: Record<string, { x: number; y: number; visible: boolean }> = {};
      for (const slot of bottlePool) {
        if (!slot.data) continue;
        const by = waveHeight(slot.data.x, slot.data.z, s, waveSwell);
        projVec.set(slot.data.x, by + 0.28, slot.data.z).project(camera);
        const bx = (projVec.x * 0.5 + 0.5) * width;
        const byPx = (0.5 - projVec.y * 0.5) * height;
        const onScreen =
          projVec.z >= -1 && projVec.z <= 1 && Math.abs(projVec.x) <= 1.05 && Math.abs(projVec.y) <= 1.05;
        bottlesOut[slot.data.id] = { x: bx, y: byPx, visible: onScreen };
      }
      opts.onHudUpdate({
        cabin: projectSpot(boat.x, boatY + 0.5, boat.z),
        settingsTown: projectSpot(SETTINGS_TOWN.x + 1.8, 1.5, SETTINGS_TOWN.z + 1.5),
        contentTown: projectSpot(CONTENT_TOWN.x - 1.8, 1.5, CONTENT_TOWN.z + 1.5),
        openWater: projectSpot(OPEN_WATER_ANCHOR.x, 0.25, OPEN_WATER_ANCHOR.z),
        buoys: buoysOut,
        bottles: bottlesOut,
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

  let settleFrame = 0;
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
    setShowcase: (enabled) => {
      uShowcase.value = enabled ? 1 : 0;
      for (const part of craft) part.visible = enabled;
      if (frozen) draw(frozenTime, 0);
    },
    zoomBy: (ratio) => {
      activeCamDistScale = Math.max(0.32, Math.min(1.5, activeCamDistScale * ratio));
      if (frozen) draw(frozenTime, 0);
    },
    setSolar: (d, sw, st = false, morning = false) => {
      dawn = morning;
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
      orbitYaw = preset.orbitYaw;
      orbitPitch = preset.orbitPitch;
      activeCamDistScale = preset.camDistScale ?? 1;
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
        // Present the final pose after the chart and camera changes have painted.
        cancelAnimationFrame(settleFrame);
        settleFrame = requestAnimationFrame(() => {
          settleFrame = requestAnimationFrame(() => draw(0, 0));
        });
      }
    },
    faceDirection: (south) => {
      orbitYaw = south ? Math.PI : 0;
      orbitPitch = 0.18;
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (cur) bayWorld.boatEntity.set(InputTrait, { ...cur, camYaw: orbitYaw });
      if (opts.still) draw(0, 0);
    },
    setOrbit: (yd, pd) => {
      orbitYaw = (orbitYaw + yd) % (2 * Math.PI);
      orbitPitch = Math.max(0.16, Math.min(0.75, orbitPitch + pd));
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (cur) bayWorld.boatEntity.set(InputTrait, { ...cur, camYaw: orbitYaw });
      if (opts.still) draw(0, 0);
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
      cancelAnimationFrame(settleFrame);
      unsubVis();
      telemetryBridge.reset();
      school.dispose();
      renderPipe.dispose();
      oceanRig.dispose();
      wakeSonar.dispose();
      boids.dispose();
      disposeBayWorld(bayWorld);
      envTarget.dispose();
      brushTex.dispose();
      booted.dispose();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
