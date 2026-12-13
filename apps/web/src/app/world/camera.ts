import { COLUMN_NAMES, COLUMN_TOP, H, type Place, ROW, ROW_NAMES, STOPS, W } from './world';

/**
 * The camera that sails along the row, and rises or dives at the Surface. Pure maths first, then a small
 * engine that runs one requestAnimationFrame loop and tells its listeners where it is. No
 * animation library: a cubic-bezier tween for trips and a spring for releases.
 */

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** CSS cubic-bezier(x1, y1, x2, y2) as a function of progress 0 to 1. */
export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sy = (u: number) => ((ay * u + by) * u + cy) * u;
  const dx = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 8; i++) {
      const e = sx(u) - t;
      if (Math.abs(e) < 1e-6) break;
      const d = dx(u);
      if (Math.abs(d) < 1e-6) break;
      u -= e / d;
    }
    u = clamp(u, 0, 1);
    return sy(u);
  };
}

/** Trips start gently and settle slowly. */
export const easeTravel = bezier(0.5, 0, 0.18, 1);

/** Seconds a trip of this many units takes: about 1.33 s from one place to the next, 1.73 s at most. */
export function travelSeconds(dist: number): number {
  return Math.min(1.73, 0.93 + (Math.abs(dist) / W) * 0.4);
}

/** The place nearest the camera: off the row by more than half a screen is a place on the column, otherwise the nearest stop on the row. */
export function nearest(x: number, y: number): Place {
  if (Math.abs(y) > H / 2)
    return COLUMN_NAMES[clamp(Math.round((y - COLUMN_TOP) / H), 0, COLUMN_NAMES.length - 1)];
  return ROW_NAMES[clamp(Math.round(x / W), 0, ROW_NAMES.length - 1)];
}

/** Past either end the world gives a quarter of the pull, so it feels held rather than walled. */
export function rubber(v: number, lo: number, hi: number): number {
  if (v < lo) return lo - (lo - v) * 0.25;
  if (v > hi) return hi + (v - hi) * 0.25;
  return v;
}

/**
 * Where a released drag settles: a little more than a quarter of a step, or a flick that would
 * carry it that far in a third of a second, is enough to go on to the next stop.
 */
export function releaseTarget(
  pos: number,
  vel: number,
  startStop: number,
  stops: readonly number[],
  step: number,
): number {
  const pull = pos + vel * 0.32 - startStop;
  const target = Math.abs(pull) > step * 0.28 ? startStop + Math.sign(pull) * step : startStop;
  return clamp(target, Math.min(...stops), Math.max(...stops));
}

export const SPRING = { stiffness: 36, damping: 15, mass: 1, restDelta: 0.4, restSpeed: 3 };

/** One step of a damped spring (semi-implicit Euler). */
export function springStep(x: number, v: number, target: number, dt: number): { x: number; v: number } {
  const a = (-SPRING.stiffness * (x - target) - SPRING.damping * v) / SPRING.mass;
  const nv = v + a * dt;
  return { x: x + nv * dt, v: nv };
}

/** How thick the fog is between places on the row: none at a stop, thickest halfway. None off the row. */
export function fogAt(x: number, y: number): number {
  if (Math.abs(y) > 3) return 0;
  const d = Math.min(...ROW.map((r) => Math.abs(x - r)));
  return clamp(d / (W * 0.42), 0, 1) ** 1.25;
}

/** The dark that deepens halfway down the dive and lifts at the Shallows. */
export function diveTint(x: number, y: number): number {
  return Math.abs(x - 2 * W) > 4 ? 0 : Math.sin(Math.PI * clamp(y / H, 0, 1)) * 0.7;
}

/** Where your boat sits in the fog: it crosses the screen once per leg. */
export function fogBoatX(x: number): number {
  const f = (((x % W) + W) % W) / W;
  return 80 + f * 150;
}

export interface CamState {
  x: number;
  y: number;
  /** +1 sailing right, -1 sailing left. */
  dir: number;
}

type Leg = { axis: 'x' | 'y'; to: number; from: number; start: number; dur: number };
type Motion =
  | { kind: 'legs'; legs: Leg[]; done: () => void }
  | { kind: 'spring'; axis: 'x' | 'y'; v: number; target: number }
  | null;

export interface Clock {
  now: () => number;
  frame: (f: (t: number) => void) => number;
  cancel: (id: number) => void;
}

const browserClock: Clock = {
  now: () => performance.now(),
  frame: (f) => requestAnimationFrame(f),
  cancel: (id) => cancelAnimationFrame(id),
};

/**
 * The camera. `go` sails to a place (back to the surface first when it has to cross the row from the column),
 * `drag` moves it under the finger, `release` lets a spring settle it, `stop` holds it where
 * it is. With `reduce` set, every trip is an instant jump.
 */
export function createCamera(start: Place, opts: { reduce: () => boolean; clock?: Clock }) {
  const clock = opts.clock ?? browserClock;
  const s: CamState = { x: STOPS[start].x, y: STOPS[start].y, dir: 1 };
  const listeners = new Set<(s: CamState) => void>();
  let motion: Motion = null;
  let raf = 0;

  const emit = () => {
    for (const f of listeners) f(s);
  };
  const set = (axis: 'x' | 'y', v: number) => {
    if (axis === 'x') {
      if (Math.abs(v - s.x) > 0.01) s.dir = v > s.x ? 1 : -1;
      s.x = v;
    } else s.y = v;
  };

  /** Starts the first leg that has somewhere to go, dropping the rest. False when none is left. */
  const begin = (legs: Leg[], t: number): boolean => {
    while (legs.length) {
      const leg = legs[0];
      leg.from = leg.axis === 'x' ? s.x : s.y;
      if (Math.abs(leg.to - leg.from) >= 1) {
        leg.start = t;
        leg.dur = travelSeconds(leg.to - leg.from);
        return true;
      }
      set(leg.axis, leg.to);
      legs.shift();
    }
    return false;
  };

  const tick = (t: number) => {
    raf = 0;
    const m = motion;
    if (!m) return;
    if (m.kind === 'legs') {
      const leg = m.legs[0];
      const p = clamp((t - leg.start) / (leg.dur * 1000), 0, 1);
      set(leg.axis, leg.from + (leg.to - leg.from) * easeTravel(p));
      if (p >= 1) {
        m.legs.shift();
        if (!begin(m.legs, t)) {
          motion = null;
          emit();
          m.done();
          return;
        }
      }
    } else {
      let x = m.axis === 'x' ? s.x : s.y;
      let v = m.v;
      // Fixed small steps keep the spring stable on a slow frame.
      const steps = 4;
      for (let i = 0; i < steps; i++) ({ x, v } = springStep(x, v, m.target, 1 / 60 / steps));
      m.v = v;
      if (Math.abs(v) < SPRING.restSpeed && Math.abs(x - m.target) < SPRING.restDelta) {
        x = m.target;
        motion = null;
      }
      set(m.axis, x);
    }
    emit();
    if (motion) raf = clock.frame(tick);
  };

  const run = () => {
    if (!raf) raf = clock.frame(tick);
  };

  const stop = () => {
    if (motion?.kind === 'legs') motion.done();
    motion = null;
    if (raf) clock.cancel(raf);
    raf = 0;
  };

  return {
    get: (): CamState => ({ ...s }),
    subscribe(f: (s: CamState) => void) {
      listeners.add(f);
      f(s);
      return () => void listeners.delete(f);
    },
    stop,
    /** Jump straight to a place, as reduced motion does. */
    jump(to: Place) {
      stop();
      s.x = STOPS[to].x;
      s.y = STOPS[to].y;
      emit();
    },
    go(to: Place): Promise<void> {
      stop();
      const T = STOPS[to];
      if (opts.reduce()) {
        s.x = T.x;
        s.y = T.y;
        emit();
        return Promise.resolve();
      }
      const leg = (axis: 'x' | 'y', to: number): Leg => ({ axis, to, from: 0, start: 0, dur: 0 });
      const legs: Leg[] = [];
      // Crossing the row while up in the sky or dived: come back to the surface first.
      if (Math.abs(s.x - T.x) > 1 && Math.abs(s.y) > 1) legs.push(leg('y', 0));
      legs.push(leg('x', T.x), leg('y', T.y));
      return new Promise<void>((res) => {
        if (!begin(legs, clock.now())) {
          emit();
          res();
          return;
        }
        motion = { kind: 'legs', legs, done: res };
        run();
      });
    },
    drag(axis: 'x' | 'y', v: number) {
      stop();
      set(axis, v);
      emit();
    },
    release(axis: 'x' | 'y', vel: number, target: number) {
      stop();
      if (opts.reduce()) {
        set(axis, target);
        emit();
        return;
      }
      motion = { kind: 'spring', axis, v: vel, target };
      run();
    },
    dispose() {
      stop();
      listeners.clear();
    },
  };
}

export type Camera = ReturnType<typeof createCamera>;
