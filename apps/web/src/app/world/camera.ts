import {
  COLUMN_NAMES,
  COLUMN_TOP,
  H,
  type Place,
  PORT_WATER,
  ROW,
  ROW_NAMES,
  STOPS,
  W,
  WATER,
} from './scene';

/**
 * The camera that sails along the row, and rises or dives at the Surface. Pure maths first, then
 * a frame-rate-independent critically-damped spring engine that settles cleanly on both 60Hz and
 * 120Hz ProMotion screens.
 */

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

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
 * Where a released drag settles: a quarter of a step, or a flick that would carry it that far in
 * a quarter of a second, is enough to go on to the next stop.
 */
export function releaseTarget(
  pos: number,
  vel: number,
  startStop: number,
  stops: readonly number[],
  step: number,
): number {
  const pull = pos + vel * 0.25 - startStop;
  const target = Math.abs(pull) > step * 0.25 ? startStop + Math.sign(pull) * step : startStop;
  return clamp(target, Math.min(...stops), Math.max(...stops));
}

/** Near-critically-damped spring (zeta ~ 0.97) under the finger: a released drag settles decisively (~500-650ms). */
export const SPRING = { stiffness: 240, damping: 30, mass: 1, restDelta: 0.5, restSpeed: 4 };

/**
 * The calmer springs `go()` sails on (zeta ~ 0.98): about 1.3 s between neighbours along the row and
 * about 1.7 s up or down the column, slow enough to watch the lantern go down.
 */
export const TRAVEL = {
  x: { stiffness: 36, damping: 11.8 },
  y: { stiffness: 22, damping: 9.2 },
};

const SUB_STEP = 1 / 240;

/** One step of a damped spring (semi-implicit Euler). */
export function springStep(
  x: number,
  v: number,
  target: number,
  dt: number,
  spring: { stiffness: number; damping: number } = SPRING,
): { x: number; v: number } {
  const a = (-spring.stiffness * (x - target) - spring.damping * v) / SPRING.mass;
  const nv = v + a * dt;
  return { x: x + nv * dt, v: nv };
}

/** Subtle atmospheric mist between places on the row (peaking at <= 0.24 so scenery stays visible). */
export function mistAt(x: number, y: number): number {
  if (Math.abs(y) > 3) return 0;
  const d = Math.min(...ROW.map((r) => Math.abs(x - r)));
  return clamp(d / (W * 0.42), 0, 1) ** 1.35 * 0.24;
}

/** Gentle water darkening that deepens mid-dive without hiding scene details. */
export function diveTint(x: number, y: number): number {
  return Math.abs(x - 2 * W) > 4 ? 0 : Math.sin(Math.PI * clamp(y / H, 0, 1)) * 0.28;
}

/** How far the boat shrinks, and how far right it moves, to fit the Port's berth between the quay's signs. */
const DOCK_SCALE = 0.28;
const DOCK_SHIFT = 95;

/**
 * Where your boat rides, in art units from where it sits at the Surface. It stays on the screen's
 * water when sailing the row, eases down into the Port's berth as the camera nears the Port, and
 * rises or falls away with the camera up the Sky or down the column.
 */
export function boatPose(x: number, y: number, viewH: number): { dx: number; dy: number; scale: number } {
  const dock = Math.abs(y) < 1 ? 1 - clamp(x / W, 0, 1) : 0;
  return {
    dx: DOCK_SHIFT * dock,
    dy: -(y / H) * viewH + (PORT_WATER - WATER) * dock,
    scale: 1 - DOCK_SCALE * dock,
  };
}

/** A lean into the sail, in degrees, from the camera's sideways speed. */
export function boatLean(vx: number): number {
  return clamp(vx / 1200, -1, 1) * 2.5;
}

/**
 * The lantern's height on the screen as the camera dives, in art units: it hangs low at the
 * Surface and climbs the screen slowly, so it is still in view well into the Deep and only
 * leaves the top near the Seabed.
 */
export function lampScreenY(y: number): number {
  return 718 - y * 0.2476;
}

/**
 * The lantern's light: full through the Shallows, dimming as it sinks, and gone by the time the
 * camera rests in the Deep, so its line never crosses the Deep's cards.
 */
export function lampLight(y: number): number {
  return 1 - clamp((y - H) / H, 0, 1) ** 1.5;
}

export interface CamState {
  x: number;
  y: number;
  /** +1 sailing right, -1 sailing left. */
  dir: number;
  vx: number;
  vy: number;
  target: Place | null;
}

type Leg = { axis: 'x' | 'y'; to: number };
type Motion =
  | { kind: 'legs'; legs: Leg[]; done: () => void }
  | { kind: 'spring'; axis: 'x' | 'y'; target: number }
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
 * The camera. `go` glides with critically-damped springs (returning to the surface first when
 * crossing the row from the column), `drag` moves 1:1 under the finger, `release` lets momentum
 * carry onto the chosen stop, and `stop` halts immediately when touched.
 */
export function createCamera(start: Place, opts: { reduce: () => boolean; clock?: Clock }) {
  const clock = opts.clock ?? browserClock;
  const s: CamState = { x: STOPS[start].x, y: STOPS[start].y, dir: 1, vx: 0, vy: 0, target: null };
  const listeners = new Set<(s: CamState) => void>();
  let motion: Motion = null;
  let raf = 0;
  let prevT = 0;

  const emit = () => {
    for (const f of listeners) f(s);
  };
  const setPos = (axis: 'x' | 'y', v: number, vel: number) => {
    if (axis === 'x') {
      if (Math.abs(v - s.x) > 0.01) s.dir = v > s.x ? 1 : -1;
      s.x = v;
      s.vx = vel;
    } else {
      s.y = v;
      s.vy = vel;
    }
  };
  const getPos = (axis: 'x' | 'y') => (axis === 'x' ? s.x : s.y);
  const getVel = (axis: 'x' | 'y') => (axis === 'x' ? s.vx : s.vy);
  const atRest = (axis: 'x' | 'y', to: number) =>
    Math.abs(to - getPos(axis)) < SPRING.restDelta && Math.abs(getVel(axis)) < SPRING.restSpeed;

  /** Drops any legs already at rest on their target; returns false if nothing remains. */
  const dropCompleted = (legs: Leg[]): boolean => {
    while (legs.length && atRest(legs[0].axis, legs[0].to)) {
      const done = legs.shift();
      if (done) setPos(done.axis, done.to, 0);
    }
    return legs.length > 0;
  };

  const stepSpring = (
    axis: 'x' | 'y',
    to: number,
    dt: number,
    spring: { stiffness: number; damping: number } = SPRING,
  ): boolean => {
    let x = getPos(axis);
    let v = getVel(axis);
    const steps = Math.max(1, Math.ceil(dt / SUB_STEP));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) ({ x, v } = springStep(x, v, to, h, spring));
    if (Math.abs(v) < SPRING.restSpeed && Math.abs(x - to) < SPRING.restDelta) {
      setPos(axis, to, 0);
      return true;
    }
    setPos(axis, x, v);
    return false;
  };

  const tick = (t: number) => {
    raf = 0;
    const m = motion;
    if (!m) return;
    const dt = clamp((t - prevT) / 1000, 0, 0.05);
    prevT = t;

    if (m.kind === 'legs') {
      const leg = m.legs[0];
      if (dt > 0 && stepSpring(leg.axis, leg.to, dt, TRAVEL[leg.axis])) {
        m.legs.shift();
        if (!dropCompleted(m.legs)) {
          motion = null;
          s.target = null;
          emit();
          m.done();
          return;
        }
      }
    } else if (dt > 0 && stepSpring(m.axis, m.target, dt)) {
      motion = null;
      s.target = null;
    }

    emit();
    if (motion) raf = clock.frame(tick);
  };

  const run = () => {
    prevT = clock.now();
    if (!raf) raf = clock.frame(tick);
  };

  const stop = (keepVelocity = false) => {
    if (motion?.kind === 'legs') motion.done();
    motion = null;
    s.target = null;
    if (!keepVelocity) {
      s.vx = 0;
      s.vy = 0;
    }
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
    stop: () => stop(false),
    /** Jump straight to a place, as reduced motion does. */
    jump(to: Place) {
      stop(false);
      s.x = STOPS[to].x;
      s.y = STOPS[to].y;
      emit();
    },
    go(to: Place): Promise<void> {
      stop(true);
      const T = STOPS[to];
      if (opts.reduce()) {
        s.x = T.x;
        s.y = T.y;
        s.vx = 0;
        s.vy = 0;
        s.target = null;
        emit();
        return Promise.resolve();
      }
      const legs: Leg[] = [];
      // Crossing the row while up in the sky or dived: return to the surface first.
      if (Math.abs(s.x - T.x) > 1 && Math.abs(s.y) > 1) {
        legs.push({ axis: 'y', to: 0 });
      } else if (Math.abs(s.x - T.x) <= 1) {
        // Already aligned on the column: settle residual x momentum cleanly before vertical motion.
        s.vx = 0;
      }
      legs.push({ axis: 'x', to: T.x }, { axis: 'y', to: T.y });
      return new Promise<void>((res) => {
        if (!dropCompleted(legs)) {
          s.target = null;
          emit();
          res();
          return;
        }
        s.target = to;
        motion = { kind: 'legs', legs, done: res };
        run();
      });
    },
    drag(axis: 'x' | 'y', v: number) {
      stop(false);
      setPos(axis, v, 0);
      emit();
    },
    release(axis: 'x' | 'y', vel: number, target: number) {
      stop(false);
      if (opts.reduce()) {
        setPos(axis, target, 0);
        emit();
        return;
      }
      setPos(axis, getPos(axis), vel);
      s.target = nearest(axis === 'x' ? target : s.x, axis === 'y' ? target : s.y);
      motion = { kind: 'spring', axis, target };
      run();
    },
    dispose() {
      stop(false);
      listeners.clear();
    },
  };
}

export type Camera = ReturnType<typeof createCamera>;
