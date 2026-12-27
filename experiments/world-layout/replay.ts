// Shared offline/mandatory-test harness. Never imported by game code.
import { type CoastPoint, distance } from '../../apps/web/src/app/world/content/coastGeometry.ts';
import type { CoastMotionResolver } from '../../apps/web/src/app/world/content/expandedCoast.ts';
import { createBoatState, stepBoat } from '../../apps/web/src/app/world/stage/engine/boatController.ts';
import { DEFAULT_WORLD_TUNING } from '../../apps/web/src/app/world/stage/engine/worldConfig.ts';

type ReplayOptions = {
  dt: number;
  markerRing: number;
  berthResidual: number;
  berthSpeed: number;
  hullRadius: number;
  sweep: (a: CoastPoint, b: CoastPoint, radius: number) => string | null;
  motion?: CoastMotionResolver;
  startYaw?: number;
  arrivalYaw?: number;
};
export function replayVoyage(path: readonly CoastPoint[], opts: ReplayOptions) {
  const p0 = path[0];
  let boat = {
    ...createBoatState(),
    x: p0[0],
    z: p0[1],
    yaw: opts.startYaw ?? Math.atan2(-(path[1][1] - p0[1]), path[1][0] - p0[0]),
  };
  let index = 1,
    start: number | null = null;
  for (let tick = 1; tick <= 60 * 220; tick++) {
    let target = path[index];
    if (index < path.length - 1 && distance([boat.x, boat.z], target) < 0.7) target = path[++index];
    const final = index === path.length - 1,
      previous: CoastPoint = [boat.x, boat.z];
    boat = stepBoat(
      boat,
      { active: false, dx: 0, dy: 0 },
      { x: target[0], z: target[1] },
      0,
      opts.dt,
      (tick - 1) * opts.dt,
      0.2,
      DEFAULT_WORLD_TUNING.boat,
      [],
      !opts.motion,
      false,
      final ? opts.arrivalYaw : undefined,
      opts.motion,
    );
    const next: CoastPoint = [boat.x, boat.z],
      hit = opts.sweep(previous, next, opts.hullRadius);
    if (hit) return { hit, ticks: tick };
    if (start === null && distance(next, p0) > opts.markerRing) start = tick;
    const residual = distance(next, target);
    const arrived =
      opts.arrivalYaw === undefined
        ? residual <= opts.markerRing
        : residual < opts.berthResidual &&
          boat.speed < opts.berthSpeed &&
          Math.abs(Math.sin(boat.yaw - opts.arrivalYaw)) < 0.002 &&
          Math.cos(boat.yaw - opts.arrivalYaw) > 0;
    if (final && arrived)
      return {
        hit: null,
        ticks: tick,
        timedTicks: start === null ? null : tick - start,
        residual,
        speed: boat.speed,
      };
  }
  throw Error('route timeout');
}
