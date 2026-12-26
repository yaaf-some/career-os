import type { Material, Object3D, Texture } from 'three/webgpu';
import type { LineFeel } from './engine/lineTending';
/**
 * Living Stylized 3D Bay (`ADR-048`, `ADR-049`, `W3d`), drawn with `three/webgpu` (`WebGPURenderer`
 * with proactive adapter probe + automatic `WebGL 2` fallback), TSL compute wake/sonar & boids,
 * and single-pass MRT half-res selective HDR bloom + `PCFShadowMap`.
 */

import {
  attribute,
  cameraPosition,
  clamp,
  densityFogFactor,
  dot,
  exponentialHeightFogFactor,
  float,
  fract,
  length,
  max,
  mix,
  mrt,
  normalize,
  normalWorld,
  output,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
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
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three/webgpu';
import type { MeasureSwitch } from '../measure';
import { TEST_SAIL_MARKERS, TEST_SAIL_START, type TestSailMarkerId } from '../testSail';
import {
  type BayBottle,
  type BayBuoy,
  type BoatState,
  boatWaterHeight,
  CONTENT_TOWN,
  clampCamDistScale,
  computeCameraPose,
  DEFAULT_ORBIT,
  DEFAULT_WORLD_TUNING,
  getLookdevPreset,
  type JoystickInput,
  type LookdevConfig,
  type LookdevPresetId,
  leviathanPose,
  nextQueueSearch,
  OPEN_WATER_ANCHOR,
  resolveLookdevCamDistScale,
  SETTINGS_TOWN,
  SHOAL,
  type Sighting,
  type WorldTuning,
  waveHeight,
  zoomScaleByFactor,
  zoomScaleByWheel,
} from './bay';
import {
  clampDockPan,
  computeDockCameraPose,
  DOCK_BOAT_POSE,
  DOCK_STATIONS,
  type DockStationId,
} from './dockPose';
import { bootRenderer } from './engine/boot';
import { breachHeight, surfacedBody } from './engine/breaching';
import { type Backend, createTelemetryBridge, type SceneTelemetry } from './engine/bridge';
import { boatHiddenShare, type CameraClear, clearCamera, ghostOpacity } from './engine/cameraClear';
import {
  CORAL_CENTRE,
  CORAL_CLIFF,
  CORAL_FROM_AFAR,
  CORAL_PLACE,
  CORAL_SKY,
  coralReach,
} from './engine/coral';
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
import { createMeasureSwitches } from './measureSwitches';
import { createArchipelago } from './shaders/archipelago';
import { createTownBoats, type TownBoats } from './shaders/boatsGlb';
import { createBoidsSystem } from './shaders/boidsCompute';
import { createDockWharf, type DockWharfRig } from './shaders/dockWharf';
import { buildDryHullMask } from './shaders/dryHullMask';
import { loadFishGeometry } from './shaders/fishGlb';
import { fitOut, loadFittings } from './shaders/fittingsGlb';
import { createLampReflections } from './shaders/lampReflections';
import { loadLeviathanParts } from './shaders/leviathanGlb';
import { createMarsh, type Marsh } from './shaders/marsh';
import { marshMask } from './shaders/marshZone';
import { createOceanMesh } from './shaders/oceanMaterial';
import { createBayRenderPipeline } from './shaders/renderPipeline';
import { createSeaLife } from './shaders/seaLife';
import type { SeaPropsRig } from './shaders/seaProps';
import { createSkyAndBeam } from './shaders/skyAndBeams';
import { createBrushstrokeTexture, createStylizedMaterial } from './shaders/stylizedMaterial';
import { type GlbTrawler, swapInGlbTrawler } from './shaders/trawlerGlb';
import { createTrawlerRig } from './shaders/trawlerMesh';
import { createWakeSonarSystem } from './shaders/wakeSonarCompute';
import { createTestSailBuoys, type TestSailBuoysRig } from './testSailBuoys';

export type { Backend, SceneTelemetry };

export type HarbourLitState = {
  lighthouse: boolean;
  signal?: boolean;
  boathouse: boolean;
  office: boolean;
  urgent?: boolean;
};

export type TestSailScreenSpot = {
  x: number;
  y: number;
  inFront: boolean;
  onScreen: boolean;
  /** World-to-camera normalized direction for off-screen edge clamping. */
  ndcX: number;
  ndcY: number;
};

export type HudScreenSpots = {
  cabin: { x: number; y: number; visible: boolean };
  settingsTown: { x: number; y: number; visible: boolean };
  contentTown: { x: number; y: number; visible: boolean };
  openWater: { x: number; y: number; visible: boolean };
  buoys: Record<string, { x: number; y: number; visible: boolean }>;
  bottles: Record<string, { x: number; y: number; visible: boolean }>;
  dockStations?: Partial<Record<DockStationId, { x: number; y: number; visible: boolean }>>;
  testSail?: Record<string, TestSailScreenSpot>;
};

export type SceneOptions = {
  still: boolean;
  forceWebGL: boolean;
  testSail?: boolean;
  reelPilot?: boolean;
  coherentPilot?: boolean;
  dockMode?: boolean;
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
  onShown: () => void;
  onLost: () => void;
  onFps?: (fps: number) => void;
  onTelemetry?: (telemetry: SceneTelemetry) => void;
  onHudUpdate?: (spots: HudScreenSpots) => void;
  onSighting?: (kind: Sighting) => void;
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
  setJoystick: (joy: JoystickInput) => void;
  setAutoTarget: (target: { x: number; z: number } | null) => void;
  setPrecisionBrake: () => void;
  /** Moves the boat immediately (used by `?testsail` to jump between markers). */
  setBoatPosition: (x: number, z: number, yaw?: number) => void;
  /** Highlights the active `?testsail` marker buoy. */
  setTestSailTarget: (id: TestSailMarkerId | null) => void;
  faceDirection: (south: boolean) => void;
  setOrbit: (yawDelta: number, pitchDelta: number) => void;
  setDockPan: (yawDelta: number) => void;
  setDockLean: (station: DockStationId | null) => void;
  setDockHover: (station: DockStationId | null) => void;
  setDockCounts: (counts: { fish: number; kept: number; open: number }) => void;
  setZoom: (camDistScale: number) => void;
  zoomBy: (factor: number) => void;
  zoomByWheel: (deltaY: number) => void;
  getZoom: () => number;
  setCastLine: (buoyId: string | null) => void;
  setLineFeel?: (feel: LineFeel | null) => void;
  reelHitTest?: (x: number, y: number) => boolean;
  reelGripSpot?: () => { x: number; y: number; visible: boolean } | null;
  reelReady?: () => boolean;
  reelStatus?: () => 'loading' | 'ready' | 'unavailable';
  setWorkbenchCovered?: (covered: boolean) => void;
  triggerPulse: (force?: boolean) => void;
  flare: () => void;
  /**
   * The `?measure` speed test. A run freezes the render scale (or draws at the screen's full
   * resolution) and turns one part off; `null` ends it and puts everything back.
   */
  setMeasure: (run: { off: MeasureSwitch | null; fullScale: boolean } | null) => void;
  measureSupports: (off: MeasureSwitch) => boolean;
  /** Backend, render scale and canvas size, for the copied report. */
  measureContext: () => string;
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
  let precisionBrake = false;
  const telemetryBridge = createTelemetryBridge((snap) => {
    opts.onTelemetry?.(snap);
  });

  const scene = new Scene();
  const uFogColor = uniform(new Color(0x1b3644));
  const uFogDensity = uniform(0.019);
  const uHeightFogDensity = uniform(0.019 / 4.8);
  const openMist = max(
    exponentialHeightFogFactor(uHeightFogDensity, float(4.8)) as unknown as Node<'float'>,
    densityFogFactor(uFogDensity.mul(0.45)),
  );
  // Bell Marsh: a knee-high bank of pale fog, in drifting patches, that thickens with distance.
  const uMarshDrift = uniform(0);
  const billow = sin(positionWorld.x.mul(0.42).add(uMarshDrift))
    .mul(sin(positionWorld.z.mul(0.33).sub(uMarshDrift.mul(0.7))))
    .mul(0.3)
    .add(0.7);
  const marshBank = marshMask(positionWorld.xz)
    .mul(float(1).sub(smoothstep(0.1, 3.4, positionWorld.y)))
    .mul(smoothstep(9, 34, length(cameraPosition.sub(positionWorld))))
    .mul(billow)
    .mul(0.72);
  const mistFactor = max(openMist, marshBank);
  const mistColor = mix(
    uFogColor,
    (uFogColor as unknown as Node<'vec3'>).mul(vec3(2.1, 2.7, 2.2)).add(vec3(0.012, 0.022, 0.016)),
    marshBank,
  );
  // Sunken Sun's own dusk: warm light and pink haze on whatever stands near the village.
  const uCoralDusk = uniform(0);
  const uCoralSky = uniform(new Vector3());
  const coral = smoothstep(
    CORAL_PLACE.outer,
    CORAL_PLACE.inner,
    length(positionWorld.xz.sub(vec2(CORAL_CENTRE.x, CORAL_CENTRE.z))),
  ).mul(uCoralDusk);
  // The sea takes far less of it than stone does: a pink sea only reads as mud.
  const dryLand = smoothstep(0.08, 0.4, positionWorld.y);
  const stoneCoral = coral.mul(mix(float(0.18), float(1), dryLand));
  const lit = output.rgb.mul(mix(vec3(1, 1, 1), vec3(2.1, 1.18, 0.95), stoneCoral));
  const haze = mix(mistColor, vec3(0.5, 0.17, 0.14), stoneCoral);
  const thickness = max(mistFactor, stoneCoral.mul(0.12));
  const hazed = mix(lit, haze, thickness);
  // The cove wall behind the village catches the low sun: coral on the faces turned to it, violet on
  // the rest and toward the crown. The rock's own shade stays in, so it keeps its worn grain.
  const uCoralArrive = uniform(0);
  const wallReach = smoothstep(
    CORAL_CLIFF.outer,
    CORAL_CLIFF.inner,
    length(positionWorld.xz.sub(vec2(CORAL_CLIFF.x, CORAL_CLIFF.z))),
  )
    .mul(smoothstep(CORAL_CLIFF.wall, CORAL_CLIFF.wall + 5, length(positionWorld.xz)))
    .mul(dryLand)
    .mul(uCoralArrive);
  const sunlit = smoothstep(0.35, 0.95, dot(normalWorld, normalize(vec3(-0.8, 0.25, 0.55))));
  const rockTone = mix(
    mix(vec3(0.12, 0.05, 0.11), vec3(0.46, 0.14, 0.08), sunlit),
    vec3(0.13, 0.065, 0.15),
    smoothstep(4, 17, positionWorld.y),
  );
  const grain = clamp(
    dot(output.rgb, vec3(0.3, 0.6, 0.1))
      .mul(9)
      .add(0.45),
    0.45,
    1.35,
  );
  const walled = mix(hazed, rockTone.mul(grain), wallReach.mul(0.85));
  (scene as Scene & { fogNode?: Node<'vec4'> | null }).fogNode = opts.lookdev?.fogOff
    ? null
    : vec4(walled, output.a);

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

  const testSail = opts.testSail === true;
  const dockMode = opts.dockMode === true;
  const forceDockLightning =
    dockMode &&
    typeof location !== 'undefined' &&
    new URLSearchParams(location.search).get('lightning') === '1';
  const dockStrangePreview =
    dockMode &&
    typeof location !== 'undefined' &&
    new URLSearchParams(location.search).get('strange') === '1';
  const camera = new PerspectiveCamera(44, 1, 0.25, testSail ? 520 : 175);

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
  const frozen = opts.still || (lookdev !== null && !lookdev.live);
  const frozenTime = lookdev?.timeSec ?? 0;
  // the model loads below can finish before `draw` exists; they only redraw once it does
  let drawReady = false;
  // A chart selection can change the camera, target and HUD together. Submit one still frame
  // for that batch so slow GPUs don't block input on a series of intermediate renders.
  let pendingFrame: number | null = null;
  const redraw = () => {
    if (!frozen || !drawReady || pendingFrame !== null) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = null;
      if (drawReady) draw(frozenTime, 0);
    });
  };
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
  const uSwell = uniform(swell);
  const uDay = uniform(dayMix);
  const uLampColor = uniform(new Color(initLamp[0], initLamp[1], initLamp[2]));
  const uLampPower = uniform(1);
  const uBoatPos = uniform(new Vector2(0.3, 1.5));
  const uBoatHeading = uniform(new Vector2(1, 0));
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
  sunLight.castShadow = !drs.software;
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
  const lamps = createLampReflections();
  const arch = testSail
    ? null
    : createArchipelago(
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
        // Frozen frames (still pictures and ?lookdev) never loop: draw once more with the new models.
        () => {
          relight();
          redraw();
        },
      );
  const windowMats = new Set(arch?.windowMats ?? []);
  function relight() {
    document.documentElement.dataset.lampColumns = lamps.rebuild(scene, windowMats).join(',');
  }
  if (arch) {
    relight();
    geos.push(...arch.geos);
    mats.push(...arch.mats);
  }

  const unusedBeamPivot = new Group();
  const skyRig = createSkyAndBeam(
    scene,
    arch?.lighthouseBeamPivot ?? unusedBeamPivot,
    uSkyTop,
    uSkyHor,
    uStarAlpha,
    uLampColor,
    uDay,
    uCoralSky,
  );
  geos.push(...skyRig.geos);
  mats.push(...skyRig.mats);
  if (arch) arch.watchBeamPivot.add(skyRig.shaftMesh);

  // --- 3. 128x128 Wake & Sonar Compute Field + Boat-Following Ocean ---
  const initBoat = bayWorld.boatEntity.get(BoatTrait)!;
  const wakeSonar = createWakeSonarSystem(backend, initBoat.x, initBoat.z);

  const oceanRig = createOceanMesh({
    uTime,
    uSwell,
    uDay,
    uBoatPos,
    uBoatHeading,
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
    lamps,
    uWakeOrigin: wakeSonar.uOrigin,
    uWakeSize: wakeSonar.uWorldSize,
    onBindWakeNode: wakeSonar.bindTextureNode,
    openSea: testSail,
    coherentPilot: opts.coherentPilot,
  });
  trackGeo(oceanRig.geometry);
  trackMat(oceanRig.material);
  scene.add(oceanRig.mesh);

  const abyssGeo = trackGeo(new PlaneGeometry(testSail ? 640 : 140, testSail ? 640 : 140, 1, 1));
  abyssGeo.rotateX(-Math.PI / 2);
  const abyssMat = trackMat(new MeshBasicNodeMaterial({ color: 0x020f15 }));
  const abyssFloor = new Mesh(abyssGeo, abyssMat);
  abyssFloor.position.y = -3.8;
  abyssFloor.renderOrder = 0;
  scene.add(abyssFloor);

  // --- 4. Multi-part Dredge-style Fishing Trawler (`trawlerMesh.ts`) + Watertight Dry-Hull Mask ---
  const trawler = createTrawlerRig(uLampColor, uLampPower, uDay, uSunDir, uSkyHor, brushTex, sentCount);
  const { boatGroup, lanternPivot, pennant, rodTipLocal } = trawler;
  const reelWindowSpill = new PointLight(0xffc18c, 0, 1.7, 2);
  reelWindowSpill.position.set(0.25, 0.53, 0.26);
  if (opts.reelPilot) boatGroup.add(reelWindowSpill);
  geos.push(...trawler.geos);
  mats.push(...trawler.mats);
  scene.add(boatGroup);

  const dockWharf: DockWharfRig | null = dockMode
    ? await createDockWharf({ uLampColor, uLampPower, uDay, uSunDir, uSkyHor, brushTex })
    : null;
  if (dockWharf) {
    dockWharf.setStrange(dockStrangePreview);
    scene.add(dockWharf.group);
  }

  // --- 4b. Sea props kit, loaded before the first frame so captures are stable ---
  let seaProps: SeaPropsRig | null = null;
  if (arch) {
    try {
      const { createSeaProps, SEA_PROPS_URL } = await import('./shaders/seaProps');
      seaProps = await createSeaProps(scene, SEA_PROPS_URL, {
        collision: arch.collision,
        uTime,
        uSwell,
        uDay,
        uLampColor,
        uSunDir,
        uSkyHor,
        brushTex,
      });
    } catch (err) {
      // The kit is optional: the bay still runs without it.
      console.warn('sea props did not load', err);
    }
  }
  const seaLife = arch ? createSeaLife(scene) : null;
  // Bell Marsh: reeds and murky shallows at the cove edge, wisps after dark
  const marsh: Marsh | null = arch ? await createMarsh(scene, { uDay, uSunDir, uSkyHor, brushTex }) : null;

  // The skiff, dory and ferry lying at the two docks; the docks stay bare if the file fails.
  const townBoats: TownBoats | null = arch
    ? await createTownBoats(scene, {
        uLampColor,
        uLampPower,
        uDay,
        uSunDir,
        uSkyHor,
        brushTex,
        collision: arch.collision,
      })
    : null;

  const testSailBuoys: TestSailBuoysRig | null = testSail ? createTestSailBuoys(scene) : null;

  const dryMask = buildDryHullMask();
  trackGeo(dryMask.geometry);
  trackMat(dryMask.material);
  boatGroup.add(dryMask.mesh);

  // Approved steam trawler GLB (S2-02, #554), built on the studio path. The procedural rig above is
  // the fallback: if the file fails to load, the boat is left as it was.
  let glbTrawler: GlbTrawler | null = null;
  let reelRoot: Group | null = null,
    reelRotor: Object3D | null = null,
    reelCrank: Object3D | null = null,
    reelGrip: Object3D | null = null,
    reelExit: Object3D | null = null;
  let reelRotorRest = 0,
    reelCrankRest = 0,
    reelFocus = 0;
  let reelLastEye: Vector3 | null = null,
    reelLastTarget: Vector3 | null = null;
  const reelRay = new Raycaster(),
    reelNdc = new Vector2();
  const gripScreen = () => {
    if (!reelGrip || !reelRoot?.visible) return null;
    const q = reelGrip.getWorldPosition(new Vector3()).project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (q.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-q.y * 0.5 + 0.5) * rect.height,
      visible: q.z < 1 && Math.abs(q.x) < 0.95 && Math.abs(q.y) < 0.95,
    };
  };
  let reelAssetStatus: 'loading' | 'ready' | 'unavailable' = 'loading';
  const reelTextureOwnership = new Set<Texture>();
  const reelDisposedTextures = new WeakSet<Texture>();
  let reelReleasedTextureCount = 0,
    reelWatchdog: number | null = null;
  const releaseReelTexture = (texture: Texture) => {
    if (!reelDisposedTextures.has(texture)) {
      reelDisposedTextures.add(texture);
      texture.dispose();
      host.dataset.reelDisposedTextures = String(++reelReleasedTextureCount);
    }
  };
  const disposeReel = (root: Group | null) => {
    const geometries = new Set<BufferGeometry>(),
      materials = new Set<Material>();
    root?.traverse((o) => {
      if (o instanceof Mesh) {
        geometries.add(o.geometry);
        for (const material of Array.isArray(o.material) ? o.material : [o.material]) {
          materials.add(material);
          for (const value of Object.values(material))
            if (
              typeof value === 'object' &&
              value !== null &&
              'isTexture' in value &&
              value.isTexture === true
            )
              reelTextureOwnership.add(value as Texture);
        }
      }
    });
    root?.removeFromParent();
    for (const geo of geometries) geo.dispose();
    for (const material of materials) material.dispose();
    for (const texture of reelTextureOwnership) releaseReelTexture(texture);
    reelTextureOwnership.clear();
    host.dataset.reelOwnedTextures = '0';
  };
  const loadReel = async () => {
    if (!opts.reelPilot || sceneDisposed) return;
    let root: Group | null = null,
      failed = false;
    const watchdog = window.setTimeout(() => {
      failed = true;
      disposeReel(root);
      if (!sceneDisposed) {
        reelAssetStatus = 'unavailable';
        host.dataset.reel = 'unavailable';
      }
    }, 7000);
    reelWatchdog = watchdog;
    try {
      const [{ GLTFLoader }, { MeshoptDecoder }, { LoadingManager, TextureLoader }] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/libs/meshopt_decoder.module.js'),
        import('three/webgpu'),
      ]);
      if (sceneDisposed) return;
      // Same-origin authored JPEGs only. Track texture objects as soon as the
      // loader owns them, including partial/failed/late completion; GLTF may
      // otherwise return a material with a silently missing texture.
      const manager = new LoadingManager();
      let resourceFailed = false;
      manager.onError = () => {
        resourceFailed = true;
      };
      const textureLoader = new TextureLoader(manager),
        originalLoad = textureLoader.load.bind(textureLoader);
      textureLoader.load = (url, onLoad, onProgress, onError) => {
        const texture = originalLoad(url, onLoad, onProgress, onError);
        if (failed || sceneDisposed) releaseReelTexture(texture);
        else {
          reelTextureOwnership.add(texture);
          host.dataset.reelOwnedTextures = String(reelTextureOwnership.size);
        }
        return texture;
      };
      manager.addHandler(/reel-pilot-texture-\d+\.jpg$/, textureLoader);
      const gltf = await new GLTFLoader(manager)
        .setMeshoptDecoder(MeshoptDecoder)
        .loadAsync('/models/reel-pilot.glb');
      root = gltf.scene;
      if (sceneDisposed || failed) {
        failed = true;
        disposeReel(root);
        return;
      }
      const rotor = root.getObjectByName('ReelRotor'),
        crank = root.getObjectByName('ReelCrank');
      const grip = root.getObjectByName('grip_anchor'),
        exit = root.getObjectByName('line_exit');
      const usedTextures = new Set<Texture>();
      root.traverse((o) => {
        if (o instanceof Mesh)
          for (const m of Array.isArray(o.material) ? o.material : [o.material])
            for (const value of Object.values(m))
              if (
                typeof value === 'object' &&
                value !== null &&
                'isTexture' in value &&
                value.isTexture === true
              )
                usedTextures.add(value as Texture);
      });
      if (resourceFailed || usedTextures.size < 5) throw Error('Reel material textures unavailable');
      if (!rotor || !crank || !grip || !exit) throw Error('Reel model missing required pivots');
      root.position.set(-0.53, 0.18, 0.24);
      root.rotation.y = Math.PI;
      root.scale.setScalar(0.52);
      root.traverse((o) => {
        if (o instanceof Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      reelRoot = root;
      reelRotor = rotor;
      reelCrank = crank;
      reelGrip = grip;
      reelExit = exit;
      reelRotorRest = rotor.rotation.z;
      reelCrankRest = crank.rotation.z;
      boatGroup.add(root);
      reelAssetStatus = 'ready';
      host.dataset.reel = 'ready';
    } catch (err) {
      failed = true;
      disposeReel(root);
      if (!sceneDisposed) {
        reelAssetStatus = 'unavailable';
        host.dataset.reel = 'unavailable';
        console.warn('Reel audition asset unavailable', err);
      }
    } finally {
      window.clearTimeout(watchdog);
      if (reelWatchdog === watchdog) reelWatchdog = null;
    }
  };
  let sceneDisposed = false;
  host.dataset.trawler = 'loading';
  swapInGlbTrawler(
    trawler,
    scene,
    { uLampColor, uLampPower, uDay, uSunDir, uSkyHor, brushTex },
    [dryMask.mesh, reelWindowSpill],
    opts.coherentPilot,
    opts.coherentPilot
      ? (owned, released) => {
          host.dataset.recoveredHullTextures = String(owned);
          host.dataset.recoveredHullReleased = String(released);
        }
      : undefined,
  )
    .then((glb) => {
      geos.push(...glb.geos);
      mats.push(...glb.mats);
      if (sceneDisposed) {
        for (const g of glb.geos) g.dispose();
        for (const m of glb.mats) m.dispose();
        return;
      }
      glbTrawler = glb;
      host.dataset.trawler = opts.coherentPilot ? 'recovered' : 'v2';
      void loadReel();
      // Frozen frames (still pictures and ?lookdev) never loop, so draw once more with the new boat.
      redraw();
    })
    .catch((err: unknown) => {
      console.warn('trawler GLB failed to load, keeping the procedural boat', err);
      host.dataset.trawler = 'fallback';
      void loadReel();
    });

  // --- 5. Articulated Deep Abyssal Leviathan Patrol ---
  // Articulated 10-segment deep abyssal Leviathan (`leviathanPose`) with sonar silhouette shimmer
  const uLeviathanGlow = uniform(new Color(0x000000));
  const leviathanSegCount = 10;
  const leviathanSegs: Mesh[] = [];
  const leviathanMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0x072129, roughness: 0.75, transparent: true }),
  );
  leviathanMat.emissiveNode = uLeviathanGlow;
  leviathanMat.opacityNode = mix(float(0.42), float(0.95), float(1).sub(uDay));
  // head, ridged body segments and a fluked tail when the model loaded, else the octahedron chain
  const leviathanParts = testSail ? null : await loadLeviathanParts();
  const segGeo = trackGeo(new OctahedronGeometry(1, 1));
  if (leviathanParts) for (const g of Object.values(leviathanParts)) trackGeo(g);
  for (let i = 0; i < leviathanSegCount; i++) {
    const part = !leviathanParts
      ? segGeo
      : i === 0
        ? leviathanParts.head
        : i === leviathanSegCount - 1
          ? leviathanParts.tail
          : leviathanParts.body;
    const m = new Mesh(part, leviathanMat);
    m.renderOrder = 0;
    m.visible = !testSail && !dockMode;
    scene.add(m);
    leviathanSegs.push(m);
  }

  // 320 Bioluminescent Fish / Anomaly Boids (1 draw call, zero CPU readback on WebGPU)
  const fishModel = testSail ? null : await loadFishGeometry(); // null keeps the octahedron fish
  const boids = createBoidsSystem(backend, fishModel);
  boids.mesh.visible = !testSail && !dockMode;
  scene.add(boids.mesh);

  // Reusable Buoy + Orbiting Fish Shoal Pool (max 6)
  const buoyGeo = trackGeo(buildBuoyGeometry());
  const fishGeo = trackGeo(
    fishModel ? fishModel.clone() : new OctahedronGeometry(0.09, 0).scale(1.65, 0.55, 0.45),
  );
  // A free-swimming school is independent of the job-backed buoy pool.
  const silver = trackMat(new MeshBasicNodeMaterial({ color: 0xa0f6e2 }));
  const school = new InstancedMesh(fishGeo, silver, 16);
  school.position.set(SHOAL.x, 0, SHOAL.z);
  school.frustumCulled = false;
  school.visible = !testSail && !dockMode;
  scene.add(school);
  const gilded = new Mesh(fishGeo, trackMat(new MeshBasicNodeMaterial({ color: 0xffb239 })));
  gilded.scale.set(2.6, 3, 2);
  gilded.visible = false;
  scene.add(gilded);
  const fishMatrix = new Matrix4();
  const seen = new Set<Sighting>();
  function sight(kind: Sighting) {
    if (seen.has(kind) || lookdev) return;
    seen.add(kind);
    opts.onSighting?.(kind);
  }
  // The kit pieces for the buoy lamps, bottle stoppers and notes, and the dock milestones.
  const fittings = testSail ? null : await loadFittings();
  if (fittings) for (const g of Object.values(fittings)) trackGeo(g);
  const corkMat = trackMat(new MeshStandardNodeMaterial({ color: 0xd8c8a2, roughness: 0.75 }));
  const fishMat = trackMat(new MeshStandardNodeMaterial({ color: 0x6baeb0, roughness: 0.6 }));
  const reelFloat = new Group();
  if (opts.reelPilot) {
    const cork = new Mesh(
      trackGeo(
        new LatheGeometry(
          [
            new Vector2(0, -0.075),
            new Vector2(0.022, -0.062),
            new Vector2(0.039, -0.027),
            new Vector2(0.036, 0.008),
            new Vector2(0, 0.008),
          ],
          12,
        ),
      ),
      trackMat(new MeshStandardNodeMaterial({ color: 0xb39b6b, roughness: 0.8 })),
    );
    const paint = new Mesh(
      trackGeo(
        new LatheGeometry(
          [
            new Vector2(0, 0.008),
            new Vector2(0.036, 0.008),
            new Vector2(0.028, 0.038),
            new Vector2(0.011, 0.063),
            new Vector2(0, 0.063),
          ],
          12,
        ),
      ),
      trackMat(new MeshStandardNodeMaterial({ color: 0xa54e34, roughness: 0.8 })),
    );
    const eye = new Mesh(
      trackGeo(new CylinderGeometry(0.008, 0.008, 0.025, 8)),
      trackMat(new MeshStandardNodeMaterial({ color: 0xb99a5e, roughness: 0.5 })),
    );
    eye.position.y = 0.073;
    reelFloat.add(cork, paint, eye);
    reelFloat.visible = false;
    scene.add(reelFloat);
  }
  const buoyHotMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  buoyHotMat.colorNode = uLampColor;
  buoyHotMat.mrtNode = mrt({ emissive: uLampColor.mul(0.65) });

  // Subtle in-world water ripple + soft light glint disc per fishing spot (#646).
  // Reads uTime directly so Reduce Motion (frozen s) keeps the cue completely static.
  const cueGeo = trackGeo(new PlaneGeometry(2.6, 2.6));
  cueGeo.rotateX(-Math.PI / 2);
  const makeSpotCueMat = (hot: boolean) => {
    const mat = trackMat(
      new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    const r = length(vec2(positionLocal.x, positionLocal.z));
    const edgeFade = smoothstep(float(1.26), float(0.76), r);
    const p1 = fract(uTime.mul(0.22).add(hot ? 0.15 : 0.42));
    const p2 = fract(p1.add(0.5));
    const ring = (phase: Node<'float'>) => {
      const radius = float(0.24).add(phase.mul(0.86));
      const band = smoothstep(float(0.115), float(0.015), r.sub(radius).abs());
      const env = smoothstep(float(0), float(0.16), phase).mul(smoothstep(float(1), float(0.24), phase));
      return band.mul(env);
    };
    const ripples = max(ring(p1), ring(p2).mul(0.7));
    const glint = smoothstep(float(0.58), float(0.06), r);
    const glintBreath = float(0.8).add(
      float(0.2).mul(smoothstep(float(0), float(1), fract(uTime.mul(0.32)).mul(2).clamp(0, 1))),
    );
    const baseRgb = hot ? mix(vec3(0.48, 0.56, 0.54), uLampColor, float(0.62)) : vec3(0.56, 0.66, 0.64);
    const glintRgb = hot ? uLampColor : vec3(0.68, 0.78, 0.76);
    const nightBoost = mix(float(1.08), float(0.78), uDay);
    mat.colorNode = mix(baseRgb, glintRgb, glint.mul(0.55));
    mat.opacityNode = clamp(
      ripples
        .mul(hot ? 0.3 : 0.22)
        .add(glint.mul(glintBreath).mul(hot ? 0.18 : 0.08))
        .mul(edgeFade)
        .mul(nightBoost),
      0,
      0.46,
    );
    if (hot) {
      mat.mrtNode = mrt({
        emissive: uLampColor.mul(
          glint
            .mul(0.28)
            .add(ripples.mul(0.14))
            .mul(edgeFade)
            .mul(mix(float(0.85), float(0.24), uDay)),
        ),
      });
    }
    return mat;
  };
  const spotCueCalmMat = makeSpotCueMat(false);
  const spotCueHotMat = makeSpotCueMat(true);

  type BuoyVisual = {
    group: Group;
    beacon: Mesh;
    cue: Mesh;
    fish: Mesh[];
    data: BayBuoy | null;
  };
  const buoyPool: BuoyVisual[] = [];
  for (let i = 0; i < 6; i++) {
    const group = new Group();
    // the kit's can buoy when it loaded, else the lathe float
    const cork = seaProps?.buoy() ?? new Mesh(buoyGeo, corkMat);
    cork.castShadow = true;
    const beacon = new Mesh(trackGeo(new SphereGeometry(0.065, 8, 8)), corkMat);
    beacon.position.y = seaProps ? 0.8 : 0.27;
    const cue = new Mesh(cueGeo, spotCueCalmMat);
    cue.position.y = 0.08;
    cue.renderOrder = 2;
    group.add(cue, cork, beacon);
    const fish: Mesh[] = [];
    for (let f = 0; f < 4; f++) {
      const fm = new Mesh(fishGeo, fishMat);
      group.add(fm);
      fish.push(fm);
    }
    group.visible = false;
    group.renderOrder = 3;
    scene.add(group);
    buoyPool.push({ group, beacon, cue, fish, data: null });
  }

  function applyBuoys(list: readonly BayBuoy[]) {
    if (testSail || dockMode) return;
    syncBuoyEntities(bayWorld, list);
    for (let i = 0; i < buoyPool.length; i++) {
      const slot = buoyPool[i];
      const item = list[i] ?? null;
      slot.data = item;
      slot.group.visible = item !== null;
      if (item) {
        slot.beacon.material = item.highFit ? buoyHotMat : corkMat;
        slot.cue.material = item.highFit ? spotCueHotMat : spotCueCalmMat;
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
    cork: Mesh;
    note: Mesh;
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
    bottlePool.push({ group, tiltGroup, glass, halo, cork, note: noteRoll, data: null });
  }

  function applyBottles(list: readonly BayBottle[]) {
    if (testSail || dockMode) return;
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

  if (fittings && arch) {
    const fittingPaint = trackMat(
      createStylizedMaterial({
        baseColor: attribute('aPaint', 'vec3'),
        roughness: 0.82,
        brushTex,
        brushStrength: 0.4,
        uSunDir,
        uSkyHor,
        uDay,
        rimStrength: 0.18,
        useVertexAo: true,
        marshMoss: false,
      }),
    );
    const flag = fitOut(
      fittings,
      {
        buoys: buoyPool,
        lampHeight: seaProps ? 0.795 : 0.3,
        bottles: bottlePool.map((b) => ({ cork: b.cork, note: b.note })),
        dock: arch.dockFittings,
        boatPennant: pennant,
      },
      fittingPaint,
      arch.dockPaint,
    );
    trackGeo(flag);
  }

  // 3D Arcing Cast Line during buoy catch
  const castLineGeo = trackGeo(new BufferGeometry());
  const castPts = new Float32Array(12 * 3);
  castLineGeo.setAttribute('position', new BufferAttribute(castPts, 3));
  // The scene fog reads a surface normal (the lit cliff), so the line carries an upward one.
  castLineGeo.setAttribute(
    'normal',
    new BufferAttribute(
      Float32Array.from(castPts, (_, i) => +(i % 3 === 1)),
      3,
    ),
  );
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
  const renderPipe = createBayRenderPipeline(renderer, scene, camera, backend, drs.software);
  const switches = createMeasureSwitches({ scene, sea: oceanRig.mesh, sun: sunLight, pipeline: renderPipe });
  let measuring: { off: MeasureSwitch | null; fullScale: boolean } | null = null;

  // --- Dynamic Simulation State ---
  let width = 1;
  let height = 1;
  let orbitYaw: number = lookdev ? lookdev.preset.orbitYaw : DEFAULT_ORBIT.yaw;
  let orbitPitch: number = lookdev ? lookdev.preset.orbitPitch : DEFAULT_ORBIT.pitch;
  let dockPanYaw = 0;
  let dockLeanStation: DockStationId | null = null;
  let dockLeanMix = 0;
  let dockHoverStation: DockStationId | null = null;
  let activeCamDistScale: number = resolveLookdevCamDistScale(lookdev?.preset.camDistScale);
  if (dockMode) {
    const curBoat = bayWorld.boatEntity.get(BoatTrait);
    if (curBoat) {
      bayWorld.boatEntity.set(BoatTrait, {
        ...curBoat,
        x: DOCK_BOAT_POSE.x,
        z: DOCK_BOAT_POSE.z,
        yaw: DOCK_BOAT_POSE.yaw,
        vx: 0,
        vz: 0,
        speed: 0,
      });
    }
  } else if (lookdev) {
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
  } else if (testSail) {
    const curBoat = bayWorld.boatEntity.get(BoatTrait);
    if (curBoat) {
      bayWorld.boatEntity.set(BoatTrait, {
        ...curBoat,
        x: TEST_SAIL_START.x,
        z: TEST_SAIL_START.z,
        yaw: TEST_SAIL_START.yaw,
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
  let lineFeel: LineFeel | null = null;
  let lineProbeTick = -1;
  let flareLeft = 0;
  let shown = false;
  let simTime = 0;
  let accum = 0;
  let currentFps = 0;
  let lastFrameMs = 16.6;
  let hidden = typeof document !== 'undefined' ? document.hidden : false;
  let skipDrsFrames = 90; // shader compiles and model decode hitch the first frames; do not let them cost render scale

  // Sizing the canvas empties it, and a resize arrives after the frame is drawn but before it is
  // shown, so sizing here would put one black frame on screen. `draw` applies it and fills it at once.
  let sizeStale = false;
  const resize = (w: number, h: number) => {
    if (w <= 0 || h <= 0) return;
    width = w;
    height = h;
    sizeStale = true;
    redraw();
  };

  const applySolarColors = (d: number, sw: number, st: boolean, phase: number): number => {
    // Attenuate twilight by cloud cover before mixing so storm skies stay cold gunmetal-slate
    // instead of inheriting magenta/coral dusk tint.
    const twilight = phase * (1 - sw);
    const overcast = 1 - sw * 0.1;

    // Concept-art color script (bay-clear-noon, original-bay-at-dusk, bay-night, original-last-watch)
    uSkyTop.value.setRGB(
      lerp(lerp(0.014, 0.05, d), 0.16, twilight) * overcast,
      lerp(lerp(0.032, 0.26, d), 0.11, twilight) * overcast,
      lerp(lerp(0.095, 0.72, d), 0.28, twilight) * overcast,
    );
    const horR = lerp(lerp(0.045, 0.36, d), 0.92, twilight) * overcast;
    const horG = lerp(lerp(0.095, 0.66, d), 0.44, twilight) * overcast;
    const horB = lerp(lerp(0.175, 0.88, d), 0.28, twilight) * overcast;
    uSkyHor.value.setRGB(horR, horG, horB);
    skyRig.bgColor.copy(uSkyHor.value);
    uFogColor.value.setRGB(
      lerp(0.035, 0.38, d) * (1 - twilight * 0.4) + 0.62 * (twilight * 0.4),
      lerp(0.075, 0.6, d) * (1 - twilight * 0.4) + 0.36 * (twilight * 0.4),
      lerp(0.14, 0.76, d) * (1 - twilight * 0.4) + 0.32 * (twilight * 0.4),
    );

    const clearStarryNight = st && sw < 0.25 && d < 0.55;
    const baseFogDensity =
      (clearStarryNight ? 0.0125 : lerp(0.016, 0.0105, d) + sw * 0.008) * activeTuning.ocean.fogScale;
    uFogDensity.value = baseFogDensity;
    uHeightFogDensity.value = baseFogDensity / 5.5;

    // Calm deep teal-blue day water (original-last-watch / original-bay-at-dusk); dark Prussian night.
    uWaterShallow.value.setRGB(lerp(0.008, 0.032, d), lerp(0.062, 0.195, d), lerp(0.088, 0.195, d));
    uWaterDeep.value.setRGB(lerp(0.004, 0.018, d), lerp(0.022, 0.092, d), lerp(0.052, 0.145, d));
    uWaterAbyss.value.setRGB(lerp(0.002, 0.009, d), lerp(0.009, 0.046, d), lerp(0.026, 0.085, d));
    const starBoost = clearStarryNight ? 1.0 : 0.78;
    uStarAlpha.value = clamp01((1 - d * 1.4) * starBoost * (1 - sw * 0.85));

    const celT = clamp01((d - 0.18) / 0.37);
    const celBlend = celT * celT * (3 - 2 * celT);
    uSunDir.value
      .set(
        lerp(-14, -5 + d * 16, Math.min(1, celBlend * 3)),
        lerp(16, 8 + d * 11, celBlend),
        lerp(-36, -32, celBlend),
      )
      .normalize();
    uSunColor.value.setRGB(
      lerp(0.55, 1.0, d) * (1 - twilight * 0.4) + 1.0 * (twilight * 0.4),
      lerp(0.72, 0.94, d) * (1 - twilight * 0.4) + 0.62 * (twilight * 0.4),
      lerp(0.95, 0.82, d) * (1 - twilight * 0.4) + 0.34 * (twilight * 0.4),
    );

    sunLight.position.set(-10 + d * 20, 7 + Math.sin(clamp01(d) * Math.PI) * 12, 10 - d * 3);
    sunLight.color.setRGB(
      lerp(0.52, 1.0, d) * (1 - twilight * 0.35) + 1.0 * (twilight * 0.35),
      lerp(0.7, 0.95, d) * (1 - twilight * 0.35) + 0.72 * (twilight * 0.35),
      lerp(0.96, 0.84, d) * (1 - twilight * 0.35) + 0.52 * (twilight * 0.35),
    );
    sunLight.intensity = lerp(0.56, 1.65, d) * overcast;
    hemi.color.setRGB(lerp(0.28, 0.58, d), lerp(0.46, 0.8, d), lerp(0.72, 1.0, d));
    hemi.groundColor.setRGB(lerp(0.04, 0.12, d), lerp(0.09, 0.26, d), lerp(0.16, 0.32, d));
    hemi.intensity = lerp(0.46, 0.88, d) * (1 - sw * 0.08) + sw * 0.22;
    scene.environmentIntensity = lerp(0.18, 0.52, d) * (1 - sw * 0.2);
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

  let cameraClear: CameraClear | null = null;
  let ghostLevel = 0;
  const draw = (s: number, dt: number) => {
    if (lost) return;
    if (sizeStale) {
      sizeStale = false;
      renderer.setSize(width, height, true);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }

    const targetDayMix = overrideDayMix ?? baseDayMix;
    const targetSwell = overrideSwell ?? baseSwell;
    dayMix += (targetDayMix - dayMix) * (dt > 0 ? Math.min(1, dt * 3) : 1);
    swell += (targetSwell - swell) * (dt > 0 ? Math.min(1, dt * 2.5) : 1);

    const curEnv = bayWorld.boatEntity.get(EnvironmentTrait);
    if (curEnv) {
      bayWorld.boatEntity.set(EnvironmentTrait, {
        ...curEnv,
        dayMix,
        swell,
        holdCount,
        sentCount,
      });
    }

    uTime.value = s;
    uSwell.value = dockMode
      ? Math.max(0.74, clamp01(swell * activeTuning.ocean.waveScale))
      : clamp01(swell * activeTuning.ocean.waveScale);
    uDay.value = dayMix;
    // Keep twilight centered on dawn/dusk so overcast day shots (e.g. millhaven-day at 0.72) stay cold slate
    const phase = dayMix < 0.82 ? Math.max(0, Math.sin(clamp01(dayMix / 0.82) * Math.PI)) ** 1.8 : 0;
    const twilightMix = applySolarColors(dayMix, swell, baseStarry, phase);
    let dockFlash = 0;
    if (dockMode) {
      // Cosmic-horror harbour mood strictly inside `?wheelhouse=dock`: darker sky/water, thicker fog,
      // deeper cold shadows beyond the warm amber desk pool, and eerie double-strike lightning reveals.
      if (forceDockLightning) {
        dockFlash = 0.96;
      } else if (!frozen) {
        const cy = s % 9.2;
        if (cy > 1.35 && cy < 1.54) dockFlash = Math.sin(((cy - 1.35) / 0.19) * Math.PI);
        else if (cy > 1.66 && cy < 1.82) dockFlash = 0.88 * Math.sin(((cy - 1.66) / 0.16) * Math.PI);
      }
      const f = dockFlash;
      uSkyTop.value.setRGB(lerp(0.014, 0.44, f), lerp(0.028, 0.62, f), lerp(0.068, 0.9, f));
      uSkyHor.value.setRGB(lerp(0.036, 0.58, f), lerp(0.072, 0.76, f), lerp(0.125, 0.98, f));
      skyRig.bgColor.copy(uSkyHor.value);
      uFogColor.value.setRGB(lerp(0.032, 0.38, f), lerp(0.068, 0.56, f), lerp(0.105, 0.78, f));
      uFogDensity.value = 0.032 - f * 0.005;
      uHeightFogDensity.value = uFogDensity.value / 4.2;
      uWaterShallow.value.setRGB(lerp(0.008, 0.05, f), lerp(0.048, 0.12, f), lerp(0.076, 0.185, f));
      uWaterDeep.value.setRGB(lerp(0.004, 0.028, f), lerp(0.018, 0.062, f), lerp(0.042, 0.108, f));
      uWaterAbyss.value.setRGB(lerp(0.002, 0.014, f), lerp(0.008, 0.032, f), lerp(0.022, 0.06, f));
      sunLight.color.setRGB(0.56, 0.76, 0.96);
      sunLight.intensity = 0.46 + f * 1.9;
      hemi.color.setRGB(0.28, 0.48, 0.64);
      hemi.groundColor.setRGB(0.09, 0.16, 0.2);
      hemi.intensity = 0.58 + f * 0.85;
      scene.environmentIntensity = 0.26 + f * 0.2;
    }
    skyRig.update(s, frozen ? 0 : dt, dayMix, twilightMix, swell);
    uCoralDusk.value = twilightMix;
    renderPipe.setDread(swell);

    if (flareLeft > 0) {
      flareLeft = Math.max(0, flareLeft - dt);
      uLampPower.value = 1 + 1.25 * Math.sin((flareLeft / 1.8) * Math.PI);
    } else {
      const flicker = 0.92 + 0.05 * Math.sin(s * 7.1) + 0.03 * Math.sin(s * 17.3);
      uLampPower.value = flicker + Math.min(0.25, holdCount * 0.04);
    }

    let boat = bayWorld.boatEntity.get(BoatTrait)!;
    const lSegs = testSail || dockMode ? [] : leviathanPose(s, swell, leviathanSegCount);
    const proximity = testSail || dockMode ? 999 : Math.hypot(boat.x - lSegs[0].x, boat.z - lSegs[0].z);
    const breach = testSail || dockMode ? 0 : Math.max(0, Math.min(1, (12 - proximity) / 5));
    if (dockMode) {
      // Gently bob & yaw the moored trawler beside the wharf bollard without drifting away.
      boat = {
        ...boat,
        x: DOCK_BOAT_POSE.x + Math.sin(s * 0.42) * 0.035,
        z: DOCK_BOAT_POSE.z + Math.cos(s * 0.31) * 0.03,
        yaw: DOCK_BOAT_POSE.yaw + Math.sin(s * 0.55) * 0.025,
        roll: Math.sin(s * 1.15) * (0.045 + swell * 0.04),
        pitch: Math.cos(s * 0.88) * (0.025 + swell * 0.025),
        vx: 0,
        vz: 0,
        speed: 0,
      };
      bayWorld.boatEntity.set(BoatTrait, boat);
    } else if (!frozen && dt > 0) {
      accum += dt;
      let steps = 0;
      const fields = arch ? [arch.collision, surfacedBody(lSegs, s, breach)] : [];
      while (accum >= FIXED_DT && steps < 3) {
        simTime += FIXED_DT;
        boat = stepBayWorld(bayWorld, FIXED_DT, simTime, fields, testSail, precisionBrake);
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
    if (opts.reelPilot) reelWindowSpill.intensity = (1 - dayMix) * 1.25;
    if (reelRotor && reelCrank) {
      const feel = lineFeel;
      reelRotor.rotation.z = reelRotorRest - (feel?.progress ?? 0) * Math.PI * 12;
      reelCrank.rotation.z =
        reelCrankRest - (feel?.effort ?? 0) * 1.45 + Math.sin(s * 8) * (feel?.pull ?? 0) * 0.035;
    }
    if (opts.reelPilot) boatGroup.updateMatrixWorld(true);
    uBoatPos.value.set(boat.x, boat.z);
    uBoatHeading.value.set(Math.cos(boat.yaw), Math.sin(boat.yaw));
    dockWharf?.update(
      s,
      frozen ? 0 : dt,
      boat.x,
      boatY,
      boat.z,
      boat.yaw,
      dayMix,
      uLampPower.value,
      frozen,
      dockFlash,
    );

    // Quantized boat-following ocean grid snap & compute passes
    oceanRig.snapToBoat(boat.x, boat.z);
    if (testSail) abyssFloor.position.set(boat.x, -3.8, boat.z);

    if (!frozen && !dockMode) {
      if (measuring?.off !== 'sea') wakeSonar.update(renderer, boat, sonar, dt);
      if (!testSail) boids.update(renderer, boat.x, boat.z, sonar, s, dt);
    }

    lanternPivot.rotation.z = Math.sin(s * 2.4) * 0.08 + boat.bank * 0.4;
    lanternLight.position.set(boat.x, boatY + 0.9, boat.z);
    lanternLight.color.copy(uLampColor.value);
    const boatHoverBoost = dockMode && dockHoverStation === 'boat' ? 2.1 : 1.0;
    lanternLight.intensity =
      3.2 * uLampPower.value * boatHoverBoost * Math.max(swell * 0.65, 1 - dayMix * 0.86);

    // Keep directional shadow frustum centered near the boat so shadows stay crisp across the 52u cove
    sunLight.target.position.set(boat.x, 0, boat.z);
    sunLight.position.set(
      boat.x - 10 + dayMix * 20,
      6 + Math.sin(clamp01(dayMix) * Math.PI) * 12,
      boat.z + 10 - dayMix * 3,
    );

    if (arch) {
      // Lighthouse sweep rotation & independent Two-Town building window glows (#450 W5, #537)
      const lhPulse = harbourLitState.urgent ? 1.5 + 0.45 * Math.sin(s * 3.4) : 1.35;
      arch.lighthouseBeamPivot.rotation.y = s * (harbourLitState.lighthouse ? 0.92 : 0.65);
      // Sweeps across the sky to the tower's right, where the bay cameras can always see it.
      arch.watchBeamPivot.rotation.y = 0.35 * Math.sin(s * 0.3) + 0.4;
      arch.wheel.rotation.z = -s * 0.19;
      arch.setBuildingGlow({
        lighthouse: harbourLitState.lighthouse ? lhPulse : 0.65,
        signal: harbourLitState.signal ? 1.35 : 0.55,
        boathouse: harbourLitState.boathouse ? 1.45 : 0.38,
        office: harbourLitState.office ? 1.48 : 0.36,
        sentCount,
        repliedCount,
      });
    }

    if (!testSail && !dockMode) {
      marsh?.update(s, dayMix);
      uMarshDrift.value = s * 0.18;
      townBoats?.update(s, swell);

      // Articulated abyssal Leviathan patrol + eerie sonar silhouette response

      if (proximity < 7) sight('leviathan');
      if (boat.z >= 37 && Math.abs(boat.x) < 16) sight('breakers');
      // A single gilded fish joins the school only during twilight.
      gilded.visible = phase > 0.72;
      const arc = s * 1.15;
      gilded.position.set(
        SHOAL.x + Math.cos(arc) * 2.6,
        0.12 + 0.65 * Math.max(0, Math.sin(arc * 3)),
        SHOAL.z - 1.5 + Math.sin(arc) * 1.25,
      );
      gilded.rotation.y = Math.atan2(-1.25 * Math.cos(arc), -2.6 * Math.sin(arc));
      if (Math.hypot(boat.x - SHOAL.x, boat.z - SHOAL.z) < 4) {
        sight('silver');
        if (gilded.visible) sight('gold');
      }
      for (let i = 0; i < school.count; i++) {
        const phase = s * 0.95 + i * 0.41;
        const radius = 1.5 + (i % 4) * 0.32;
        const leap = Math.max(0, Math.sin(phase * 3 + i * 1.4));
        fishMatrix.makeRotationY(-phase - Math.PI / 2);
        fishMatrix.setPosition(Math.cos(phase) * radius, leap * 0.58 - 0.13, Math.sin(phase) * radius);
        school.setMatrixAt(i, fishMatrix);
      }
      school.instanceMatrix.needsUpdate = true;
      const lDist = sonar.active ? Math.hypot(lSegs[0].x - sonar.originX, lSegs[0].z - sonar.originZ) : 99;
      const lPulse = sonar.active
        ? Math.max(0, 1 - Math.abs(lDist - sonar.radius) / 2.2) * sonar.intensity
        : 0;
      uLeviathanGlow.value.setRGB(
        lPulse * 0.14,
        lPulse * 0.56 + breach * 0.024,
        lPulse * 0.52 + breach * 0.034,
      );

      for (let i = 0; i < lSegs.length; i++) {
        const seg = lSegs[i];
        const mesh = leviathanSegs[i];
        mesh.position.set(seg.x, breachHeight(seg, i, s, breach), seg.z);
        mesh.rotation.y = seg.yaw;
        mesh.scale.set(seg.radius * 3.25, seg.radius * 1.2, seg.radius * 1.55);
        mesh.visible = true;
      }
    } else if (dockMode) {
      marsh?.update(s, dayMix);
      uMarshDrift.value = s * 0.18;
      townBoats?.update(s, swell);
    } else {
      testSailBuoys?.update(s, swell);
    }

    // Bobbing buoys + circling underwater fish shoals
    let activeCastBuoy: BuoyVisual | null = null;
    for (const slot of buoyPool) {
      if (!slot.data) continue;
      const feel = slot.data.id === castBuoyId ? lineFeel : null;
      let bx = slot.data.x,
        bz = slot.data.z;
      if (feel && !opts.reelPilot) {
        const dx = boat.x - bx,
          dz = boat.z - bz,
          dist = Math.max(0.1, Math.hypot(dx, dz));
        const advance = feel.progress * Math.max(0, dist - 0.65);
        bx += (dx / dist) * advance + (dz / dist) * Math.sin(s * 7) * feel.pull * 0.11;
        bz += (dz / dist) * advance - (dx / dist) * Math.sin(s * 7) * feel.pull * 0.11;
      }
      const by = waveHeight(bx, bz, s, swell);
      slot.group.position.set(bx, by - (feel && !opts.reelPilot ? feel.pull * 0.1 : 0), bz);
      // The static spot-cue plane cuts visibly through waves when tugged
      // below water. During tending the actual dipping buoy and moving line
      // replace that locator; normal spot cues remain untouched.
      slot.cue.visible = !feel;
      slot.group.rotation.z = Math.sin(s * 1.8 + slot.data.slotIndex) * 0.09;
      // a slow-blinking beacon light
      const blink = Math.max(0, Math.sin(s * 1.4 + slot.data.slotIndex * 2.1));
      // the glass swells a little under its hood; the bare fallback light can swell further
      if (fittings) slot.beacon.scale.set(0.8 + 0.35 * blink, 1, 0.8 + 0.35 * blink);
      else slot.beacon.scale.setScalar(0.65 + 0.7 * blink);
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
      const tipWorld =
        opts.reelPilot && reelExit
          ? reelExit.getWorldPosition(new Vector3())
          : rodTipLocal.clone().applyMatrix4(boatGroup.matrixWorld);
      let endX = lineFeel ? activeCastBuoy.group.position.x : activeCastBuoy.data.x;
      let endZ = lineFeel ? activeCastBuoy.group.position.z : activeCastBuoy.data.z;
      let endY = waveHeight(endX, endZ, s, swell) + 0.14;
      if (opts.reelPilot && reelExit) {
        // Fish at the line; the navigation buoy stays where it was.
        const dx = boat.x - endX,
          dz = boat.z - endZ,
          dist = Math.max(0.1, Math.hypot(dx, dz));
        const hookedDistance = Math.min(1.45, dist);
        const advance =
          dist - hookedDistance + (lineFeel?.progress ?? 0) * Math.max(0, hookedDistance - 0.65);
        endX += (dx / dist) * advance + (dz / dist) * Math.sin(s * 6) * (lineFeel?.pull ?? 0) * 0.06;
        endZ += (dz / dist) * advance - (dx / dist) * Math.sin(s * 6) * (lineFeel?.pull ?? 0) * 0.06;
        const h = waveHeight(endX, endZ, s, swell) - (lineFeel?.pull ?? 0) * 0.03;
        reelFloat.position.set(endX, h, endZ);
        reelFloat.rotation.z = Math.sin(s * 8) * (lineFeel?.pull ?? 0) * 0.28;
        reelFloat.visible = true;
        endY = h + 0.086;
      }
      // The hand reel is a separate physical tool from the existing net
      // derrick. Its outward guide sends the line clear of the gunwale.
      const arr = (castLineGeo.getAttribute('position') as BufferAttribute).array as Float32Array;
      for (let i = 0; i < 12; i++) {
        const u = i / 11;
        const arc = Math.sin(u * Math.PI) * (lineFeel ? 0.36 * (1 - lineFeel.tension) : 0.42);
        arr[i * 3] = lerp(tipWorld.x, endX, u);
        arr[i * 3 + 1] = lerp(tipWorld.y, endY, u) + arc;
        arr[i * 3 + 2] = lerp(tipWorld.z, endZ, u);
      }
      castLineGeo.getAttribute('position').needsUpdate = true;
      if (lineFeel) {
        castLineGeo.computeBoundingSphere();
        const tick = Math.floor(s * 10);
        if (tick !== lineProbeTick) {
          lineProbeTick = tick;
          renderer.domElement.setAttribute(
            'data-line-probe',
            JSON.stringify({
              id: activeCastBuoy.data.id,
              visible: castLine.visible,
              distance: Math.hypot(tipWorld.x - endX, tipWorld.z - endZ),
              arc: 0.36 * (1 - lineFeel.tension),
              progress: lineFeel.progress,
            }),
          );
        }
      }
    } else {
      castLine.visible = false;
      reelFloat.visible = false;
      if (lineProbeTick !== -1) {
        renderer.domElement.removeAttribute('data-line-probe');
        lineProbeTick = -1;
      }
    }

    // Camera rig + Sky dome tracking
    const targetLeanMix = dockLeanStation ? 1 : 0;
    if (dockMode) {
      dockLeanMix += (targetLeanMix - dockLeanMix) * (frozen || dt <= 0 ? 1 : Math.min(1, dt * 6));
    }
    const pose = dockMode
      ? computeDockCameraPose(dockPanYaw, width / Math.max(1, height), dockLeanStation, dockLeanMix)
      : (() => {
          const rawPose = computeCameraPose(
            boat.x,
            boat.z,
            orbitYaw,
            orbitPitch,
            width / Math.max(1, height),
            activeCamDistScale,
            testSail,
          );
          if (!arch) return rawPose;
          const cleared = clearCamera(
            rawPose,
            boat,
            arch.skyline,
            // A still frame has no next one to ease into, so it lands on the target.
            dt > 0 ? cameraClear : null,
            dt,
          );
          cameraClear = cleared.state;
          return cleared.pose;
        })();
    const focusTarget = opts.reelPilot && reelGrip && activeCastBuoy?.data ? 1 : 0;
    reelFocus += (focusTarget - reelFocus) * (frozen || dt <= 0 ? 1 : 1 - Math.exp(-dt * 4.8));
    if (reelFocus > 0.002 && reelGrip && activeCastBuoy?.data) {
      const grip = reelGrip.getWorldPosition(new Vector3());
      const buoy = reelFloat.visible ? reelFloat.position.clone() : activeCastBuoy.group.position.clone();
      // Compose the stern work area instead of chasing the buoy across the
      // frame: the hand reel, existing derrick and close water stay together.
      const focus = new Vector3(
        ...(opts.coherentPilot ? ([-0.18, 0.31, 0.68] as const) : ([-0.55, 0.28, 0.78] as const)),
      ).applyMatrix4(boatGroup.matrixWorld);
      const eye = new Vector3(
        ...(opts.coherentPilot ? ([-0.43, 2.62, 4.17] as const) : ([-0.38, 1.92, 3.05] as const)),
      ).applyMatrix4(boatGroup.matrixWorld);
      reelLastEye = eye;
      reelLastTarget = focus;
      renderer.domElement.setAttribute(
        'data-reel-camera',
        JSON.stringify({
          buoy: boatGroup.worldToLocal(buoy.clone()).toArray(),
          grip: boatGroup.worldToLocal(grip.clone()).toArray(),
          eye: boatGroup.worldToLocal(eye.clone()).toArray(),
        }),
      );
    }
    if (reelFocus > 0.002 && reelLastEye && reelLastTarget) {
      const eye = reelLastEye,
        focus = reelLastTarget;
      pose.eyeX = lerp(pose.eyeX, eye.x, reelFocus);
      pose.eyeY = lerp(pose.eyeY, eye.y, reelFocus);
      pose.eyeZ = lerp(pose.eyeZ, eye.z, reelFocus);
      pose.targetX = lerp(pose.targetX, focus.x, reelFocus);
      pose.targetY = lerp(pose.targetY, focus.y, reelFocus);
      pose.targetZ = lerp(pose.targetZ, focus.z, reelFocus);
      pose.fov = lerp(
        pose.fov,
        opts.coherentPilot && host.clientWidth / host.clientHeight < 0.8 ? 58 : 48,
        reelFocus,
      );
    }
    camera.fov = pose.fov;
    camera.position.set(pose.eyeX, pose.eyeY, pose.eyeZ);
    camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);
    if (arch) {
      const hidden = boatHiddenShare({ x: pose.eyeX, y: pose.eyeY, z: pose.eyeZ }, boat, arch.skyline);
      const targetGhost = dockMode ? 0 : ghostOpacity(hidden);
      ghostLevel = dt > 0 ? ghostLevel + (targetGhost - ghostLevel) * (1 - Math.exp(-dt * 8)) : targetGhost;
      glbTrawler?.setGhost(ghostLevel);
      lamps.aim(camera.position.x, camera.position.z, dayMix, s);
      const toX = CORAL_CENTRE.x - camera.position.x;
      const toZ = CORAL_CENTRE.z - camera.position.z;
      const toLen = Math.hypot(toX, toZ) || 1;
      const arrived = coralReach(boat.x, boat.z, CORAL_SKY);
      uCoralSky.value.set(toX / toLen, toZ / toLen, twilightMix * arrived);
      uCoralArrive.value = twilightMix * (CORAL_FROM_AFAR + (1 - CORAL_FROM_AFAR) * arrived);
      seaLife?.update(
        s,
        swell,
        camera.position,
        Math.atan2(camera.position.x - pose.targetX, camera.position.z - pose.targetZ),
      );
      arch.updateLandmarks(pose.eyeX, pose.eyeY, pose.eyeZ);
      arch.updatePlumes(s, swell, camera.quaternion);
      arch.updateLod(camera.position);
    } else {
      uCoralSky.value.set(0, 0, 0);
      uCoralArrive.value = 0;
    }
    glbTrawler?.update(s, swell, camera.quaternion);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    skyRig.skyDome.position.set(pose.targetX, 0, pose.targetZ);
    skyRig.stars.position.set(pose.targetX, 0, pose.targetZ);

    renderPipe.render();

    const drawCalls = renderer.info?.render?.drawCalls ?? 0;
    // Look-dev captures read this to compare draw calls between builds (lookdev-snap.mjs).
    if (lookdev) {
      document.documentElement.dataset.drawCalls = String(drawCalls);
      document.documentElement.dataset.triangles = String(renderer.info?.render?.triangles ?? 0);
    }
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
      let testSailSpots: Record<string, TestSailScreenSpot> | undefined;
      if (testSail && testSailBuoys) {
        testSailSpots = {};
        for (const m of TEST_SAIL_MARKERS) {
          const wy = waveHeight(m.x, m.z, s, swell) + testSailBuoys.labelHeight;
          projVec.set(m.x, wy, m.z).project(camera);
          const inFront = projVec.z >= -1 && projVec.z <= 1;
          const ndcX = inFront ? projVec.x : -projVec.x;
          const ndcY = inFront ? projVec.y : -projVec.y;
          const sx = (ndcX * 0.5 + 0.5) * width;
          const sy = (0.5 - ndcY * 0.5) * height;
          const onScreen = inFront && Math.abs(projVec.x) <= 0.96 && Math.abs(projVec.y) <= 0.96;
          testSailSpots[m.id] = { x: sx, y: sy, inFront, onScreen, ndcX, ndcY };
        }
      }
      let dockStationsOut:
        | Partial<Record<DockStationId, { x: number; y: number; visible: boolean }>>
        | undefined;
      if (dockMode) {
        dockStationsOut = {};
        for (const st of DOCK_STATIONS) {
          const sx = st.id === 'boat' ? boat.x : st.anchor[0];
          const sy = st.id === 'boat' ? boatY + 0.95 : st.anchor[1];
          const sz = st.id === 'boat' ? boat.z : st.anchor[2];
          const sp = projectSpot(sx, sy, sz);
          dockStationsOut[st.id] = {
            x: sp.x,
            y: sp.y,
            visible: sp.visible && sp.x >= -10 && sp.x <= width + 10 && sp.y >= -10 && sp.y <= height + 10,
          };
        }
      }
      opts.onHudUpdate({
        cabin: projectSpot(boat.x, boatY + 0.5, boat.z),
        settingsTown: projectSpot(SETTINGS_TOWN.x + 1.8, 1.5, SETTINGS_TOWN.z + 1.5),
        contentTown: projectSpot(CONTENT_TOWN.x - 1.8, 1.5, CONTENT_TOWN.z + 1.5),
        openWater: projectSpot(OPEN_WATER_ANCHOR.x, 0.25, OPEN_WATER_ANCHOR.z),
        buoys: buoysOut,
        bottles: bottlesOut,
        ...(dockStationsOut ? { dockStations: dockStationsOut } : {}),
        ...(testSailSpots ? { testSail: testSailSpots } : {}),
      });
    }

    if (!shown) {
      shown = true;
      opts.onShown();
    }
  };
  drawReady = true;

  if (lookdev?.scale) renderer.setPixelRatio(lookdev.scale);
  resize(host.clientWidth, host.clientHeight);

  let frames = 0;
  let since = performance.now();

  // `?lookdev=<preset>&live=1` times the real loop on a device: it skips a warm-up, collects frame
  // times for a few seconds, then POSTs the summary to the page's own origin (`/__perf`), where a
  // local capture server listens. Without a listener the POST just fails and nothing else changes.
  const perf = (() => {
    const WARM = 90;
    const KEEP = 360;
    const samples: number[] = [];
    let seen = 0;
    let done = false;
    return {
      sample(ms: number) {
        if (done || ms <= 0) return;
        if (++seen <= WARM) return;
        samples.push(ms);
        if (samples.length < KEEP) return;
        done = true;
        const sorted = [...samples].sort((a, b) => a - b);
        const sum = samples.reduce((a, b) => a + b, 0);
        const info = renderer.info?.render;
        const report = {
          preset: lookdev?.preset.id ?? '',
          dayMix: lookdev?.preset.dayMix ?? 0,
          swell: lookdev?.preset.swell ?? 0,
          backend,
          frames: samples.length,
          avgMs: sum / samples.length,
          p95Ms: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
          worstMs: sorted[sorted.length - 1] ?? 0,
          dpr: lookdev?.scale ?? drs.currentDpr,
          drawCalls: info?.drawCalls ?? 0,
          triangles: info?.triangles ?? 0,
          viewport: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
        };
        document.documentElement.dataset.perf = JSON.stringify(report);
        // Report first, then move this same tab to the next queued preset (`queue=b,c`).
        const next = nextQueueSearch(window.location.search);
        void fetch('/__perf', { method: 'POST', body: JSON.stringify(report) })
          .catch(() => {})
          .then(() => {
            if (next) window.location.replace(`${window.location.pathname}${next}`);
          });
      },
    };
  })();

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

  // Demo build only: `?drsstep` steps the render scale once a second, to film what a step shows.
  let stepAt = 0;
  let stepDpr = 2;
  const stepTest =
    import.meta.env.VITE_DEMO_MODE === 'true' && new URLSearchParams(window.location.search).has('drsstep')
      ? () => {
          if (performance.now() - stepAt < 1000) return null;
          stepAt = performance.now();
          stepDpr = stepDpr === 2 ? 1.25 : 2;
          return stepDpr;
        }
      : null;

  let workbenchCovered = false;
  if (frozen) {
    draw(frozenTime, 0);
  } else {
    booted.startLoop((nowMs: number) => {
      timer.update(nowMs);
      if (workbenchCovered) return;
      const rawDt = timer.getDelta();
      const rawMs = rawDt * 1000;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      if (skipDrsFrames > 0) {
        skipDrsFrames--;
      } else if (rawMs > 0) {
        lastFrameMs = lastFrameMs * 0.85 + Math.min(100, rawMs) * 0.15;
        // A speed test holds one render scale, or its rows could not be compared.
        const nextDpr = lookdev?.scale || measuring ? null : stepTest ? stepTest() : drs.recordFrame(rawMs);
        if (nextDpr !== null) {
          renderer.setPixelRatio(nextDpr);
          renderer.setSize(width, height, true);
        }
      }

      draw(timer.getElapsed(), dt);
      if (lookdev?.live) perf.sample(rawMs);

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
    setWorkbenchCovered: (covered) => {
      workbenchCovered = covered;
      if (!covered) {
        skipDrsFrames = 3;
        frames = 0;
        since = performance.now();
      }
    },
    setLamp: (rgb) => {
      uLampColor.value.setRGB(rgb[0], rgb[1], rgb[2]);
      redraw();
    },
    setSolar: (d, sw, st = false) => {
      baseDayMix = clamp01(d);
      baseSwell = clamp01(sw);
      baseStarry = st;
      if (frozen) {
        dayMix = overrideDayMix ?? baseDayMix;
        swell = overrideSwell ?? baseSwell;
        redraw();
      }
    },
    setSolarOverride: (d, sw) => {
      overrideDayMix = d === null ? null : clamp01(d);
      overrideSwell = sw === null ? null : clamp01(sw);
      if (frozen) {
        dayMix = overrideDayMix ?? baseDayMix;
        swell = overrideSwell ?? baseSwell;
        redraw();
      }
    },
    setTuning: (nextTuning) => {
      activeTuning = nextTuning;
      bayWorld.boatEntity.set(TuningTrait, nextTuning);
      redraw();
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
      activeCamDistScale = resolveLookdevCamDistScale(preset.camDistScale);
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
      if (arch) {
        arch.dockMilestone.visible = sent >= 1;
        arch.dockPennant.visible = sent >= 3 || replied >= 1;
      }
      pennant.visible = sent >= 1;
      redraw();
    },
    setHarbourState: (lit) => {
      harbourLitState = lit;
      redraw();
    },
    setBuoys: (buoys) => {
      applyBuoys(buoys);
      redraw();
    },
    setBottles: (bottles) => {
      applyBottles(bottles);
      redraw();
    },
    setJoystick: (next) => {
      if (next.active) precisionBrake = false;
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (!cur) return;
      bayWorld.boatEntity.set(InputTrait, {
        ...cur,
        joy: next,
        autoTarget: next.active ? null : cur.autoTarget,
      });
    },
    setAutoTarget: (t) => {
      if (t !== null) precisionBrake = false;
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
        redraw();
      }
    },
    setBoatPosition: (x, z, yaw) => {
      const cur = bayWorld.boatEntity.get(BoatTrait);
      if (!cur) return;
      const snapped = {
        ...cur,
        x,
        z,
        yaw: yaw ?? cur.yaw,
        vx: 0,
        vz: 0,
        speed: 0,
        bank: 0,
        returning: false,
      };
      bayWorld.boatEntity.set(BoatTrait, snapped);
      const curInput = bayWorld.boatEntity.get(InputTrait);
      if (curInput) bayWorld.boatEntity.set(InputTrait, { ...curInput, autoTarget: null });
      opts.onBoatUpdate?.(snapped);
      oceanRig.snapToBoat(x, z);
      if (testSail) abyssFloor.position.set(x, -3.8, z);
      redraw();
    },
    setTestSailTarget: (id) => {
      testSailBuoys?.setTarget(id);
      redraw();
    },
    faceDirection: (south) => {
      orbitYaw = south ? Math.PI : 0;
      orbitPitch = 0.18;
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (cur) bayWorld.boatEntity.set(InputTrait, { ...cur, camYaw: orbitYaw });
      redraw();
    },
    setOrbit: (yd, pd) => {
      orbitYaw = (orbitYaw + yd) % (2 * Math.PI);
      orbitPitch = Math.max(0.16, Math.min(0.75, orbitPitch + pd));
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (cur) bayWorld.boatEntity.set(InputTrait, { ...cur, camYaw: orbitYaw });
      redraw();
    },
    setDockPan: (yawDelta) => {
      if (!dockMode) return;
      dockPanYaw = clampDockPan(dockPanYaw + yawDelta);
      redraw();
    },
    setDockLean: (station) => {
      if (!dockMode) return;
      dockLeanStation = station;
      if (frozen) dockLeanMix = station ? 1 : 0;
      redraw();
    },
    setDockHover: (station) => {
      if (!dockMode) return;
      dockHoverStation = station;
      dockWharf?.setHover(station);
      redraw();
    },
    setDockCounts: (counts) => {
      if (!dockMode) return;
      dockWharf?.setCounts(counts);
      redraw();
    },
    setZoom: (camDistScale) => {
      const next = clampCamDistScale(camDistScale);
      if (next === activeCamDistScale) return;
      activeCamDistScale = next;
      redraw();
    },
    zoomBy: (factor) => {
      const next = zoomScaleByFactor(activeCamDistScale, factor);
      if (next === activeCamDistScale) return;
      activeCamDistScale = next;
      redraw();
    },
    zoomByWheel: (deltaY) => {
      const next = zoomScaleByWheel(activeCamDistScale, deltaY);
      if (next === activeCamDistScale) return;
      activeCamDistScale = next;
      redraw();
    },
    getZoom: () => activeCamDistScale,
    setPrecisionBrake: () => {
      const cur = bayWorld.boatEntity.get(InputTrait);
      if (!cur) return;
      precisionBrake = true;
      bayWorld.boatEntity.set(InputTrait, { ...cur, joy: { active: false, dx: 0, dy: 0 }, autoTarget: null });
    },
    reelReady: () => !!reelRoot && reelFocus > 0.86 && castBuoyId !== null,
    reelStatus: () => reelAssetStatus,
    reelGripSpot: gripScreen,
    reelHitTest: (x, y) => {
      if (!reelCrank || !reelGrip || reelFocus < 0.86) return false;
      const rect = renderer.domElement.getBoundingClientRect();
      const cast = (sx: number, sy: number) => {
        reelNdc.set(((sx - rect.left) / rect.width) * 2 - 1, (-(sy - rect.top) / rect.height) * 2 + 1);
        reelRay.setFromCamera(reelNdc, camera);
        const hit = reelRay.intersectObject(boatGroup, true).find(({ object }) => {
          let node: Object3D | null = object;
          while (node) {
            if (!node.visible) return false;
            node = node.parent;
          }
          if (object instanceof Mesh) {
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            if (materials.every((m) => m.transparent || !m.colorWrite)) return false;
          }
          return true;
        });
        let node = hit?.object ?? null;
        while (node) {
          if (node === reelCrank) return true;
          node = node.parent;
        }
        return false;
      };
      if (cast(x, y)) {
        renderer.domElement.setAttribute('data-reel-hit', 'mesh');
        return true;
      }
      const spot = gripScreen();
      const accessible = !!spot?.visible && Math.hypot(x - spot.x, y - spot.y) <= 22 && cast(spot.x, spot.y);
      renderer.domElement.setAttribute('data-reel-hit', accessible ? 'grip-tolerance' : 'none');
      return accessible;
    },
    setLineFeel: (feel) => {
      lineFeel = feel;
    },
    setCastLine: (id) => {
      castBuoyId = id;
      if (!id) lineFeel = null;
      redraw();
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
    setMeasure: (run) => {
      const wasFull = measuring?.fullScale ?? false;
      measuring = run;
      switches.apply(run?.off ?? null);
      if ((run?.fullScale ?? false) !== wasFull) {
        renderer.setPixelRatio(run?.fullScale ? window.devicePixelRatio : (lookdev?.scale ?? drs.currentDpr));
        renderer.setSize(width, height, true);
      }
      // Rebuilding shaders hitches a few frames; do not let that cost render scale afterwards.
      skipDrsFrames = 90;
      redraw();
    },
    measureSupports: (off) => switches.supports(off),
    measureContext: () =>
      `${backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'} · render scale ${renderer.getPixelRatio().toFixed(2)} · ` +
      `${width}x${height} at ${window.devicePixelRatio}x`,
    dispose: () => {
      sceneDisposed = true;
      if (reelWatchdog !== null) {
        window.clearTimeout(reelWatchdog);
        reelWatchdog = null;
      }
      if (opts.reelPilot) disposeReel(reelRoot);
      reelRoot = null;
      switches.dispose();
      drawReady = false;
      if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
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
      seaProps?.dispose();
      seaLife?.dispose();
      marsh?.dispose();
      townBoats?.dispose();
      dockWharf?.dispose();
      testSailBuoys?.dispose();
      arch?.disposeLandmarks();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
