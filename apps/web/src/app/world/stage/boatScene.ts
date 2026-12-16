/**
 * Living Stylized 3D Bay (`ADR-048`, #526), drawn with `three/webgpu` (`WebGPURenderer` with
 * automatic `WebGL 2` fallback) and TSL node shaders. Loaded lazily via `import()` from
 * `Stage.tsx` only so three.js stays in its own lazy chunk (`<= 420 KB` gzip).
 *
 * Replaces W2's 5 sliced 2D PNG planes with pure procedural sculpted geometry: curved trawler hull,
 * Harbour headland/docks/boathouse/lighthouse with rotating volumetric beam, `>= 48x48` TSL Gerstner
 * ocean with depth absorption & contact foam, orbiting fish schools, deep articulated leviathan,
 * wake foam ripples, and continuous solar day-to-night + dive-below camera.
 */

import {
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  length,
  mix,
  normalize,
  normalLocal,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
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
  Points,
  PointsNodeMaterial,
  RingGeometry,
  Scene,
  Shape,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import {
  type BayBuoy,
  BELOW_ANCHOR,
  type BoatState,
  computeCameraPose,
  createBoatState,
  DEFAULT_ORBIT,
  HARBOUR,
  type JoystickInput,
  leviathanPose,
  stepBoat,
  WAVE_COMPONENTS,
  waveHeight,
} from './bay';

export type Backend = 'webgpu' | 'webgl2';

export type HudScreenSpots = {
  cabin: { x: number; y: number; visible: boolean };
  harbour: { x: number; y: number; visible: boolean };
  below: { x: number; y: number; visible: boolean };
  openWater: { x: number; y: number; visible: boolean };
  buoys: Record<string, { x: number; y: number; visible: boolean }>;
};

export type SceneOptions = {
  /** Reduce Motion: draw one static pose at t=0, redrawing only on resize/state changes. */
  still: boolean;
  /** Force WebGL 2 fallback for phone fallback verification (`?renderer=webgl`). */
  forceWebGL: boolean;
  /** Initial warm lamp RGB (0..1). */
  lamp?: readonly [number, number, number];
  /** Initial solar progression (0 = deep night, 1 = crisp sea-glass day). */
  dayMix?: number;
  /** Initial weather swell (0 = calm, 1 = overdue follow-up swell). */
  swell?: number;
  /** Cozy milestone count from sent applications (`tracker`). */
  sentCount?: number;
  /** Kept-in-logbook count warming cabin window. */
  holdCount?: number;
  /** Active floating buoys in the bay. */
  buoys?: readonly BayBuoy[];
  onShown: () => void;
  onLost: () => void;
  onFps?: (fps: number) => void;
  onHudUpdate?: (spots: HudScreenSpots) => void;
  onBoatUpdate?: (boat: BoatState) => void;
};

export type BoatScene = {
  backend: Backend;
  resize: (width: number, height: number) => void;
  setLamp: (rgb: readonly [number, number, number]) => void;
  setSolar: (dayMix: number, swell: number) => void;
  setMilestones: (holdCount: number, sentCount: number) => void;
  setBuoys: (buoys: readonly BayBuoy[]) => void;
  setJoystick: (joy: JoystickInput) => void;
  setAutoTarget: (target: { x: number; z: number } | null) => void;
  setOrbit: (yawDelta: number, pitchDelta: number) => void;
  setBelow: (below: boolean) => void;
  setCastLine: (buoyId: string | null) => void;
  flare: () => void;
  dispose: () => void;
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Sculpted flared wooden trawler hull mesh (`BufferGeometry` multi-station loft). */
function buildHullGeometry(): BufferGeometry {
  // Stations from stern (-0.72) to sharp flared bow (+0.85), each [zCenterOffset=xAlongBoat, halfBeam, keelY, gunwaleY]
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
    // Port side
    const k0p: [number, number, number] = [s0.x, s0.keelY, -s0.halfW * 0.45];
    const k1p: [number, number, number] = [s1.x, s1.keelY, -s1.halfW * 0.45];
    const r0p: [number, number, number] = [s0.x, s0.railY, -s0.halfW];
    const r1p: [number, number, number] = [s1.x, s1.railY, -s1.halfW];
    pushTri(k0p, k1p, r1p);
    pushTri(k0p, r1p, r0p);
    // Starboard side
    const k0s: [number, number, number] = [s0.x, s0.keelY, s0.halfW * 0.45];
    const k1s: [number, number, number] = [s1.x, s1.keelY, s1.halfW * 0.45];
    const r0s: [number, number, number] = [s0.x, s0.railY, s0.halfW];
    const r1s: [number, number, number] = [s1.x, s1.railY, s1.halfW];
    pushTri(k0s, r1s, k1s);
    pushTri(k0s, r0s, r1s);
    // Deck surface
    pushTri(r0p, r1p, r1s);
    pushTri(r0p, r1s, r0s);
    // Keel bottom
    pushTri(k0p, k0s, k1s);
    pushTri(k0p, k1s, k1p);
  }
  // Transom stern cap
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

/** Tapered lighthouse stone shaft (`LatheGeometry`). */
function buildLighthouseGeometry(): BufferGeometry {
  const pts = [
    new Vector2(0.42, 0),
    new Vector2(0.36, 0.4),
    new Vector2(0.28, 1.4),
    new Vector2(0.23, 2.0),
    new Vector2(0.31, 2.08),
    new Vector2(0.24, 2.16),
  ];
  return new LatheGeometry(pts, 12);
}

/** Beveled timber dock plank deck (`ExtrudeGeometry`). */
function buildDockGeometry(): BufferGeometry {
  const shape = new Shape();
  shape.moveTo(-0.35, -0.95);
  shape.lineTo(0.35, -0.95);
  shape.lineTo(0.35, 0.95);
  shape.lineTo(-0.35, 0.95);
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  return geo;
}

/** Starts the living 3D bay in `host`. Throws if neither WebGPU nor WebGL 2 can run cleanly. */
export async function startBoatScene(host: HTMLElement, opts: SceneOptions): Promise<BoatScene> {
  const renderer = new WebGPURenderer({ antialias: true, alpha: false, forceWebGL: opts.forceWebGL });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

  let lost = false;
  renderer.onDeviceLost = () => {
    lost = true;
    renderer.setAnimationLoop(null);
    opts.onLost();
  };
  await renderer.init();
  const backend: Backend = 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';

  const scene = new Scene();
  const fog = new FogExp2(0x1b3644, 0.02);
  scene.fog = fog;

  const camera = new PerspectiveCamera(44, 1, 0.25, 130);

  // Track resources for clean unmount disposal.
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

  // --- Shared Reactive Uniforms ---
  const initLamp = opts.lamp ?? [0.95, 0.65, 0.24];
  let dayMix = clamp01(opts.dayMix ?? 0);
  let targetDayMix = dayMix;
  let swell = clamp01(opts.swell ?? 0);
  let targetSwell = swell;
  let holdCount = opts.holdCount ?? 0;
  let sentCount = opts.sentCount ?? 0;
  let belowTarget = 0;
  let belowMix = 0;

  const uTime = uniform(0);
  const uSwell = uniform(swell);
  const uDay = uniform(dayMix);
  const uBelow = uniform(0);
  const uLampColor = uniform(new Color(initLamp[0], initLamp[1], initLamp[2]));
  const uLampPower = uniform(1);
  const uBoatPos = uniform(new Vector2(0.3, 1.5));
  const uSkyTop = uniform(new Color(0x15253c));
  const uSkyHor = uniform(new Color(0x28475a));
  const uWaterShallow = uniform(new Color(0x18555c));
  const uWaterDeep = uniform(new Color(0x062028));
  const uStarAlpha = uniform(1 - dayMix);

  // --- 1. Lights ---
  const hemi = new HemisphereLight(0x88b8c8, 0x0a1e26, 0.72);
  scene.add(hemi);
  const sunLight = new DirectionalLight(0xdff1ec, 0.85);
  sunLight.position.set(-8, 14, 10);
  scene.add(sunLight);
  const lanternLight = new PointLight(0xf3a73c, 2.8, 7.5, 1.4);
  scene.add(lanternLight);

  // --- 2. Sky Dome & Twinkling Starfield ---
  const skyDomeGeo = trackGeo(new SphereGeometry(64, 24, 14));
  const skyDomeMat = trackMat(new MeshBasicNodeMaterial());
  skyDomeMat.side = BackSide;
  skyDomeMat.depthWrite = false;
  skyDomeMat.fog = false;
  const skyH = clamp(normalize(positionLocal).y.mul(1.85).add(0.15), 0, 1);
  skyDomeMat.colorNode = mix(uSkyHor, uSkyTop, pow(skyH, float(0.75)));
  const skyDome = new Mesh(skyDomeGeo, skyDomeMat);
  scene.add(skyDome);

  // Crescent moon & stars
  const starCount = 58;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = 0.14 + ((i * 29) % 42) / 100;
    const r = 48;
    starPos[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
    starPos[i * 3 + 1] = Math.sin(phi) * r + 4;
    starPos[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r;
  }
  const starGeo = trackGeo(new BufferGeometry());
  starGeo.setAttribute('position', new BufferAttribute(starPos, 3));
  const starMat = trackMat(new PointsNodeMaterial({ size: 2.2, sizeAttenuation: false, transparent: true }));
  starMat.depthWrite = false;
  starMat.fog = false;
  starMat.colorNode = vec3(0.88, 0.94, 0.92);
  starMat.opacityNode = uStarAlpha.mul(0.8);
  const stars = new Points(starGeo, starMat);
  scene.add(stars);

  // Moon & Daytime Sun disc
  const moonMesh = new Mesh(
    trackGeo(new SphereGeometry(1.4, 14, 12)),
    trackMat(new MeshBasicNodeMaterial({ color: 0xeef3df, fog: false })),
  );
  moonMesh.position.set(-14, 14, -36);
  scene.add(moonMesh);

  // --- 3. Sculpted TSL Ocean (`48x48` Gerstner bay with depth tint, contact foam & lantern pool) ---
  const oceanGeo = trackGeo(new PlaneGeometry(62, 62, 48, 48));
  oceanGeo.rotateX(-Math.PI / 2);

  const oceanMat = trackMat(new MeshBasicNodeMaterial());
  oceanMat.transparent = true;
  oceanMat.depthWrite = false;
  oceanMat.side = DoubleSide;

  const waveScale = float(1).add(uSwell.mul(1.45));
  const px = positionLocal.x;
  const pz = positionLocal.z;
  const w0 = WAVE_COMPONENTS[0];
  const w1 = WAVE_COMPONENTS[1];
  const w2 = WAVE_COMPONENTS[2];

  const p0 = px.mul(w0.kx).add(pz.mul(w0.kz)).add(uTime.mul(w0.speed));
  const p1 = px.mul(w1.kx).add(pz.mul(w1.kz)).add(uTime.mul(w1.speed));
  const p2 = px.mul(w2.kx).add(pz.mul(w2.kz)).add(uTime.mul(w2.speed));

  const wy = sin(p0).mul(w0.amp).add(sin(p1).mul(w1.amp)).add(sin(p2).mul(w2.amp)).mul(waveScale);
  const dhdx = cos(p0)
    .mul(w0.amp * w0.kx)
    .add(cos(p1).mul(w1.amp * w1.kx))
    .add(cos(p2).mul(w2.amp * w2.kx))
    .mul(waveScale);
  const dhdz = cos(p0)
    .mul(w0.amp * w0.kz)
    .add(cos(p1).mul(w1.amp * w1.kz))
    .add(cos(p2).mul(w2.amp * w2.kz))
    .mul(waveScale);

  oceanMat.positionNode = vec3(px, wy, pz);
  oceanMat.normalNode = normalize(vec3(dhdx.negate(), float(1), dhdz.negate()));

  // Fragment ocean shading: shallow-to-deep Beer-Lambert, contact foam, specular glint, lantern pool & paper grain.
  const surfXZ = positionWorld.xz;
  const dHarbour = length(surfXZ.sub(vec2(HARBOUR.x, HARBOUR.z)));
  const dBoat = length(surfXZ.sub(uBoatPos));
  const depthFactor = smoothstep(float(2.4), float(8.5), dHarbour);
  const baseWater = mix(uWaterShallow, uWaterDeep, depthFactor);

  // Shoreline & hull contact foam rings
  const shoreFoam = smoothstep(float(3.35), float(2.45), dHarbour).mul(
    smoothstep(float(-0.02), float(0.06), wy.add(0.03)),
  );
  const hullFoam = smoothstep(float(1.32), float(0.68), dBoat).mul(0.55);
  const foamAmt = clamp(shoreFoam.mul(0.62).add(hullFoam), 0, 0.72);
  const foamColor = vec3(0.82, 0.91, 0.89);

  // Fresnel & moonlight/sunlight specular highlights
  const nW = normalize(normalLocal);
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const fresnel = pow(clamp(float(1).sub(abs(dot(nW, viewDir))), 0, 1), float(3.2)).mul(0.55);
  const specDir = normalize(vec3(-0.32, 0.86, 0.38));
  const halfVec = normalize(specDir.add(viewDir));
  const spec = pow(clamp(dot(nW, halfVec), 0, 1), float(26)).mul(mix(float(0.32), float(0.65), uDay));

  // Warm lantern pool rippling across water facets near the trawler
  const lVec = vec3(uBoatPos.x, float(0.6), uBoatPos.y).sub(positionWorld);
  const lAtten = exp(dot(lVec, lVec).mul(-0.16))
    .mul(uLampPower)
    .mul(float(1).sub(uDay.mul(0.82)));
  const lWrap = clamp(dot(nW, normalize(lVec)).mul(0.65).add(0.35), 0, 1);

  // Lightweight paper stipple grain modulation
  const grain = sin(surfXZ.x.mul(11.3))
    .mul(cos(surfXZ.y.mul(13.7)))
    .mul(0.016);

  const waterLit = mix(baseWater, uSkyHor, fresnel)
    .add(vec3(0.86, 0.93, 0.91).mul(spec))
    .add(uLampColor.mul(lAtten.mul(lWrap).mul(0.72)))
    .add(vec3(grain, grain, grain));

  oceanMat.colorNode = mix(waterLit, foamColor, foamAmt);
  oceanMat.opacityNode = clamp(mix(float(0.78), float(0.36), uBelow).add(foamAmt.mul(0.2)), 0.25, 0.92);

  const ocean = new Mesh(oceanGeo, oceanMat);
  ocean.renderOrder = 2;
  scene.add(ocean);

  // Underwater deep abyss floor plane (`Below / Seabed` backdrop)
  const abyssGeo = trackGeo(new PlaneGeometry(70, 70, 1, 1));
  abyssGeo.rotateX(-Math.PI / 2);
  const abyssMat = trackMat(new MeshBasicNodeMaterial({ color: 0x020f15 }));
  const abyssFloor = new Mesh(abyssGeo, abyssMat);
  abyssFloor.position.y = -3.8;
  scene.add(abyssFloor);

  // --- 4. Sculpted Harbour Headland, Docks, Boathouse & Rotating Lighthouse ---
  const harbourGroup = new Group();
  harbourGroup.position.set(HARBOUR.x, 0, HARBOUR.z);
  scene.add(harbourGroup);

  const cliffMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0x263f4c, roughness: 0.92, metalness: 0.04 }),
  );
  const rockSpecs = [
    { x: 0, z: 0, rTop: 2.0, rBot: 2.9, h: 1.65, rot: 0.2 },
    { x: -1.1, z: 0.7, rTop: 1.15, rBot: 1.9, h: 1.25, rot: 0.8 },
    { x: 1.2, z: -0.7, rTop: 1.05, rBot: 1.7, h: 1.1, rot: 1.4 },
    { x: 0.5, z: 1.4, rTop: 0.85, rBot: 1.4, h: 0.72, rot: 0.5 },
  ];
  for (const rk of rockSpecs) {
    const m = new Mesh(trackGeo(new CylinderGeometry(rk.rTop, rk.rBot, rk.h, 7)), cliffMat);
    m.position.set(rk.x, rk.h * 0.5 - 0.55, rk.z);
    m.rotation.y = rk.rot;
    harbourGroup.add(m);
  }

  // Stylized dark pine silhouettes along the headland ridge
  const pineMat = trackMat(new MeshStandardNodeMaterial({ color: 0x162c30, roughness: 0.9 }));
  for (const [pxx, pzz, ph] of [
    [-1.2, 0.3, 0.85],
    [-0.7, 0.9, 0.7],
    [0.9, -1.0, 0.78],
  ] as const) {
    const tree = new Mesh(trackGeo(new ConeGeometry(0.28, ph, 6)), pineMat);
    tree.position.set(pxx, 0.88 + ph * 0.5 - 0.2, pzz);
    harbourGroup.add(tree);
  }

  // Wooden dock pier stretching seaward toward `(HARBOUR.dockX, HARBOUR.dockZ)`
  const dockMat = trackMat(new MeshStandardNodeMaterial({ color: 0x4b3c2c, roughness: 0.88 }));
  const dockDeck = new Mesh(trackGeo(buildDockGeometry()), dockMat);
  dockDeck.position.set(HARBOUR.dockX - HARBOUR.x - 0.25, 0.16, HARBOUR.dockZ - HARBOUR.z - 0.25);
  dockDeck.rotation.y = -0.68;
  harbourGroup.add(dockDeck);

  // Mooring pilings
  const postGeo = trackGeo(new CylinderGeometry(0.06, 0.07, 0.65, 6));
  for (const [ox, oz] of [
    [-0.35, -0.55],
    [0.35, 0.45],
  ] as const) {
    const post = new Mesh(postGeo, dockMat);
    post.position.set(HARBOUR.dockX - HARBOUR.x + ox, 0.22, HARBOUR.dockZ - HARBOUR.z + oz);
    harbourGroup.add(post);
  }

  // Boathouse cabin near dock + glowing warm window
  const woodHouseMat = trackMat(new MeshStandardNodeMaterial({ color: 0x3b4d58, roughness: 0.85 }));
  const roofMat = trackMat(new MeshStandardNodeMaterial({ color: 0x22323c, roughness: 0.9 }));
  const winMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  winMat.colorNode = uLampColor.mul(mix(float(1.1), float(0.25), uDay));

  const boathouse = new Mesh(trackGeo(new CylinderGeometry(0.48, 0.52, 0.56, 4)), woodHouseMat);
  boathouse.rotation.y = Math.PI / 4 + 0.35;
  boathouse.position.set(1.2, 0.52, 0.9);
  harbourGroup.add(boathouse);
  const bhRoof = new Mesh(trackGeo(new ConeGeometry(0.56, 0.36, 4)), roofMat);
  bhRoof.rotation.y = Math.PI / 4 + 0.35;
  bhRoof.position.set(1.2, 0.98, 0.9);
  harbourGroup.add(bhRoof);
  const bhWin = new Mesh(trackGeo(new PlaneGeometry(0.22, 0.16)), winMat);
  bhWin.position.set(1.48, 0.56, 1.15);
  bhWin.rotation.y = 0.72;
  harbourGroup.add(bhWin);

  // Cozy dock crate milestone group (unlocked purely when sentCount >= 1)
  const dockMilestone = new Group();
  dockMilestone.position.set(HARBOUR.dockX - HARBOUR.x - 0.1, 0.28, HARBOUR.dockZ - HARBOUR.z + 0.1);
  const crateMesh = new Mesh(trackGeo(new CylinderGeometry(0.14, 0.16, 0.2, 4)), dockMat);
  const crateLantern = new Mesh(trackGeo(new OctahedronGeometry(0.09, 0)), winMat);
  crateLantern.position.set(0.2, 0.14, 0);
  dockMilestone.add(crateMesh, crateLantern);
  dockMilestone.visible = sentCount >= 1;
  harbourGroup.add(dockMilestone);

  // Tapered Lighthouse + Lantern glass room + Rotating Volumetric Beam
  const towerMat = trackMat(new MeshStandardNodeMaterial({ color: 0xc8c0ae, roughness: 0.84 }));
  const lhShaft = new Mesh(trackGeo(buildLighthouseGeometry()), towerMat);
  lhShaft.position.set(-0.35, 0.92, -0.35);
  harbourGroup.add(lhShaft);

  const lhLantern = new Mesh(trackGeo(new CylinderGeometry(0.22, 0.22, 0.28, 10)), winMat);
  lhLantern.position.set(-0.35, 3.22, -0.35);
  harbourGroup.add(lhLantern);

  const lhCap = new Mesh(trackGeo(new ConeGeometry(0.28, 0.24, 10)), roofMat);
  lhCap.position.set(-0.35, 3.48, -0.35);
  harbourGroup.add(lhCap);

  // Volumetric Lighthouse Beam cone sweeping smoothly across bay fog
  const beamGroup = new Group();
  beamGroup.position.set(-0.35, 3.22, -0.35);
  harbourGroup.add(beamGroup);
  const beamGeo = trackGeo(new ConeGeometry(1.45, 9.5, 16, 1, true));
  beamGeo.translate(0, -4.75, 0);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.rotateX(0.12);
  const beamMat = trackMat(new MeshBasicNodeMaterial());
  beamMat.transparent = true;
  beamMat.depthWrite = false;
  beamMat.blending = AdditiveBlending;
  beamMat.side = DoubleSide;
  beamMat.fog = false;
  const beamFade = pow(clamp(float(1).sub(uv().y), 0, 1), float(1.7));
  beamMat.colorNode = uLampColor;
  beamMat.opacityNode = beamFade.mul(mix(float(0.24), float(0.0), uDay));
  const beamMesh = new Mesh(beamGeo, beamMat);
  beamGroup.add(beamMesh);

  // --- 5. Sculpted Fishing Trawler (`boatGroup`) ---
  const boatGroup = new Group();
  scene.add(boatGroup);

  const hullMat = trackMat(new MeshStandardNodeMaterial({ color: 0x3b4852, roughness: 0.85 }));
  const cabMat = trackMat(new MeshStandardNodeMaterial({ color: 0x615548, roughness: 0.82 }));
  const darkWoodMat = trackMat(new MeshStandardNodeMaterial({ color: 0x1d282e, roughness: 0.9 }));

  const hullMesh = new Mesh(trackGeo(buildHullGeometry()), hullMat);
  boatGroup.add(hullMesh);

  const cabinMesh = new Mesh(trackGeo(new CylinderGeometry(0.26, 0.29, 0.34, 4)), cabMat);
  cabinMesh.rotation.y = Math.PI / 4;
  cabinMesh.position.set(-0.18, 0.4, 0);
  boatGroup.add(cabinMesh);

  const cabinWindowMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  cabinWindowMat.colorNode = uLampColor.mul(uLampPower);
  const cabinWin = new Mesh(trackGeo(new PlaneGeometry(0.24, 0.14)), cabinWindowMat);
  cabinWin.position.set(-0.18, 0.44, 0.22);
  boatGroup.add(cabinWin);

  // Mast, yardarm, swinging warm lantern + halo, cozy sent pennant
  const mast = new Mesh(trackGeo(new CylinderGeometry(0.025, 0.036, 0.95, 6)), darkWoodMat);
  mast.position.set(-0.18, 0.85, 0);
  boatGroup.add(mast);

  const boom = new Mesh(trackGeo(new CylinderGeometry(0.015, 0.015, 0.42, 6)), darkWoodMat);
  boom.rotation.z = Math.PI / 2 - 0.18;
  boom.position.set(-0.34, 1.15, 0);
  boatGroup.add(boom);

  const lanternPivot = new Group();
  lanternPivot.position.set(-0.5, 1.1, 0);
  boatGroup.add(lanternPivot);
  const lanternBulbMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  lanternBulbMat.colorNode = uLampColor.mul(uLampPower);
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

  // Angler silhouette + curved fishing rod extending past bow
  const fisherBody = new Mesh(trackGeo(new CylinderGeometry(0.06, 0.09, 0.28, 7)), darkWoodMat);
  fisherBody.position.set(0.32, 0.36, 0.04);
  boatGroup.add(fisherBody);
  const fisherHead = new Mesh(trackGeo(new SphereGeometry(0.07, 8, 8)), darkWoodMat);
  fisherHead.position.set(0.32, 0.54, 0.04);
  boatGroup.add(fisherHead);

  const rodCurve = new CatmullRomCurve3([
    new Vector3(0.35, 0.38, 0.04),
    new Vector3(0.68, 0.62, 0.02),
    new Vector3(1.06, 0.78, 0),
  ]);
  const rodMesh = new Mesh(trackGeo(new TubeGeometry(rodCurve, 8, 0.012, 5, false)), darkWoodMat);
  boatGroup.add(rodMesh);

  // Expanding V-wake foam ring pool trailing behind the boat stern
  const wakePoolSize = 16;
  const wakeGeo = trackGeo(new RingGeometry(0.14, 0.24, 16));
  wakeGeo.rotateX(-Math.PI / 2);
  const wakes: {
    mesh: Mesh;
    mat: MeshBasicNodeMaterial;
    active: boolean;
    age: number;
    x: number;
    z: number;
  }[] = [];
  for (let i = 0; i < wakePoolSize; i++) {
    const wMat = trackMat(
      new MeshBasicNodeMaterial({ color: 0xcbe8e2, transparent: true, depthWrite: false }),
    );
    wMat.opacity = 0;
    const mesh = new Mesh(wakeGeo, wMat);
    mesh.visible = false;
    mesh.renderOrder = 3;
    scene.add(mesh);
    wakes.push({ mesh, mat: wMat, active: false, age: 0, x: 0, z: 0 });
  }

  // --- 6. Underwater Reef Stones, Kelp, Articulated Leviathan & Active Buoys/Fish ---
  const reefMat = trackMat(new MeshStandardNodeMaterial({ color: 0x163940, roughness: 0.94 }));
  for (const [rx, ry, rz, rs] of [
    [-1.4, -1.75, 2.2, 0.65],
    [2.1, -1.9, 1.4, 0.78],
    [0.2, -2.0, -0.8, 0.55],
    [1.4, -1.85, 3.6, 0.72],
  ] as const) {
    const stone = new Mesh(trackGeo(new CylinderGeometry(rs * 0.6, rs, 0.9, 6)), reefMat);
    stone.position.set(rx, ry, rz);
    scene.add(stone);
  }

  const kelpMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0x1a564c, roughness: 0.85, side: DoubleSide }),
  );
  const kelpBlades: { mesh: Mesh; baseZ: number; phase: number }[] = [];
  const kelpGeo = trackGeo(new PlaneGeometry(0.14, 1.35, 1, 4));
  kelpGeo.translate(0, 0.67, 0);
  for (let i = 0; i < 9; i++) {
    const kb = new Mesh(kelpGeo, kelpMat);
    kb.position.set(BELOW_ANCHOR.x - 2.2 + i * 0.55, -2.6, BELOW_ANCHOR.z - 0.8 + (i % 3) * 0.8);
    scene.add(kb);
    kelpBlades.push({ mesh: kb, baseZ: kb.position.z, phase: i * 0.9 });
  }

  // Articulated 10-segment deep abyssal Leviathan (`leviathanPose`)
  const leviathanSegCount = 10;
  const leviathanSegs: Mesh[] = [];
  const leviathanMat = trackMat(new MeshStandardNodeMaterial({ color: 0x072129, roughness: 0.75 }));
  const segGeo = trackGeo(new OctahedronGeometry(1, 1));
  for (let i = 0; i < leviathanSegCount; i++) {
    const m = new Mesh(segGeo, leviathanMat);
    m.renderOrder = 1;
    scene.add(m);
    leviathanSegs.push(m);
  }

  // Reusable Buoy + Orbiting Fish Shoal Pool (max 6)
  const buoyGeo = trackGeo(buildBuoyGeometry());
  const fishGeo = trackGeo(new OctahedronGeometry(0.09, 0));
  fishGeo.scale(1.65, 0.55, 0.45);
  const corkMat = trackMat(new MeshStandardNodeMaterial({ color: 0xd8c8a2, roughness: 0.75 }));
  const fishMat = trackMat(new MeshStandardNodeMaterial({ color: 0x6baeb0, roughness: 0.6 }));
  const buoyHotMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  buoyHotMat.colorNode = uLampColor;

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

  renderer.setClearColor(0x1b3644, 1);
  host.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-hidden', 'true');

  // --- Dynamic State & Controls ---
  let width = 1;
  let height = 1;
  let boat = createBoatState();
  let joy: JoystickInput = { active: false, dx: 0, dy: 0 };
  let autoTarget: { x: number; z: number } | null = null;
  let orbitYaw: number = DEFAULT_ORBIT.yaw;
  let orbitPitch: number = DEFAULT_ORBIT.pitch;
  let castBuoyId: string | null = null;
  let wakeTimer = 0;
  let flareLeft = 0;
  let shown = false;

  const resize = (w: number, h: number) => {
    if (w <= 0 || h <= 0) return;
    width = w;
    height = h;
    renderer.setSize(w, h, true);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (opts.still) draw(0, 0);
  };

  const applySolarColors = (d: number, sw: number, bMix: number) => {
    const nightTop = [0.08, 0.14, 0.24];
    const dayTop = [0.68, 0.81, 0.83];
    const nightHor = [0.14, 0.26, 0.34];
    const dayHor = [0.88, 0.93, 0.91];
    const abyssHor = [0.02, 0.11, 0.15];

    const topR = lerp(nightTop[0], dayTop[0], d) * (1 - bMix) + abyssHor[0] * bMix;
    const topG = lerp(nightTop[1], dayTop[1], d) * (1 - bMix) + abyssHor[1] * bMix;
    const topB = lerp(nightTop[2], dayTop[2], d) * (1 - bMix) + abyssHor[2] * bMix;
    uSkyTop.value.setRGB(topR, topG, topB);

    const horR = lerp(nightHor[0], dayHor[0], d) * (1 - bMix) + abyssHor[0] * bMix;
    const horG = lerp(nightHor[1], dayHor[1], d) * (1 - bMix) + abyssHor[1] * bMix;
    const horB = lerp(nightHor[2], dayHor[2], d) * (1 - bMix) + abyssHor[2] * bMix;
    uSkyHor.value.setRGB(horR, horG, horB);
    fog.color.setRGB(horR, horG, horB);
    fog.density = lerp(lerp(0.017, 0.011, d) + sw * 0.012, 0.068, bMix);

    uWaterShallow.value.setRGB(lerp(0.09, 0.28, d), lerp(0.32, 0.56, d), lerp(0.36, 0.55, d));
    uWaterDeep.value.setRGB(lerp(0.02, 0.08, d), lerp(0.11, 0.26, d), lerp(0.15, 0.3, d));
    uStarAlpha.value = clamp01((1 - d * 1.4) * (1 - bMix * 1.3));
    moonMesh.visible = d < 0.7 && bMix < 0.5;
    sunLight.intensity = lerp(0.68, 1.35, d);
    hemi.intensity = lerp(0.62, 1.15, d);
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

    dayMix += (targetDayMix - dayMix) * Math.min(1, dt * 3 || 1);
    swell += (targetSwell - swell) * Math.min(1, dt * 2.5 || 1);
    belowMix += (belowTarget - belowMix) * Math.min(1, dt * 3.2 || 1);

    uTime.value = s;
    uSwell.value = swell;
    uDay.value = dayMix;
    uBelow.value = belowMix;
    applySolarColors(dayMix, swell, belowMix);

    if (flareLeft > 0) {
      flareLeft = Math.max(0, flareLeft - dt);
      uLampPower.value = 1 + 1.25 * Math.sin((flareLeft / 1.8) * Math.PI);
    } else {
      const flicker = 0.92 + 0.05 * Math.sin(s * 7.1) + 0.03 * Math.sin(s * 17.3);
      uLampPower.value = flicker + Math.min(0.25, holdCount * 0.04);
    }

    if (!opts.still && dt > 0) {
      boat = stepBoat(boat, joy, autoTarget, orbitYaw, dt, s, swell);
      opts.onBoatUpdate?.(boat);
    }

    const boatY = waveHeight(boat.x, boat.z, s, swell);
    boatGroup.position.set(boat.x, boatY, boat.z);
    boatGroup.rotation.set(boat.roll, boat.yaw, boat.pitch, 'YXZ');
    uBoatPos.value.set(boat.x, boat.z);

    lanternPivot.rotation.z = Math.sin(s * 2.4) * 0.08 + boat.bank * 0.4;
    lanternLight.position.set(boat.x, boatY + 0.9, boat.z);
    lanternLight.color.copy(uLampColor.value);
    lanternLight.intensity = (2.4 + Math.min(1.2, sentCount * 0.15)) * uLampPower.value * (1 - dayMix * 0.82);

    // Expanding stern wake foam rings
    if (!opts.still && boat.speed > 0.65) {
      wakeTimer -= dt;
      if (wakeTimer <= 0) {
        wakeTimer = 0.14;
        const free = wakes.find((w) => !w.active);
        if (free) {
          free.active = true;
          free.age = 0;
          free.x = boat.x - Math.cos(boat.yaw) * 0.65;
          free.z = boat.z + Math.sin(boat.yaw) * 0.65;
          free.mesh.visible = true;
        }
      }
    }
    for (const w of wakes) {
      if (!w.active) continue;
      w.age += dt;
      if (w.age > 1.35) {
        w.active = false;
        w.mesh.visible = false;
      } else {
        const k = w.age / 1.35;
        const wyHere = waveHeight(w.x, w.z, s, swell) + 0.03;
        w.mesh.position.set(w.x, wyHere, w.z);
        const sc = 0.8 + k * 2.4;
        w.mesh.scale.set(sc, 1, sc);
        w.mat.opacity = (1 - k) * 0.45 * (1 - belowMix);
      }
    }

    // Lighthouse sweep rotation
    beamGroup.rotation.y = s * 0.65;

    // Kelp gentle sway
    for (const k of kelpBlades) {
      k.mesh.rotation.z = Math.sin(s * 1.2 + k.phase) * 0.18;
    }

    // Articulated abyssal Leviathan patrol deep beneath the bay
    const lSegs = leviathanPose(s, swell, leviathanSegCount);
    for (let i = 0; i < lSegs.length; i++) {
      const seg = lSegs[i];
      const mesh = leviathanSegs[i];
      mesh.position.set(seg.x, seg.y, seg.z);
      mesh.rotation.y = seg.yaw;
      mesh.scale.set(seg.radius * 1.55, seg.radius * 0.72, seg.radius);
      mesh.visible = !opts.still || belowMix > 0.2 || dayMix < 0.6;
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

    skyDome.position.set(pose.targetX, 0, pose.targetZ);
    stars.position.set(pose.targetX, 0, pose.targetZ);

    renderer.render(scene, camera);

    if (opts.onHudUpdate) {
      const buoysOut: Record<string, { x: number; y: number; visible: boolean }> = {};
      for (const slot of buoyPool) {
        if (!slot.data) continue;
        const by = waveHeight(slot.data.x, slot.data.z, s, swell);
        buoysOut[slot.data.id] = projectSpot(slot.data.x, by + 0.35, slot.data.z);
      }
      opts.onHudUpdate({
        cabin: projectSpot(boat.x, boatY + 0.5, boat.z),
        harbour: projectSpot(HARBOUR.x + 1.4, 1.35, HARBOUR.z + 1.2),
        below: projectSpot(BELOW_ANCHOR.x, BELOW_ANCHOR.y, BELOW_ANCHOR.z),
        openWater: projectSpot(7.2, 0.25, -3.2),
        buoys: buoysOut,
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
  let lastNow = since;

  if (opts.still) {
    draw(0, 0);
  } else {
    const start = performance.now();
    renderer.setAnimationLoop((now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      draw((now - start) / 1000, dt);
      frames++;
      if (now - since >= 1000) {
        opts.onFps?.(Math.round((frames * 1000) / (now - since)));
        frames = 0;
        since = now;
      }
    });
  }

  return {
    backend,
    resize,
    setLamp: (rgb) => {
      uLampColor.value.setRGB(rgb[0], rgb[1], rgb[2]);
      if (opts.still) draw(0, 0);
    },
    setSolar: (d, sw) => {
      targetDayMix = clamp01(d);
      targetSwell = clamp01(sw);
      if (opts.still) {
        dayMix = targetDayMix;
        swell = targetSwell;
        draw(0, 0);
      }
    },
    setMilestones: (hold, sent) => {
      holdCount = hold;
      sentCount = sent;
      dockMilestone.visible = sent >= 1;
      pennant.visible = sent >= 1;
      if (opts.still) draw(0, 0);
    },
    setBuoys: (buoys) => {
      applyBuoys(buoys);
      if (opts.still) draw(0, 0);
    },
    setJoystick: (next) => {
      joy = next;
      if (next.active) autoTarget = null;
    },
    setAutoTarget: (t) => {
      autoTarget = t;
    },
    setOrbit: (yd, pd) => {
      orbitYaw = Math.max(-0.85, Math.min(0.65, orbitYaw + yd));
      orbitPitch = Math.max(0.28, Math.min(0.75, orbitPitch + pd));
      if (opts.still) draw(0, 0);
    },
    setBelow: (b) => {
      belowTarget = b ? 1 : 0;
      if (opts.still) {
        belowMix = belowTarget;
        draw(0, 0);
      }
    },
    setCastLine: (id) => {
      castBuoyId = id;
      if (opts.still) draw(0, 0);
    },
    flare: () => {
      if (opts.still) return;
      flareLeft = 1.8;
    },
    dispose: () => {
      renderer.setAnimationLoop(null);
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
