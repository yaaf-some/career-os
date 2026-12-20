// The shared test harness: quality tiers, cameras (orbit, walk, scripted flythroughs), chunk
// streaming, light selection, the on-screen frame graph and the ?bench=1 runner.
// Each engine page supplies an EngineAdapter; everything measured here is identical for both.

import { triangleCount } from './geo';
import { percentile, trs } from './util';
import {
  allFixedLights,
  BELLWATCH,
  boatPose,
  boatRoutes,
  buildChunk,
  buildProtos,
  CHUNK,
  type ChunkContent,
  chunkKey,
  type Env,
  envAt,
  type InstanceBatch,
  type LampLight,
  type Proto,
  STORM,
  TOWNS,
  trawlerPose,
  WAVES,
  WORLD_CHUNKS,
  walkableY,
  waveHeight,
} from './world';

export type V3 = [number, number, number];
export type TierName = 'low' | 'mid' | 'high' | 'ultra';

export interface Tier {
  name: TierName;
  maxDpr: number;
  shadowSize: number; // 0 = no shadows
  cascades: number;
  ao: boolean;
  godrays: boolean;
  msaa: number;
  water: number; // water grid segments
  fogLights: number; // lamps glowing through the fog (post pass)
  realLights: number; // lamps lighting surfaces
  terrainRes: number;
  pineDensity: number;
  chunkRadius: number;
  boats: number;
  gulls: number;
  smoke: number; // smoke particles
}

export const TIERS: Record<TierName, Tier> = {
  low: {
    name: 'low',
    maxDpr: 1,
    shadowSize: 0,
    cascades: 0,
    ao: false,
    godrays: false,
    msaa: 0,
    water: 96,
    fogLights: 4,
    realLights: 0,
    terrainRes: 32,
    pineDensity: 5,
    chunkRadius: 2,
    boats: 16,
    gulls: 10,
    smoke: 80,
  },
  mid: {
    name: 'mid',
    maxDpr: 1.5,
    shadowSize: 1024,
    cascades: 1,
    ao: false,
    godrays: false,
    msaa: 0,
    water: 160,
    fogLights: 8,
    realLights: 8,
    terrainRes: 48,
    pineDensity: 9,
    chunkRadius: 3,
    boats: 32,
    gulls: 20,
    smoke: 160,
  },
  high: {
    name: 'high',
    maxDpr: 2,
    shadowSize: 2048,
    cascades: 2,
    ao: true,
    godrays: false,
    msaa: 0,
    water: 256,
    fogLights: 12,
    realLights: 24,
    terrainRes: 64,
    pineDensity: 14,
    chunkRadius: 4,
    boats: 48,
    gulls: 36,
    smoke: 260,
  },
  ultra: {
    name: 'ultra',
    maxDpr: 3,
    shadowSize: 2048,
    cascades: 3,
    ao: true,
    godrays: true,
    msaa: 4,
    water: 384,
    fogLights: 16,
    realLights: 64,
    terrainRes: 96,
    pineDensity: 22,
    chunkRadius: 5,
    boats: 72,
    gulls: 60,
    smoke: 400,
  },
};

export interface Config {
  tier: Tier;
  bench: boolean;
  phases: string[];
  forceWebGL: boolean;
  adaptive: boolean;
  targetMs: number;
  tod: number;
  hud: boolean;
  start: 'orbit' | 'walk' | 'scale';
}

export function readConfig(): Config {
  const q = new URLSearchParams(location.search);
  const mobile =
    /iPhone|iPad|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 1100);
  const tn = (q.get('tier') ?? (mobile ? 'mid' : 'high')) as TierName;
  const tier = TIERS[tn] ?? TIERS.high;
  const bench = q.get('bench') === '1' || q.get('bench') === 'true';
  return {
    tier,
    bench,
    phases: (q.get('phases') ?? 'bay,walk,scale').split(','),
    forceWebGL: q.get('webgl') === '1',
    adaptive: q.get('adaptive') === '1' || (!bench && q.get('adaptive') !== '0'),
    targetMs: Number(q.get('target') ?? 16.7),
    tod: Number(q.get('tod') ?? 0.72),
    hud: q.get('hud') !== '0',
    start: (q.get('start') as Config['start']) ?? 'orbit',
  };
}

export interface EngineStats {
  drawCalls: number;
  triangles: number;
  gpuMs: number | null;
  textures: number;
  geometries: number;
}

export interface HeroPose {
  matrix: Float32Array; // 16, trawler world matrix
  chimney: V3;
}

export interface EngineAdapter {
  readonly engine: 'three' | 'babylon';
  readonly version: string;
  backend: string;
  init(canvas: HTMLCanvasElement, cfg: Config, protos: Proto[]): Promise<void>;
  addChunk(c: ChunkContent): void;
  removeChunk(key: string): void;
  setDynamic(key: string, batch: InstanceBatch): void;
  setHero(p: HeroPose): void;
  setCamera(pos: V3, target: V3, fovDeg: number): void;
  setLights(real: LampLight[], fog: LampLight[]): void;
  setEnv(env: Env, time: number): void;
  resize(width: number, height: number, pixelRatio: number): void;
  compile(): Promise<void>;
  render(): void;
  stats(): EngineStats;
}

// ---------- camera paths ----------
interface Key {
  t: number;
  p: V3;
  l: V3;
}

const B = BELLWATCH;
const BAY_PATH: Key[] = [
  { t: 0, p: [10, 34, 118], l: [0, 2, 0] },
  { t: 4, p: [-8, 9, 62], l: [-20, 2, 10] },
  { t: 8, p: [-22, 3.2, 22], l: [B.x, 4, B.z] },
  { t: 11, p: [B.x + 16, 2.6, B.z + 12], l: [B.x, 3, B.z - 2] },
  { t: 14, p: [B.x + 30, 6, B.z - 22], l: [44, 8, -16] },
  { t: 17, p: [60, 22, 10], l: [44, 10, -16] },
  { t: 20, p: [30, 40, 92], l: [-10, 0, -10] },
];

function walkPath(): Key[] {
  const y = 2.6 + 1.65;
  return [
    { t: 0, p: [B.x - 14, y + 0.25, B.z + 1], l: [B.x, y, B.z + 1] },
    { t: 3, p: [B.x - 6, y, B.z - 0.2], l: [B.x + 6, y - 0.3, B.z + 8] },
    { t: 6, p: [B.x + 1, y, B.z - 6.3], l: [B.x + 30, y + 2, B.z + 30] },
    { t: 9, p: [B.x + 7, y - 0.1, B.z - 1], l: [B.x + 40, y, B.z - 10] },
    { t: 12, p: [B.x + 11.5, y - 0.1, B.z - 1], l: [B.x - 10, y + 3, B.z] },
  ];
}

function scalePath(): Key[] {
  const [t0, t1, t2] = TOWNS;
  return [
    { t: 0, p: [0, 50, 90], l: [-60, 10, 40] },
    { t: 7, p: [t0.x + 60, 35, t0.z - 70], l: [t0.x, 4, t0.z] },
    { t: 13, p: [t0.x + 20, 14, t0.z - 30], l: [t0.x - 30, 2, t0.z + 10] },
    { t: 21, p: [STORM.x + 40, 30, STORM.z + 60], l: [STORM.x - 40, 5, STORM.z - 60] },
    { t: 29, p: [t2.x - 60, 28, t2.z + 40], l: [t2.x, 4, t2.z] },
    { t: 37, p: [t1.x - 50, 20, t1.z - 40], l: [t1.x, 5, t1.z] },
    { t: 42, p: [t1.x - 10, 10, t1.z - 36], l: [t1.x + 10, 4, t1.z + 10] },
    { t: 50, p: [40, 60, 160], l: [0, 0, 0] },
  ];
}

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
}

function samplePath(keys: Key[], time: number): { p: V3; l: V3 } {
  const tt = Math.max(keys[0].t, Math.min(keys[keys.length - 1].t, time));
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].t < tt) i++;
  const k0 = keys[Math.max(0, i - 1)];
  const k1 = keys[i];
  const k2 = keys[i + 1];
  const k3 = keys[Math.min(keys.length - 1, i + 2)];
  const u = (tt - k1.t) / (k2.t - k1.t || 1);
  const f = (sel: (k: Key) => V3, j: number) => catmull(sel(k0)[j], sel(k1)[j], sel(k2)[j], sel(k3)[j], u);
  return {
    p: [f((k) => k.p, 0), f((k) => k.p, 1), f((k) => k.p, 2)],
    l: [f((k) => k.l, 0), f((k) => k.l, 1), f((k) => k.l, 2)],
  };
}

// ---------- phase statistics ----------
interface PhaseRec {
  name: string;
  deltas: number[];
  cpu: number[];
  gpu: number[];
  drawCalls: number;
  triangles: number;
  chunkBuilds: number[];
  chunkUploads: number[];
  chunksMax: number;
  heapStart: number | null;
  heapEnd: number | null;
}

function heapMB(): number | null {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return m ? m.usedJSHeapSize / 1048576 : null;
}

function summarize(r: PhaseRec, frameBudget: number) {
  const d = r.deltas.slice(2).sort((a, b) => a - b);
  const p50 = percentile(d, 50);
  const total = r.deltas.slice(2).reduce((a, b) => a + b, 0);
  const stutters = r.deltas.slice(2).filter((x) => x > Math.max(p50 * 2, frameBudget * 1.5)).length;
  const dropped = r.deltas.slice(2).reduce((a, x) => a + Math.max(0, Math.round(x / frameBudget) - 1), 0);
  const cpu = [...r.cpu].sort((a, b) => a - b);
  const gpu = [...r.gpu].sort((a, b) => a - b);
  const cb = [...r.chunkBuilds].sort((a, b) => a - b);
  const cu = [...r.chunkUploads].sort((a, b) => a - b);
  const round = (x: number) => Math.round(x * 100) / 100;
  return {
    frames: d.length,
    fpsMean: round(d.length / (total / 1000 || 1)),
    frameMs: {
      p50: round(p50),
      p95: round(percentile(d, 95)),
      p99: round(percentile(d, 99)),
      max: round(d[d.length - 1] ?? 0),
    },
    stutters,
    droppedFrames: dropped,
    longFrames50ms: d.filter((x) => x > 50).length,
    cpuMs: { p50: round(percentile(cpu, 50)), p95: round(percentile(cpu, 95)) },
    gpuMs: gpu.length ? { p50: round(percentile(gpu, 50)), p95: round(percentile(gpu, 95)) } : null,
    drawCallsMax: r.drawCalls,
    trianglesMax: r.triangles,
    chunks: r.chunkBuilds.length
      ? {
          built: r.chunkBuilds.length,
          buildMs: { p50: round(percentile(cb, 50)), max: round(cb[cb.length - 1]) },
          uploadMs: { p50: round(percentile(cu, 50)), max: round(cu[cu.length - 1]) },
          loadedMax: r.chunksMax,
        }
      : null,
    heapMB: r.heapStart !== null ? { start: round(r.heapStart), end: round(r.heapEnd ?? 0) } : null,
  };
}

// ---------- the harness ----------
export async function runHarness(adapter: EngineAdapter): Promise<void> {
  const tLoad0 = performance.now();
  const cfg = readConfig();
  const tier = cfg.tier;
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const hud = document.getElementById('hud') as HTMLCanvasElement;
  const hudCtx = hud.getContext('2d') as CanvasRenderingContext2D;
  const out = document.getElementById('out') as HTMLPreElement;
  if (!cfg.hud) hud.style.display = 'none';

  const protos = buildProtos();
  const protoTris = new Map(protos.map((p) => [p.name, triangleCount(p.mesh)]));
  await adapter.init(canvas, cfg, protos);
  const tEngine = performance.now();

  const dpr = Math.min(devicePixelRatio || 1, tier.maxDpr);
  let renderScale = 1;
  const resize = () => adapter.resize(innerWidth, innerHeight, dpr * renderScale);
  resize();
  addEventListener('resize', resize);

  // Camera state.
  let camPos: V3 = [...BAY_PATH[0].p];
  let camLook: V3 = [...BAY_PATH[0].l];
  let mode: 'orbit' | 'walk' | 'fly' = cfg.start === 'walk' ? 'walk' : 'orbit';
  const orbit = { yaw: 0.25, pitch: 0.32, dist: 105, target: [0, 2, 0] as V3 };
  const walk = { x: B.x - 12, z: B.z + 1, yaw: 0, pitch: -0.05, y: 2.6 };
  let clock = 0;
  let benchRunning = false;
  let flyKeys: Key[] | null = null;
  let flyStart = 0;

  // Streaming.
  const loaded = new Map<string, { level: number; tris: number; lights: LampLight[] }>();
  const queue: { cx: number; cz: number; level: number }[] = [];
  const half = WORLD_CHUNKS / 2;
  const desiredLevel = (cx: number, cz: number) => {
    const d = Math.hypot((cx + 0.5) * CHUNK - camPos[0], (cz + 0.5) * CHUNK - camPos[2]) / CHUNK;
    return d < 1.6 ? 0 : d < 3.2 ? 1 : 2;
  };
  const detailFor = (level: number) => ({
    terrainRes: Math.max(8, tier.terrainRes >> level),
    pineDensity: level === 2 ? tier.pineDensity * 0.5 : tier.pineDensity,
    pineProto: (level === 0 ? 'pine_hi' : 'pine_lo') as 'pine_hi' | 'pine_lo',
  });
  let rec: PhaseRec | null = null;
  const loadChunk = (cx: number, cz: number, level: number) => {
    const t0 = performance.now();
    const c = buildChunk(cx, cz, detailFor(level), protoTris);
    const t1 = performance.now();
    if (loaded.has(c.key)) adapter.removeChunk(c.key);
    adapter.addChunk(c);
    const t2 = performance.now();
    loaded.set(c.key, { level, tris: c.triangles, lights: c.lights });
    if (rec) {
      rec.chunkBuilds.push(t1 - t0);
      rec.chunkUploads.push(t2 - t1);
      rec.chunksMax = Math.max(rec.chunksMax, loaded.size);
    }
  };
  const planStreaming = () => {
    const ccx = Math.floor(camPos[0] / CHUNK);
    const ccz = Math.floor(camPos[2] / CHUNK);
    const R = tier.chunkRadius;
    const want = new Set<string>();
    queue.length = 0;
    for (let dz = -R; dz <= R; dz++)
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dz * dz > R * R + 1) continue;
        const cx = ccx + dx;
        const cz = ccz + dz;
        if (cx < -half || cz < -half || cx >= half || cz >= half) continue;
        const key = chunkKey(cx, cz);
        want.add(key);
        const level = desiredLevel(cx, cz);
        const have = loaded.get(key);
        if (!have || have.level !== level) queue.push({ cx, cz, level });
      }
    for (const key of [...loaded.keys()])
      if (!want.has(key)) {
        adapter.removeChunk(key);
        loaded.delete(key);
      }
    queue.sort(
      (a, b) => Math.abs(a.cx - ccx) + Math.abs(a.cz - ccz) - (Math.abs(b.cx - ccx) + Math.abs(b.cz - ccz)),
    );
  };

  // Moving things.
  const routes = boatRoutes(tier.boats);
  const boatM = new Float32Array(routes.length * 16);
  const boatC = new Float32Array(routes.length * 3).fill(1);
  const glowC = new Float32Array(routes.length * 3);
  for (let i = 0; i < routes.length; i++) {
    glowC[i * 3] = 2.6;
    glowC[i * 3 + 1] = 1.6;
    glowC[i * 3 + 2] = 0.6;
  }
  const gullM = new Float32Array(tier.gulls * 16);
  const heroM = new Float32Array(16);

  const updateDynamics = (t: number) => {
    for (let i = 0; i < routes.length; i++) {
      const p = boatPose(routes[i], t);
      const y = waveHeight(p.x, p.z, t) * 0.8;
      trs(
        boatM,
        i * 16,
        p.x,
        y,
        p.z,
        p.heading,
        1,
        1,
        1,
        Math.sin(t * 1.3 + i) * 0.05,
        Math.sin(t * 0.9 + i * 2) * 0.04,
      );
    }
    adapter.setDynamic('boats', { proto: 'boat', matrices: boatM, colors: boatC, count: routes.length });
    adapter.setDynamic('boats_glow', {
      proto: 'boat_glow',
      matrices: boatM,
      colors: glowC,
      count: routes.length,
    });
    for (let i = 0; i < tier.gulls; i++) {
      const a = t * (0.25 + (i % 5) * 0.03) + i * 1.7;
      const r = 16 + (i % 7) * 5;
      const cx = i % 3 === 0 ? B.x : i % 3 === 1 ? 44 : 0;
      const cz = i % 3 === 0 ? B.z : i % 3 === 1 ? -16 : 20;
      const flap = Math.sin(t * 7 + i) * 0.45;
      trs(
        gullM,
        i * 16,
        cx + Math.cos(a) * r,
        14 + (i % 4) * 3 + Math.sin(t + i),
        cz + Math.sin(a) * r,
        -a,
        1,
        1,
        1,
        0,
        flap,
      );
    }
    adapter.setDynamic('gulls', { proto: 'gull', matrices: gullM, colors: null, count: tier.gulls });
    const hp = trawlerPose(t);
    const y = waveHeight(hp.x, hp.z, t);
    const fx = Math.cos(hp.heading);
    const fz = -Math.sin(hp.heading);
    const pitch = Math.atan2(
      waveHeight(hp.x + fx * 3, hp.z + fz * 3, t) - waveHeight(hp.x - fx * 3, hp.z - fz * 3, t),
      6,
    );
    const roll = Math.atan2(
      waveHeight(hp.x - fz * 1.3, hp.z + fx * 1.3, t) - waveHeight(hp.x + fz * 1.3, hp.z - fx * 1.3, t),
      2.6,
    );
    trs(heroM, 0, hp.x, y - 0.95, hp.z, hp.heading, 1, 1, 1, roll * 0.8, pitch * 0.8);
    const cx = -0.35;
    adapter.setHero({ matrix: heroM, chimney: [hp.x + fx * cx, y + 3.4, hp.z + fz * cx] });
  };

  // Lights: the nearest lamps to the camera get real lights and fog glows.
  const fixedLights = allFixedLights();
  const pickLights = () => {
    const pool: { l: LampLight; d: number }[] = [];
    for (const l of fixedLights) {
      const d = Math.hypot(l.x - camPos[0], l.y - camPos[1], l.z - camPos[2]);
      if (d < 260) pool.push({ l, d: d / (0.5 + l.intensity * 0.1) });
    }
    pool.sort((a, b) => a.d - b.d);
    adapter.setLights(
      pool.slice(0, tier.realLights).map((x) => x.l),
      pool.slice(0, tier.fogLights).map((x) => x.l),
    );
  };

  // Input.
  const keys = new Set<string>();
  addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
  addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  const pointers = new Map<number, { x: number; y: number; sx: number; sy: number }>();
  let joy: { id: number; dx: number; dy: number } | null = null;
  let pinch = 0;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
    if (mode === 'walk' && e.pointerType === 'touch' && e.clientX < innerWidth * 0.45)
      joy = { id: e.pointerId, dx: 0, dy: 0 };
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (joy && joy.id === e.pointerId) {
      joy.dx = (e.clientX - p.sx) / 60;
      joy.dy = (e.clientY - p.sy) / 60;
      return;
    }
    if (pointers.size === 2 && mode === 'orbit') {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0) orbit.dist = Math.max(12, Math.min(260, orbit.dist * (pinch / (dist || 1))));
      pinch = dist;
      return;
    }
    pinch = 0;
    if (mode === 'orbit') {
      orbit.yaw -= dx * 0.005;
      orbit.pitch = Math.max(0.03, Math.min(1.35, orbit.pitch + dy * 0.004));
    } else if (mode === 'walk') {
      walk.yaw -= dx * 0.004;
      walk.pitch = Math.max(-1.2, Math.min(1.2, walk.pitch - dy * 0.004));
    }
  });
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (joy && joy.id === e.pointerId) joy = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (mode === 'orbit') orbit.dist = Math.max(12, Math.min(260, orbit.dist * (1 + e.deltaY * 0.001)));
    },
    { passive: true },
  );

  const ui = document.getElementById('ui') as HTMLDivElement;
  const setMode = (m: typeof mode) => {
    mode = m;
    ui.dataset.mode = m;
  };
  setMode(mode);
  ui.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'walk') setMode(mode === 'walk' ? 'orbit' : 'walk');
    if (act === 'bench') runBench();
    if (act === 'scale') {
      flyKeys = scalePath();
      flyStart = clock;
      setMode('fly');
    }
    if (act === 'tier') {
      const q = new URLSearchParams(location.search);
      q.set('tier', b.dataset.tier as string);
      location.search = q.toString();
    }
  });

  const updateCamera = (dt: number) => {
    if (mode === 'fly' && flyKeys) {
      const s = samplePath(flyKeys, clock - flyStart);
      camPos = s.p;
      camLook = s.l;
      if (clock - flyStart > flyKeys[flyKeys.length - 1].t + 0.5 && !benchRunning) setMode('orbit');
      return;
    }
    if (mode === 'walk') {
      let f = 0;
      let s = 0;
      if (keys.has('w') || keys.has('arrowup')) f += 1;
      if (keys.has('s') || keys.has('arrowdown')) f -= 1;
      if (keys.has('a') || keys.has('arrowleft')) s -= 1;
      if (keys.has('d') || keys.has('arrowright')) s += 1;
      if (joy) {
        f -= Math.max(-1, Math.min(1, joy.dy));
        s += Math.max(-1, Math.min(1, joy.dx));
      }
      const speed = (keys.has('shift') ? 6 : 3.2) * dt;
      const fx = Math.cos(walk.yaw);
      const fz = -Math.sin(walk.yaw);
      const nx = walk.x + (fx * f - fz * s) * speed;
      const nz = walk.z + (fz * f + fx * s) * speed;
      // Slide along edges: try both axes, then each axis alone.
      const tryMove = (x: number, z: number) => {
        const y = walkableY(x, z);
        if (y === null) return false;
        walk.x = x;
        walk.z = z;
        walk.y += (y - walk.y) * Math.min(1, dt * 10);
        return true;
      };
      if (!tryMove(nx, nz)) if (!tryMove(nx, walk.z)) tryMove(walk.x, nz);
      const bob = Math.sin(clock * 9) * 0.03 * Math.min(1, Math.abs(f) + Math.abs(s));
      camPos = [walk.x, walk.y + 1.65 + bob, walk.z];
      camLook = [
        walk.x + Math.cos(walk.yaw) * Math.cos(walk.pitch),
        walk.y + 1.65 + Math.sin(walk.pitch),
        walk.z - Math.sin(walk.yaw) * Math.cos(walk.pitch),
      ];
      return;
    }
    if (!pointers.size) orbit.yaw += dt * 0.02;
    const t = orbit.target;
    camPos = [
      t[0] + Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist,
      t[1] + Math.sin(orbit.pitch) * orbit.dist,
      t[2] + Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist,
    ];
    camLook = [...t];
  };

  const updateEnv = (t: number) => {
    const ds = Math.hypot(camPos[0] - STORM.x, camPos[2] - STORM.z);
    const storm = Math.max(0, Math.min(1, (STORM.r - ds) / 140));
    const env = envAt(cfg.tod, storm);
    adapter.setEnv(env, t);
  };

  // Initial world, before the first frame.
  updateCamera(0);
  planStreaming();
  while (queue.length) {
    const q = queue.shift();
    if (q) loadChunk(q.cx, q.cz, q.level);
  }
  updateDynamics(0);
  pickLights();
  updateEnv(0);
  adapter.setCamera(camPos, camLook, 55);
  const tWorld = performance.now();
  await adapter.compile();
  const tCompiled = performance.now();
  adapter.render();
  await new Promise<void>((r) => requestAnimationFrame(() => r()));
  const tFirst = performance.now();
  const load = {
    backend: adapter.backend,
    navigationToScriptMs: Math.round(tLoad0),
    engineInitMs: Math.round(tEngine - tLoad0),
    worldBuildMs: Math.round(tWorld - tEngine),
    shaderWarmupMs: Math.round(tCompiled - tWorld),
    timeToFirstFrameMs: Math.round(tFirst),
  };

  // Frame loop.
  let last = performance.now();
  let frame = 0;
  const graph: number[] = [];
  let lastStats: EngineStats = adapter.stats();
  const recent: number[] = [];

  const loop = (now: number) => {
    const delta = now - last;
    last = now;
    const dt = Math.min(0.1, delta / 1000);
    clock += dt;
    frame++;
    const c0 = performance.now();
    updateCamera(dt);
    if (frame % 15 === 0) planStreaming();
    // Stream: nearest chunk first, at most ~6 ms of building per frame.
    const sb = performance.now();
    while (queue.length && performance.now() - sb < 6) {
      const q = queue.shift();
      if (q) loadChunk(q.cx, q.cz, q.level);
    }
    if (frame % 8 === 0) pickLights();
    updateDynamics(clock);
    updateEnv(clock);
    adapter.setCamera(camPos, camLook, mode === 'walk' ? 70 : 55);
    adapter.render();
    const cpu = performance.now() - c0;
    lastStats = adapter.stats();
    graph.push(delta);
    if (graph.length > 240) graph.shift();
    recent.push(delta);
    if (recent.length > 30) recent.shift();
    if (rec) {
      rec.deltas.push(delta);
      rec.cpu.push(cpu);
      if (lastStats.gpuMs !== null) rec.gpu.push(lastStats.gpuMs);
      rec.drawCalls = Math.max(rec.drawCalls, lastStats.drawCalls);
      rec.triangles = Math.max(rec.triangles, lastStats.triangles);
    }
    if (cfg.adaptive && frame % 30 === 0 && recent.length === 30) {
      const s = [...recent].sort((a, b) => a - b);
      const p75 = percentile(s, 75);
      const prev = renderScale;
      if (p75 > cfg.targetMs * 1.15) renderScale = Math.max(0.5, renderScale * 0.88);
      else if (p75 < cfg.targetMs * 0.8) renderScale = Math.min(1, renderScale * 1.06);
      if (Math.abs(prev - renderScale) > 0.01) resize();
    }
    if (cfg.hud && frame % 2 === 0) drawHud();
    (window as unknown as { wlStats: unknown }).wlStats = {
      frames: frame,
      ...lastStats,
      renderScale,
      chunks: loaded.size,
    };
    requestAnimationFrame(loop);
  };

  const drawHud = () => {
    const w = hud.width;
    const h = hud.height;
    hudCtx.clearRect(0, 0, w, h);
    hudCtx.fillStyle = 'rgba(6,12,16,0.62)';
    hudCtx.fillRect(0, 0, w, h);
    const gy = h - 6;
    const sc = 46 / 50; // 50 ms full height
    hudCtx.strokeStyle = 'rgba(255,255,255,0.18)';
    for (const ms of [16.7, 33.3]) {
      hudCtx.beginPath();
      hudCtx.moveTo(0, gy - ms * sc);
      hudCtx.lineTo(w, gy - ms * sc);
      hudCtx.stroke();
    }
    graph.forEach((v, i) => {
      hudCtx.fillStyle = v > 33.4 ? '#ff6a4d' : v > 17.5 ? '#f2c14e' : '#7fd1a8';
      const bh = Math.min(50, v) * sc;
      hudCtx.fillRect(i * (w / 240), gy - bh, Math.max(1, w / 240), bh);
    });
    const s = [...graph].sort((a, b) => a - b);
    hudCtx.fillStyle = '#e8e2d4';
    hudCtx.font = '11px ui-monospace, monospace';
    hudCtx.fillText(
      `${adapter.engine} ${adapter.version} · ${adapter.backend} · ${tier.name} · x${(dpr * renderScale).toFixed(2)}`,
      6,
      13,
    );
    hudCtx.fillText(
      `${(1000 / (percentile(s, 50) || 16.7)).toFixed(0)} fps  p50 ${percentile(s, 50).toFixed(1)}  p95 ${percentile(s, 95).toFixed(1)}  p99 ${percentile(s, 99).toFixed(1)} ms`,
      6,
      26,
    );
    const heap = heapMB();
    hudCtx.fillText(
      `draws ${lastStats.drawCalls}  tris ${(lastStats.triangles / 1000).toFixed(0)}k  gpu ${lastStats.gpuMs?.toFixed(1) ?? 'n/a'}  chunks ${loaded.size}${heap ? `  heap ${heap.toFixed(0)}MB` : ''}`,
      6,
      39,
    );
  };

  // Bench runner: scripted phases, same frames for both engines.
  const runBench = async () => {
    if (benchRunning) return;
    benchRunning = true;
    ui.dataset.bench = 'running';
    out.textContent = 'Running the bench…';
    const results: Record<string, unknown> = {};
    const phase = async (name: string, keysFn: () => Key[]) => {
      flyKeys = keysFn();
      flyStart = clock;
      setMode('fly');
      // Settle a moment at the start pose so each phase starts warm.
      await new Promise((r) => setTimeout(r, 400));
      flyStart = clock;
      rec = {
        name,
        deltas: [],
        cpu: [],
        gpu: [],
        drawCalls: 0,
        triangles: 0,
        chunkBuilds: [],
        chunkUploads: [],
        chunksMax: loaded.size,
        heapStart: heapMB(),
        heapEnd: null,
      };
      const dur = flyKeys[flyKeys.length - 1].t;
      await new Promise((r) => setTimeout(r, dur * 1000 + 100));
      rec.heapEnd = heapMB();
      results[name] = summarize(rec, 1000 / 60);
      rec = null;
    };
    for (const p of cfg.phases) {
      if (p === 'bay') await phase('bay', () => BAY_PATH);
      if (p === 'walk') await phase('walk', walkPath);
      if (p === 'scale') await phase('scale', scalePath);
    }
    setMode('orbit');
    const summary = {
      engine: adapter.engine,
      version: adapter.version,
      backend: adapter.backend,
      tier: tier.name,
      pixelRatio: Math.round(dpr * renderScale * 100) / 100,
      viewport: [innerWidth, innerHeight],
      userAgent: navigator.userAgent,
      adaptiveResolution: cfg.adaptive,
      load,
      phases: results,
      waves: WAVES.length,
      at: new Date().toISOString(),
    };
    const json = JSON.stringify(summary, null, 2);
    out.textContent = json;
    ui.dataset.bench = 'done';
    (window as unknown as { wlBench: unknown }).wlBench = summary;
    console.log(`WL_BENCH ${JSON.stringify(summary)}`);
    benchRunning = false;
  };

  requestAnimationFrame((t) => {
    last = t;
    requestAnimationFrame(loop);
  });
  (window as unknown as { wlLoad: unknown }).wlLoad = load;
  if (cfg.bench) setTimeout(runBench, 1500);
}
