import { createWorld, type Entity, trait, type World } from 'koota';
import type { BayBuoy } from '../bay';
import { type BoatState, createBoatState, type JoystickInput, stepBoat } from './boatController';
import { createSonarState, type SonarState, stepSonar, triggerSonar } from './sonar';
import { DEFAULT_WORLD_TUNING, type WorldTuning } from './worldConfig';

/**
 * Koota ECS world (`ADR-049`) isolating 60 Hz 3D simulation state (`BoatTrait`, `InputTrait`,
 * `EnvironmentTrait`, `TelemetryTrait`, `SonarTrait`, `TuningTrait`, `BuoyEntityTrait`) from React.
 *
 * Pure TypeScript + `koota` — zero `three` imports.
 */

export const BoatTrait = trait<() => BoatState>(() => createBoatState());

export const InputTrait = trait(() => ({
  joy: { active: false, dx: 0, dy: 0 } as JoystickInput,
  autoTarget: null as { x: number; z: number } | null,
  camYaw: -0.22,
}));

export const EnvironmentTrait = trait(() => ({
  timeSec: 0,
  dayMix: 0,
  swell: 0,
  holdCount: 0,
  sentCount: 0,
}));

export const TuningTrait = trait<() => WorldTuning>(() => ({
  boat: { ...DEFAULT_WORLD_TUNING.boat },
  ocean: { ...DEFAULT_WORLD_TUNING.ocean },
}));

export const TelemetryTrait = trait(() => ({
  fps: 0,
  frameMs: 16.6,
  dpr: 1,
  drawCalls: 0,
  paused: false,
}));

export const SonarTrait = trait<() => SonarState>(() => createSonarState());

export const BuoyEntityTrait = trait(() => ({
  id: '',
  x: 0,
  z: 0,
  highFit: false,
  slotIndex: 0,
}));

export type BayWorld = {
  world: World;
  boatEntity: Entity;
  buoyEntities: Map<string, Entity>;
};

export function createBayWorld(): BayWorld {
  const world = createWorld();
  const boatEntity = world.spawn(
    BoatTrait,
    InputTrait,
    EnvironmentTrait,
    TuningTrait,
    TelemetryTrait,
    SonarTrait,
  );
  return {
    world,
    boatEntity,
    buoyEntities: new Map(),
  };
}

export function syncBuoyEntities(bay: BayWorld, buoys: readonly BayBuoy[]): void {
  const keep = new Set(buoys.map((b) => b.id));
  for (const [id, ent] of bay.buoyEntities) {
    if (!keep.has(id)) {
      ent.destroy();
      bay.buoyEntities.delete(id);
    }
  }
  for (const b of buoys) {
    const existing = bay.buoyEntities.get(b.id);
    if (existing) {
      existing.set(BuoyEntityTrait, {
        id: b.id,
        x: b.x,
        z: b.z,
        highFit: b.highFit,
        slotIndex: b.slotIndex,
      });
    } else {
      const ent = bay.world.spawn(
        BuoyEntityTrait({
          id: b.id,
          x: b.x,
          z: b.z,
          highFit: b.highFit,
          slotIndex: b.slotIndex,
        }),
      );
      bay.buoyEntities.set(b.id, ent);
    }
  }
}

export function pulseBaySonar(bay: BayWorld, force = false): SonarState {
  const boat = bay.boatEntity.get(BoatTrait) ?? createBoatState();
  const cur = bay.boatEntity.get(SonarTrait) ?? createSonarState();
  const next = triggerSonar(cur, boat.x, boat.z, force);
  bay.boatEntity.set(SonarTrait, next);
  return next;
}

export function stepBayWorld(
  bay: BayWorld,
  dt: number,
  elapsedSec: number,
  fields: readonly import('./collision').KitCollision[] = [],
  openSea = false,
  wharfSolid = false,
  arrivalYaw?: number,
): BoatState {
  const curBoat = bay.boatEntity.get(BoatTrait);
  const input = bay.boatEntity.get(InputTrait);
  const env = bay.boatEntity.get(EnvironmentTrait);
  const tuning = bay.boatEntity.get(TuningTrait) ?? DEFAULT_WORLD_TUNING;
  if (!curBoat || !input || !env) return createBoatState();

  const nextBoat = stepBoat(
    curBoat,
    input.joy,
    input.autoTarget,
    input.camYaw,
    dt,
    elapsedSec,
    env.swell,
    tuning.boat,
    fields,
    openSea,
    wharfSolid,
    arrivalYaw,
  );
  bay.boatEntity.set(BoatTrait, nextBoat);
  bay.boatEntity.set(EnvironmentTrait, { ...env, timeSec: elapsedSec });

  const curSonar = bay.boatEntity.get(SonarTrait);
  if (curSonar) {
    bay.boatEntity.set(SonarTrait, stepSonar(curSonar, dt));
  }
  return nextBoat;
}

export function disposeBayWorld(bay: BayWorld): void {
  bay.buoyEntities.clear();
  bay.world.reset();
}
