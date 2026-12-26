import { createHash } from 'node:crypto';
import { DEMO_JOBS } from '../../api/demo';
import { createCatchRing, isCatchSweetSpot, placeBuoys, stepCatchRing } from '../../app/world/stage/bay';
import { DOCK_APPROACH, DOCK_BOAT_POSE } from '../../app/world/stage/dockPose';
import {
  type BoatState,
  createBoatState,
  dockBoatWaterPose,
  HULL_RADIUS,
  type JoystickInput,
} from '../../app/world/stage/engine/boatController';
import { islandSdf } from '../../app/world/stage/engine/sdf';
import {
  WHARF_BLOCK,
  type WharfPoint,
  wharfClear,
  wharfRoute,
  wharfSegmentClear,
} from '../../app/world/stage/engine/wharfNavigation';
import {
  BoatTrait,
  BuoyEntityTrait,
  createBayWorld,
  disposeBayWorld,
  EnvironmentTrait,
  InputTrait,
  pulseBaySonar,
  SonarTrait,
  stepBayWorld,
  syncBuoyEntities,
} from '../../app/world/stage/engine/world';

export const REPLAY_HZ = 60;
const DT = 1 / REPLAY_HZ;
const STOP = { active: false, dx: 0, dy: 0 } as const;
export const VOYAGE_SEED = 0x51a17e;
const MAX_LEG_TICKS = 7200;
const MAX_TRAVEL_PER_TICK = 0.065;

type Control = { joy: JoystickInput; target: WharfPoint | null; camYaw: number; alignment?: number };
type Checkpoint = {
  label: string;
  tick: number;
  boat: BoatState;
  waterY: number;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const round = (value: number) => Math.round(value * 100) / 100;
const angleDelta = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

function requireInvariant(ok: boolean, reason: string): asserts ok {
  if (!ok) throw new Error(reason);
}

// Integer PRNG only picks environmental/input values: simulation remains production ECS.
function seededInputs(seed: number) {
  let word = seed >>> 0;
  const next = () => {
    word = (Math.imul(word, 1664525) + 1013904223) >>> 0;
    return word;
  };
  return {
    swell: (20 + (next() % 61)) / 100,
    camYaw: ((next() % 21) - 10) / 100,
  };
}

function replaySession(initial: BoatState, seed: number, wharfSolid = true) {
  const bay = createBayWorld();
  const { swell, camYaw } = seededInputs(seed);
  let tick = 0;
  let boat = initial;
  let maxTravel = 0;
  let minShore = Infinity;
  const checkpoints: Checkpoint[] = [];
  const trace: { tick: number; label: string; control: Control }[] = [];
  bay.boatEntity.set(BoatTrait, initial);
  bay.boatEntity.set(EnvironmentTrait, { timeSec: 0, dayMix: 0.5, swell, holdCount: 0, sentCount: 0 });

  function step(control: Control) {
    const before = boat;
    bay.boatEntity.set(InputTrait, { joy: control.joy, autoTarget: control.target, camYaw: control.camYaw });
    boat = stepBayWorld(bay, DT, ++tick * DT, [], false, wharfSolid, control.alignment);
    requireInvariant(
      Object.values(boat).every((value) => typeof value === 'boolean' || Number.isFinite(value)),
      `nonfinite at ${tick}`,
    );
    const travel = Math.hypot(boat.x - before.x, boat.z - before.z);
    maxTravel = Math.max(maxTravel, travel);
    minShore = Math.min(minShore, islandSdf(boat.x, boat.z));
    requireInvariant(travel <= MAX_TRAVEL_PER_TICK, `pose discontinuity at ${tick}: ${travel}`);
    requireInvariant(islandSdf(boat.x, boat.z) >= HULL_RADIUS - 0.001, `shore collision at ${tick}`);
    requireInvariant(wharfClear(boat) && wharfSegmentClear(before, boat), `swept wharf collision at ${tick}`);
    requireInvariant(
      Math.abs(boat.speed - Math.hypot(boat.vx, boat.vz)) < 1e-9,
      `velocity mismatch at ${tick}`,
    );
    requireInvariant(
      bay.boatEntity.get(EnvironmentTrait)?.timeSec === tick * DT,
      `clock mismatch at ${tick}`,
    );
  }

  function checkpoint(label: string) {
    const pose = dockBoatWaterPose(boat, tick * DT, swell, 1);
    requireInvariant(Object.values(pose).every(Number.isFinite), `nonfinite wave pose at ${tick}`);
    checkpoints.push({ label, tick, boat: { ...boat }, waterY: pose.y });
  }

  function manual(label: string, joy: JoystickInput, ticks: number, yaw = camYaw) {
    const control = { joy, target: null, camYaw: yaw };
    trace.push({ tick, label, control });
    for (let i = 0; i < ticks; i++) step(control);
    checkpoint(label);
  }

  // Fixture-only route sequencing, not a replacement for boatScene's visual mode/intent
  // orchestration. The production visibility router and real ECS drive each waypoint.
  function navigate(label: string, target: WharfPoint, alignment?: number, maxTicks = MAX_LEG_TICKS) {
    const route = wharfRoute(boat, target);
    requireInvariant(route !== null, `route rejected: ${label}`);
    for (const [i, waypoint] of route.entries()) {
      const final = i === route.length - 1;
      const align = final ? alignment : undefined;
      const control = { joy: STOP, target: waypoint, camYaw, alignment: align };
      trace.push({ tick, label: `${label}:${i}`, control });
      let arrived = false;
      for (let n = 0; n < maxTicks; n++) {
        step(control);
        if (
          Math.hypot(boat.x - waypoint.x, boat.z - waypoint.z) <= (align === undefined ? 0.18 : 0.004) &&
          (align === undefined || (boat.speed <= 0.025 && angleDelta(boat.yaw, align) <= 0.004))
        ) {
          arrived = true;
          break;
        }
      }
      requireInvariant(arrived, `unreached waypoint: ${label}:${i}`);
    }
    checkpoint(label);
  }

  function receipt(scenario: string, roleId: string | null = null, strikeTick: number | null = null) {
    const sample = checkpoints.map(({ label, tick, boat, waterY }) => ({
      label,
      tick,
      x: round(boat.x),
      z: round(boat.z),
      yaw: round(boat.yaw),
      speed: round(boat.speed),
      pitch: round(boat.pitch),
      roll: round(boat.roll),
      waterY: round(waterY),
    }));
    const body = {
      schema: 1,
      scenario,
      seed,
      hz: REPLAY_HZ,
      initial,
      clockStart: 0,
      collision: { wharfSolid, openSea: false, kitFields: 0 },
      swell,
      camYaw,
      roleId,
      strikeTick,
      tick,
      trace,
      checkpoints: sample,
      maxTravel: round(maxTravel),
      minShore: round(minShore),
    };
    // Hash the explicit command stream and coarse receipt separately. Cross-engine numeric
    // agreement is also checked against tolerances in the test, not inferred from a digest.
    return {
      ...body,
      traceHash: digest(trace),
      receiptHash: digest(body),
      rawCheckpoints: checkpoints,
      rawMetrics: { maxTravel, minShore },
    };
  }
  return {
    bay,
    checkpoint,
    manual,
    navigate,
    receipt,
    boat: () => boat,
    dispose: () => disposeBayWorld(bay),
  };
}

export function replayVoyage(seed = VOYAGE_SEED) {
  const run = replaySession({ ...createBoatState(), ...DOCK_BOAT_POSE }, seed);
  try {
    run.checkpoint('berth-start');
    const job = { ...DEMO_JOBS.jobs[0], id: 'fixture-voyage-role', matchScore: 91 };
    const [buoy] = placeBuoys([job]);
    syncBuoyEntities(run.bay, [buoy]);
    requireInvariant(
      run.bay.buoyEntities.get(job.id)?.get(BuoyEntityTrait)?.id === job.id,
      'buoy identity lost',
    );
    run.navigate('fishing-float', { x: buoy.x, z: buoy.z });
    requireInvariant(
      Math.hypot(run.boat().x - buoy.x, run.boat().z - buoy.z) < 0.18,
      'cast from outside float arrival',
    );
    pulseBaySonar(run.bay, true);

    let ring = createCatchRing(buoy.job, buoy.highFit);
    requireInvariant(!isCatchSweetSpot(ring), 'early strike should miss');
    const strikeTick = 60;
    for (let i = 0; i < strikeTick; i++) ring = stepCatchRing(ring, DT);
    requireInvariant(isCatchSweetSpot(ring), 'fixed strike missed');
    requireInvariant(ring.job.id === job.id, 'caught role changed');
    run.manual('cast-clock', STOP, strikeTick);
    requireInvariant((run.bay.boatEntity.get(SonarTrait)?.radius ?? 0) > 0.4, 'sonar did not progress');

    // Detour crosses the filled wharf's straight line and must actually sail around it.
    const openWater = { x: 14.5, z: 10.5 };
    requireInvariant(!wharfSegmentClear(run.boat(), openWater), 'detour fixture no longer crosses wharf');
    run.navigate('open-water', openWater);
    run.manual('manual-helm', { active: true, dx: 0.6, dy: -0.8 }, 90);
    run.manual('release', STOP, 240);
    requireInvariant(run.boat().speed < 0.06, 'released helm did not coast down');
    run.navigate('approach', DOCK_APPROACH);
    run.navigate('berth-end', DOCK_BOAT_POSE, DOCK_BOAT_POSE.yaw);
    const boat = run.boat();
    requireInvariant(
      Math.hypot(boat.x - DOCK_BOAT_POSE.x, boat.z - DOCK_BOAT_POSE.z) <= 0.004,
      'false berth arrival',
    );
    requireInvariant(
      boat.speed <= 0.025 && angleDelta(boat.yaw, DOCK_BOAT_POSE.yaw) <= 0.004,
      'unaligned berth',
    );
    return run.receipt('berth-float-detour-return', job.id, strikeTick);
  } finally {
    run.dispose();
  }
}

export function replayWharfImpact(wharfSolid = true, seed = VOYAGE_SEED) {
  const run = replaySession({ ...createBoatState(), x: -6, z: -1, yaw: 0 }, seed, wharfSolid);
  try {
    run.manual('head-on', { active: true, dx: 1, dy: 0 }, 180, 0);
    requireInvariant(
      Math.abs(run.boat().x - WHARF_BLOCK.minX) <= MAX_TRAVEL_PER_TICK,
      'fixture did not contact wharf',
    );
    requireInvariant(run.boat().speed < 0.1, 'inward helm velocity not removed');
    run.manual('swept-turn', { active: true, dx: 1, dy: 0.35 }, 180, Math.PI / 3);
    return run.receipt('wharf-impact-turn');
  } finally {
    run.dispose();
  }
}

export function rejectRoute(target: WharfPoint, maxTicks = MAX_LEG_TICKS) {
  const run = replaySession({ ...createBoatState(), ...DOCK_BOAT_POSE }, VOYAGE_SEED);
  try {
    run.navigate('negative', target, undefined, maxTicks);
  } finally {
    run.dispose();
  }
}
