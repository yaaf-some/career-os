import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Job } from '@/api/api';
import { DEMO_JOBS } from '@/api/demo';
import {
  BAY_ISLANDS,
  BAY_RADIUS,
  BELOW_ANCHOR,
  boatWaterHeight,
  type CatchRing,
  computeCameraPose,
  coveShelter,
  createBoatState,
  createCatchRing,
  DEFAULT_ORBIT,
  DEFAULT_WORLD_TUNING,
  deconflictPills,
  HARBOUR,
  HULL_RADIUS,
  isCatchSweetSpot,
  islandGradient,
  islandSdf,
  LOOKDEV_PRESETS,
  leviathanPose,
  mergeWorldTuning,
  parseLookdevParams,
  placeBuoys,
  placeReefStones,
  placeSeabedItems,
  placeWeights,
  projectWorldPoint,
  smin,
  stepBoat,
  stepCatchRing,
  WAVE_COMPONENTS,
  waveHeight,
  waveSlope,
} from '@/app/world/stage/bay';
import { createTelemetryBridge } from '@/app/world/stage/engine/bridge';
import { ThermalDrsController } from '@/app/world/stage/engine/drs';
import { createSonarState, SONAR_MAX_RADIUS, stepSonar, triggerSonar } from '@/app/world/stage/engine/sonar';
import { CpuWakeField } from '@/app/world/stage/engine/wakeField';
import {
  BoatTrait,
  createBayWorld,
  disposeBayWorld,
  InputTrait,
  pulseBaySonar,
  SonarTrait,
  stepBayWorld,
  syncBuoyEntities,
} from '@/app/world/stage/engine/world';

const SRC = resolve(__dirname, '..');
const STAGE = join(SRC, 'app/world/stage');

function makeJob(id: string, matchScore = 70): Job {
  return {
    ...DEMO_JOBS.jobs[0],
    id,
    title: `Role ${id}`,
    matchScore,
  };
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      out.push(...listTsFiles(p));
    } else if (/\.(ts|tsx)$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

describe('ocean wave math, 2D SDF archipelago, and boat physics', () => {
  it('evaluates 4-wave spectrum with analytical cove sheltering', () => {
    expect(WAVE_COMPONENTS).toHaveLength(4);
    const calmH = waveHeight(1.2, -0.8, 2.5, 0);
    const swellH = waveHeight(1.2, -0.8, 2.5, 1);
    const slope = waveSlope(1.2, -0.8, 2.5, 0.5);
    expect(Number.isFinite(calmH)).toBe(true);
    expect(Math.abs(swellH)).toBeGreaterThan(Math.abs(calmH));
    expect(Number.isFinite(slope.dx) && Number.isFinite(slope.dz)).toBe(true);

    // Harbour cove is sheltered relative to open sea
    expect(coveShelter(HARBOUR.dockX, HARBOUR.dockZ)).toBeLessThan(0.5);
    expect(coveShelter(7.4, -3.4)).toBeGreaterThan(0.9);
  });

  it('computes smooth-min 2D Island SDF and outward normals', () => {
    expect(BAY_ISLANDS.length).toBeGreaterThanOrEqual(5);
    expect(smin(1, 1, 0.85)).toBeLessThan(1);
    expect(islandSdf(HARBOUR.x, HARBOUR.z)).toBeLessThan(-2.0);
    expect(islandSdf(HARBOUR.dockX, HARBOUR.dockZ)).toBeGreaterThan(0.35);

    const g = islandGradient(HARBOUR.dockX, HARBOUR.dockZ);
    expect(Math.hypot(g.nx, g.nz)).toBeCloseTo(1, 3);
    expect(g.nx).toBeGreaterThan(0);
    expect(g.nz).toBeGreaterThan(0);
  });

  it('steers the boat via joystick with 3-point slope tracking and crosses 5 units inside 1.8s', () => {
    let boat = createBoatState();
    const startX = boat.x;
    const startZ = boat.z;
    for (let i = 0; i < 30; i++) {
      boat = stepBoat(
        boat,
        { active: true, dx: 0.4, dy: -0.92 },
        null,
        DEFAULT_ORBIT.yaw,
        0.05,
        i * 0.05,
        0.2,
      );
    }
    const moved = Math.hypot(boat.x - startX, boat.z - startZ);
    expect(moved).toBeGreaterThan(4.5);
    expect(boat.speed).toBeGreaterThan(3.5);
    expect(Math.abs(boat.pitch)).toBeLessThan(0.4);
    expect(Math.abs(boat.roll)).toBeLessThan(0.6);
    expect(Number.isFinite(boatWaterHeight(boat, 1.5, 0.4))).toBe(true);
  });

  it('slides cleanly along the 2D Island SDF and stays inside BAY_RADIUS', () => {
    let boat = createBoatState();
    for (let i = 0; i < 120; i++) {
      boat = stepBoat(
        boat,
        { active: false, dx: 0, dy: 0 },
        { x: HARBOUR.x, z: HARBOUR.z },
        DEFAULT_ORBIT.yaw,
        0.05,
        i * 0.05,
        0,
      );
    }
    expect(islandSdf(boat.x, boat.z)).toBeGreaterThanOrEqual(HULL_RADIUS - 1e-3);
    expect(Math.hypot(boat.x, boat.z)).toBeLessThanOrEqual(BAY_RADIUS + 1e-4);
  });
});

describe('Thermal DRS, koota ECS world, and telemetry bridge', () => {
  it('steps DPR down from 1.5 -> 1.25 -> 1.0 when rolling average exceeds 17.5ms', () => {
    const drs = new ThermalDrsController(2.0);
    expect(drs.currentDpr).toBe(1.5);

    let step1: number | null = null;
    for (let i = 0; i < 30; i++) {
      const next = drs.recordFrame(19.0);
      if (next !== null) step1 = next;
    }
    expect(step1).toBe(1.25);

    let step2: number | null = null;
    for (let i = 0; i < 30; i++) {
      const next = drs.recordFrame(21.0);
      if (next !== null) step2 = next;
    }
    expect(step2).toBe(1.0);
  });

  it('updates boat & buoy entities in koota ECS world and throttles telemetry emission', () => {
    const bay = createBayWorld();
    syncBuoyEntities(bay, placeBuoys([makeJob('a', 90), makeJob('b', 72)]));
    expect(bay.buoyEntities.size).toBe(2);

    const curInput = bay.boatEntity.get(InputTrait)!;
    bay.boatEntity.set(InputTrait, { ...curInput, joy: { active: true, dx: 0, dy: -1 } });
    const nextBoat = stepBayWorld(bay, 1 / 60, 1 / 60);
    expect(bay.boatEntity.get(BoatTrait)?.speed).toBeCloseTo(nextBoat.speed, 6);
    expect(nextBoat.speed).toBeGreaterThan(0);

    syncBuoyEntities(bay, []);
    expect(bay.buoyEntities.size).toBe(0);
    disposeBayWorld(bay);

    const emitted: number[] = [];
    const bridge = createTelemetryBridge((snap) => emitted.push(snap.fps), 66);
    const base = {
      backend: 'webgl2' as const,
      fps: 60,
      frameMs: 16.6,
      dpr: 1.5,
      drawCalls: 12,
      paused: false,
    };
    bridge.maybeEmit(100, base);
    bridge.maybeEmit(120, { ...base, fps: 59 });
    bridge.maybeEmit(170, { ...base, fps: 58 });
    expect(emitted).toEqual([60, 58]);
  });
});

describe('spaced buoys, camera framing & HUD projection', () => {
  it('places buoys well separated from each other and marks highFit cleanly', () => {
    const buoys = placeBuoys([makeJob('a', 91), makeJob('b', 72), makeJob('c', 88), makeJob('d', 64)]);
    expect(buoys).toHaveLength(4);
    expect(buoys[0].highFit).toBe(true);
    expect(buoys[1].highFit).toBe(false);
    for (let i = 0; i < buoys.length; i++) {
      for (let j = i + 1; j < buoys.length; j++) {
        const d = Math.hypot(buoys[i].x - buoys[j].x, buoys[i].z - buoys[j].z);
        expect(d).toBeGreaterThan(2.5);
      }
    }
  });

  it('frames portrait screens zoomed out comfortably and projects the boat inside the viewport', () => {
    const portrait = computeCameraPose(0.3, 1.5, DEFAULT_ORBIT.yaw, DEFAULT_ORBIT.pitch, 0, 393 / 852);
    const desktop = computeCameraPose(0.3, 1.5, DEFAULT_ORBIT.yaw, DEFAULT_ORBIT.pitch, 0, 1280 / 720);
    expect(portrait.distance).toBeGreaterThan(desktop.distance);
    expect(portrait.pitch).toBeCloseTo(DEFAULT_ORBIT.pitch, 2);

    const p = projectWorldPoint(0.3, 0.5, 1.5, portrait, 393, 852);
    expect(p.visible).toBe(true);
    expect(p.x).toBeGreaterThan(40);
    expect(p.x).toBeLessThan(353);
    expect(p.y).toBeGreaterThan(100);
    expect(p.y).toBeLessThan(800);

    const below = computeCameraPose(0.3, 1.5, DEFAULT_ORBIT.yaw, DEFAULT_ORBIT.pitch, 1, 393 / 852);
    expect(below.eyeY).toBeLessThan(0.5);
  });

  it('deconflicts overlapping pills and respects fixed HUD anchors inside bounds', () => {
    const placed = deconflictPills(
      [
        { id: '1', x: 180, y: 200 },
        { id: '2', x: 185, y: 205 },
      ],
      393,
      852,
      144,
      54,
      [{ id: 'cabin', x: 182, y: 202 }],
    );
    expect(Math.abs(placed[0].y - placed[1].y)).toBeGreaterThanOrEqual(40);
    expect(Math.abs(placed[0].y - 202) + Math.abs(placed[1].y - 202)).toBeGreaterThan(45);
  });
});

describe('Dredge catch timing ring and leviathan spline', () => {
  it('gives high-fit jobs a wider sweet spot and resets cleanly after a soft miss', () => {
    const high = createCatchRing(makeJob('h', 91), true);
    const std = createCatchRing(makeJob('s', 70), false);
    expect(high.targetSpan).toBeGreaterThan(std.targetSpan);

    const swept = { ...std, angle: std.targetStart + 0.1 };
    expect(isCatchSweetSpot(swept)).toBe(true);
    expect(isCatchSweetSpot({ ...std, angle: 0.1 })).toBe(false);

    let missed: CatchRing = { ...std, state: 'miss', flashLeft: 0.1 };
    for (let i = 0; i < 3; i++) missed = stepCatchRing(missed, 0.04);
    expect(missed.state).toBe('active');
    expect(missed.angle).toBe(0);
  });

  it('articulates 10 abyssal leviathan segments deeper at calm and rising gently with swell', () => {
    const calm = leviathanPose(1.5, 0);
    const stormy = leviathanPose(1.5, 1);
    expect(calm).toHaveLength(10);
    expect(calm[0].y).toBeLessThan(-2.0);
    expect(stormy[0].y).toBeGreaterThan(calm[0].y);
    expect(calm[2].radius).toBeGreaterThan(calm[9].radius * 1.2);
  });
});

describe('sonar pulse & wake fallback field', () => {
  it('expands sonar pulse radius and decays cleanly to inactive after SONAR_MAX_RADIUS', () => {
    let s = createSonarState();
    expect(s.active).toBe(false);

    s = triggerSonar(s, 1.2, -0.4);
    expect(s.active).toBe(true);
    expect(s.intensity).toBe(1);

    // Cooldown ignores unforced duplicate pulses
    const blocked = triggerSonar(s, 9, 9, false);
    expect(blocked.originX).toBe(1.2);

    for (let i = 0; i < 60; i++) s = stepSonar(s, 0.05);
    expect(s.active).toBe(false);
    expect(s.intensity).toBe(0);
    expect(SONAR_MAX_RADIUS).toBeGreaterThan(10);
  });

  it('stamps V-wake in R and sonar pulse in G in CpuWakeField and triggers pulseBaySonar via ECS', () => {
    const bay = createBayWorld();
    const s0 = pulseBaySonar(bay, true);
    expect(s0.active).toBe(true);
    expect(bay.boatEntity.get(SonarTrait)?.active).toBe(true);

    const field = new CpuWakeField(0, 0);
    const boat = { ...createBoatState(), x: 0, z: 0, speed: 3.6 };
    field.step(boat, s0, 1 / 30);

    let maxR = 0;
    let maxG = 0;
    for (let i = 0; i < field.data.length; i += 4) {
      if (field.data[i] > maxR) maxR = field.data[i];
      if (field.data[i + 1] > maxG) maxG = field.data[i + 1];
    }
    expect(maxR).toBeGreaterThan(50);
    expect(maxG).toBeGreaterThan(50);
    disposeBayWorld(bay);
  });
});

describe('three.js r187 and koota isolation + API lockouts', () => {
  it('isolates three/webgpu, three/tsl, and koota imports strictly inside stage/', () => {
    const files = listTsFiles(SRC);
    const violations: string[] = [];
    for (const p of files) {
      if (p.startsWith(STAGE)) continue;
      const text = readFileSync(p, 'utf8');
      if (/from\s+['"](three(\/|['"])|koota)|import\s*\(\s*['"](three|koota)/.test(text)) {
        violations.push(relative(SRC, p));
      }
    }
    expect(violations).toEqual([]);
  });

  it('forbids bare "three" imports and deprecated/blocked r187 APIs across src/', () => {
    const files = listTsFiles(SRC);
    const hits: string[] = [];
    const forbidden: [string, RegExp][] = [
      ['bare three import', /from\s+['"]three['"]/],
      ['ShaderMaterial', /\bShaderMaterial\b/],
      ['onBeforeCompile', /\bonBeforeCompile\b/],
      ['renderAsync', /\brenderAsync\b/],
      ['computeAsync', /\bcomputeAsync\b/],
      ['PCFSoftShadowMap', /\bPCFSoftShadowMap\b/],
      ['PostProcessing', /\bPostProcessing\b/],
      ['new Clock', /\bnew\s+Clock\b/],
    ];
    for (const p of files) {
      if (p === __filename) continue;
      const text = readFileSync(p, 'utf8');
      for (const [label, re] of forbidden) {
        if (re.test(text)) hits.push(`${relative(SRC, p)}: ${label}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

describe('Open water drifting & edge bottles (#449 W4)', () => {
  it('places up to 4 drift bottles + 1 edge bottle seaward clear of all islands and visible at OPEN_WATER_ANCHOR', async () => {
    const bay = await import('../app/world/stage/bay');
    const scene = await import('../app/world/scene');
    const demo = await import('../api/demo');
    const sdf = await import('../app/world/stage/engine/sdf');

    const now = new Date();
    const sea = scene.seaBottles(demo.DEMO_TRACKER.entries, now);
    const edge = scene.horizonOf(demo.DEMO_TRACKER.entries, now);
    const bottles = bay.placeBottles(sea.bottles, edge.edge);

    expect(bottles.length).toBeGreaterThanOrEqual(2);
    const edgeBottle = bottles.find((b) => b.kind === 'edge');
    expect(edgeBottle).toBeDefined();
    expect(edgeBottle?.due).toBe(true);
    expect(edgeBottle?.drift.app.company).toBe('Placeholder Labs');

    const dueBottle = bottles.find((b) => b.kind === 'drift' && b.due);
    expect(dueBottle).toBeDefined();
    expect(dueBottle?.drift.app.company).toBe('Mock Networks');

    for (const b of bottles) {
      expect(b.x).toBeGreaterThan(bay.OPEN_WATER_THRESHOLD_X);
      expect(sdf.islandSdf(b.x, b.z)).toBeGreaterThan(0.8);
    }

    const cam = bay.computeCameraPose(
      bay.OPEN_WATER_ANCHOR.x,
      bay.OPEN_WATER_ANCHOR.z,
      bay.DEFAULT_ORBIT.yaw,
      bay.DEFAULT_ORBIT.pitch,
      0,
      393 / 852,
    );
    for (const b of bottles) {
      const p = bay.projectWorldPoint(b.x, 0.28, b.z, cam, 393, 852);
      expect(p.visible).toBe(true);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(393);
      expect(p.y).toBeGreaterThan(80);
      expect(p.y).toBeLessThan(852);
    }
  });
});

describe('Harbour buildings, urgency glow, and dock camera framing (#450 W5)', () => {
  it('floats safely off the Harbour dock and frames Lighthouse, Boathouse, and Harbour office inside 393x852', async () => {
    const bay = await import('../app/world/stage/bay');
    const sdf = await import('../app/world/stage/engine/sdf');

    expect(bay.isInHarbourZone(bay.HARBOUR_ANCHOR.x, bay.HARBOUR_ANCHOR.z)).toBe(true);
    expect(sdf.islandSdf(bay.HARBOUR_ANCHOR.x, bay.HARBOUR_ANCHOR.z)).toBeGreaterThan(0.8);

    const cam = bay.computeCameraPose(
      bay.HARBOUR_ANCHOR.x,
      bay.HARBOUR_ANCHOR.z,
      bay.DEFAULT_ORBIT.yaw,
      bay.DEFAULT_ORBIT.pitch,
      0,
      393 / 852,
    );
    expect(bay.HARBOUR_BUILDINGS).toHaveLength(3);
    for (const bld of bay.HARBOUR_BUILDINGS) {
      const p = bay.projectWorldPoint(bld.x, bld.y, bld.z, cam, 393, 852);
      expect(p.visible).toBe(true);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(393);
      expect(p.y).toBeGreaterThan(60);
      expect(p.y).toBeLessThan(852);
    }
  });

  it('lights Lighthouse with daily key check ahead of low allowance, Boathouse on missing templates, and Harbour office on unread reply', async () => {
    const scene = await import('../app/world/scene');
    const demo = await import('../api/demo');

    const withKeys = scene.harbourLit({
      sources: demo.DEMO_SOURCES,
      policy: demo.DEMO_POLICY,
      facts: demo.DEMO_FACTS,
      cvTemplates: { templates: [] },
      templates: { templates: [] },
      usage: {
        ...demo.DEMO_USAGE,
        freePlan: [
          {
            key: 'workers_ai_neurons',
            label: 'Workers AI neurons',
            value: 9500,
            limit: 10000,
            source: 'worker',
            percent: 95,
          },
        ],
        credentials: { checkedAt: '2026-12-16T06:00:00Z', lines: ['CF_API_TOKEN expires in 5 days'] },
      },
      accentLabel: 'Amber',
      unread: 3,
      replyUnread: true,
    });

    expect(withKeys.lighthouse).toBe('1 key needs you');
    expect(withKeys.boathouse).toBe('No CV template yet');
    expect(withKeys.office).toBe('A reply is waiting');

    const calm = scene.harbourLit({
      sources: {
        ...demo.DEMO_SOURCES,
        sources: demo.DEMO_SOURCES.sources.map((s) => ({
          ...s,
          last_scanned_at: '2026-12-16T05:00:00Z',
        })),
      },
      policy: demo.DEMO_POLICY,
      facts: demo.DEMO_FACTS,
      cvTemplates: {
        templates: [
          {
            id: 'cv-1',
            family: 'default',
            version: 1,
            text: 'CV',
            createdAt: '2026-12-01T00:00:00Z',
          },
        ],
      },
      templates: {
        templates: [
          {
            id: 't-1',
            family: 'default',
            version: 1,
            text: 'Note',
            createdAt: '2026-12-01T00:00:00Z',
          },
        ],
      },
      usage: demo.DEMO_USAGE,
      accentLabel: 'Amber',
      unread: 0,
      replyUnread: false,
    });
    expect(calm).toEqual({ lighthouse: null, boathouse: null, office: null });
  });
});

describe('Below and Seabed placements & 3-tier camera framing (#451 W6)', () => {
  it('places Reef Stones, Skill Weights, and Seabed items visible inside 393x852 viewport without breaking camera depth', async () => {
    const scene = await import('../app/world/scene');
    const demo = await import('../api/demo');

    const shallow = scene.shallowJobs(demo.DEMO_JOBS.jobs);
    const deep = scene.deepJobs(demo.DEMO_JOBS.jobs);
    const seabed = scene.seabedOf(demo.DEMO_JOBS.jobs, demo.DEMO_TRACKER.entries);

    const stones = placeReefStones(shallow.near);
    const weights = placeWeights(
      scene.weightsOf(deep.read.map((job) => ({ job, fit: demo.demoFit(job.id) }))),
    );
    const sunkItems = placeSeabedItems(seabed.shown);

    expect(stones).toHaveLength(1);
    expect(weights.length).toBeGreaterThanOrEqual(1);
    expect(sunkItems.length).toBeGreaterThanOrEqual(2);

    const belowCam = computeCameraPose(
      BELOW_ANCHOR.x,
      BELOW_ANCHOR.z,
      DEFAULT_ORBIT.yaw,
      DEFAULT_ORBIT.pitch,
      1,
      393 / 852,
    );
    const seabedCam = computeCameraPose(
      BELOW_ANCHOR.x,
      BELOW_ANCHOR.z,
      DEFAULT_ORBIT.yaw,
      DEFAULT_ORBIT.pitch,
      2,
      393 / 852,
    );

    expect(belowCam.eyeY).toBeLessThan(-0.5);
    expect(seabedCam.eyeY).toBeLessThan(-0.5);
    expect(seabedCam.targetY).toBeLessThan(belowCam.targetY);

    const pStone = projectWorldPoint(stones[0].x, stones[0].y + 0.2, stones[0].z, belowCam, 393, 852);
    expect(pStone.visible).toBe(true);
    expect(pStone.x).toBeGreaterThan(20);
    expect(pStone.x).toBeLessThan(373);

    const pWeight = projectWorldPoint(weights[0].x, weights[0].y + 0.25, weights[0].z, belowCam, 393, 852);
    expect(pWeight.visible).toBe(true);
    expect(pWeight.x).toBeGreaterThan(20);
    expect(pWeight.x).toBeLessThan(373);

    const pSeabed = projectWorldPoint(
      sunkItems[0].x,
      sunkItems[0].y + 0.14,
      sunkItems[0].z,
      seabedCam,
      393,
      852,
    );
    expect(pSeabed.visible).toBe(true);
    expect(pSeabed.x).toBeGreaterThan(20);
    expect(pSeabed.x).toBeLessThan(373);
  });
});

describe('Living light & search weather thresholds (#452 W7)', () => {
  it('computes calm, overdue swell (>= 3 due or >= 7d late), starry post-send night, and leviathan depth', async () => {
    const scene = await import('../app/world/scene');
    const now = new Date('2026-12-16T21:00:00Z');
    const isoDays = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();
    const mkApp = (id: string, stage: 'shortlisted' | 'applied', moved: number, due: number | null) => ({
      applicationId: `app-${id}`,
      jobId: id,
      company: 'Co',
      title: 'Eng',
      stage,
      matchScore: 80,
      lastActivityAt: isoDays(moved),
      nextFollowUpAt: due === null ? null : isoDays(due),
      notes: '',
    });

    // Calm when nothing due and no recent send
    expect(scene.weatherOf([mkApp('a', 'applied', -5, 2)], now)).toMatchObject({
      kind: 'calm',
      swell: 0,
      fog: 0,
      starry: false,
    });

    // Starry night when sent within 48h and nothing storm-due
    expect(scene.weatherOf([mkApp('b', 'applied', -0.5, 6)], now)).toMatchObject({
      kind: 'starry',
      swell: 0,
      fog: 0,
      starry: true,
    });

    // Overdue swell with 3+ due follow-ups even if sent recently
    expect(
      scene.weatherOf(
        [mkApp('1', 'applied', -0.2, -1), mkApp('2', 'applied', -4, -1), mkApp('3', 'applied', -5, -2)],
        now,
      ),
    ).toMatchObject({ kind: 'swell', swell: 1, fog: 1, starry: false });

    // Overdue swell with single follow-up >= 7 days late
    expect(scene.weatherOf([mkApp('late', 'applied', -14, -7)], now)).toMatchObject({
      kind: 'swell',
      swell: 1,
      fog: 1,
      overdueDays: 7,
    });

    // Leviathan rises gently from calm (-2.45) to swell (-1.65), staying underwater
    const calmPose = leviathanPose(2.5, 0);
    const swellPose = leviathanPose(2.5, 1);
    expect(swellPose[0].y).toBeGreaterThan(calmPose[0].y);
    expect(swellPose[0].y).toBeLessThan(-1.2);
  });
});

describe('Look-dev presets and live world tuning contract', () => {
  it('parses ?lookdev= query parameters deterministically with fallback to cove-night', () => {
    expect(parseLookdevParams('')).toBeNull();
    expect(parseLookdevParams('?debug=1')).toBeNull();

    const bare = parseLookdevParams('?lookdev=1');
    expect(bare?.preset.id).toBe('cove-night');
    expect(bare?.hideHud).toBe(true);
    expect(bare?.timeSec).toBe(bare?.preset.defaultTimeSec);

    const explicit = parseLookdevParams('?lookdev=harbour&t=12.5&hud=1');
    expect(explicit?.preset.id).toBe('harbour');
    expect(explicit?.timeSec).toBe(12.5);
    expect(explicit?.hideHud).toBe(false);
    expect(LOOKDEV_PRESETS.length).toBeGreaterThanOrEqual(5);
  });

  it('clamps tuning overrides cleanly and produces slower, heavier gliding with low accel/drag', () => {
    const clamped = mergeWorldTuning(DEFAULT_WORLD_TUNING, {
      boat: { topSpeed: 99, accel: -5, drag: 0.01 },
      ocean: { fogScale: 10 },
    });
    expect(clamped.boat.topSpeed).toBeLessThanOrEqual(8);
    expect(clamped.boat.accel).toBeGreaterThanOrEqual(0.5);
    expect(clamped.boat.drag).toBeGreaterThanOrEqual(0.2);
    expect(clamped.ocean.fogScale).toBeLessThanOrEqual(2.5);
    expect(DEFAULT_WORLD_TUNING.boat.topSpeed).toBe(4.35);

    const heavy = mergeWorldTuning(DEFAULT_WORLD_TUNING, {
      boat: { topSpeed: 2.2, accel: 1.6, drag: 0.65, turnRate: 2.0 },
    });
    let fastBoat = createBoatState();
    let heavyBoat = createBoatState();
    for (let i = 0; i < 20; i++) {
      fastBoat = stepBoat(
        fastBoat,
        { active: true, dx: 0, dy: -1 },
        null,
        DEFAULT_ORBIT.yaw,
        0.05,
        i * 0.05,
        0,
      );
      heavyBoat = stepBoat(
        heavyBoat,
        { active: true, dx: 0, dy: -1 },
        null,
        DEFAULT_ORBIT.yaw,
        0.05,
        i * 0.05,
        0,
        heavy.boat,
      );
    }
    expect(heavyBoat.speed).toBeLessThan(fastBoat.speed);

    // Release joystick: lower drag retains a larger fraction of momentum over 1s of coasting.
    const fastStart = fastBoat.speed;
    const heavyStart = heavyBoat.speed;
    for (let i = 0; i < 20; i++) {
      fastBoat = stepBoat(
        fastBoat,
        { active: false, dx: 0, dy: 0 },
        null,
        DEFAULT_ORBIT.yaw,
        0.05,
        1 + i * 0.05,
        0,
      );
      heavyBoat = stepBoat(
        heavyBoat,
        { active: false, dx: 0, dy: 0 },
        null,
        DEFAULT_ORBIT.yaw,
        0.05,
        1 + i * 0.05,
        0,
        heavy.boat,
      );
    }
    expect(heavyBoat.speed / heavyStart).toBeGreaterThan(fastBoat.speed / fastStart);
  });
});
