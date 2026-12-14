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

/** How much of the finger's pull past an end the world gives at first (a sixth), easing off from there. */
export const PULL = 1 / 6;
/**
 * The most the world ever gives past an end, in camera units: along the row, and up or down the
 * column. Each is under the art's overhang past the end panels (80 units sideways, 40 up and down,
 * `svgBox`), so a pull never shows more than the picture, however far the finger goes.
 */
export const GIVE = { x: 56, y: 32 } as const;

/**
 * Past either end the world gives a sixth of the pull at first, then less and less, and never more
 * than `give`: held rather than walled, and never past the edge of the art.
 */
export function rubber(v: number, lo: number, hi: number, give: number): number {
  const soft = (over: number) => give * (1 - Math.exp((-over * PULL) / give));
  if (v < lo) return lo - soft(lo - v);
  if (v > hi) return hi + soft(v - hi);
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

export type Spring = { stiffness: number; damping: number };

/**
 * The one spring every glide sails on, a sign tap and a released swipe alike (zeta ~ 0.98): about
 * 1.6 s between neighbours along the row and about 2 s up or down the column, slow enough to watch
 * the lantern go down.
 */
export const TRAVEL: { x: Spring; y: Spring } = {
  x: { stiffness: 36, damping: 11.8 },
  y: { stiffness: 22, damping: 9.2 },
};

/** A glide has landed once it is this close (art units) and this slow (art units per second). */
export const REST = { delta: 0.5, speed: 4 };

/** How long (s) a glide takes to build its spring up from nothing, so it eases away instead of jerking. */
export const SOFT_START = 0.35;

/** How much of the spring a glide has `t` seconds in (smoothstep from 0 to 1 over `SOFT_START`). */
export function softStart(t: number): number {
  const u = clamp(t / SOFT_START, 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * The speed a released swipe hands its glide: the finger's own, up to six tenths of the speed that
 * would just reach the stop without passing it, so even a hard flick lands long with no bounce.
 */
export function seedSpeed(pos: number, vel: number, to: number, spring: Spring): number {
  const most = 0.6 * Math.sqrt(spring.stiffness) * Math.abs(to - pos);
  return Math.sign(vel) * Math.min(Math.abs(vel), most);
}

const SUB_STEP = 1 / 240;

/**
 * One step of a damped spring (semi-implicit Euler). `ramp` (0 to 1) scales the stiffness, and the
 * damping by its square root, so the spring keeps its damping ratio while it builds up and a seeded
 * speed carries on instead of being braked.
 */
export function springStep(
  x: number,
  v: number,
  target: number,
  dt: number,
  spring: Spring,
  ramp = 1,
): { x: number; v: number } {
  const a = -ramp * spring.stiffness * (x - target) - Math.sqrt(ramp) * spring.damping * v;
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

/**
 * The boat's lantern on landing: it swings on on the way the boat was going (`dir`, 1 or -1), then
 * back and forth with less each time, until it hangs still. Degrees at each keyframe offset.
 */
export const LANTERN_SWING = [
  { offset: 0, deg: 7 },
  { offset: 0.3, deg: -4.4 },
  { offset: 0.55, deg: 2.6 },
  { offset: 0.78, deg: -1.2 },
  { offset: 1, deg: 0 },
] as const;
/** How long (ms) the swing takes to settle. */
export const LANTERN_SWING_MS = 1800;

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
/** The legs still to sail, seconds into the current one, and what to call on arrival or when stopped. */
type Motion = { legs: Leg[]; t: number; done: () => void } | null;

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
    Math.abs(to - getPos(axis)) < REST.delta && Math.abs(getVel(axis)) < REST.speed;

  /**
   * Drops any legs already at rest on their target, then readies the next one: whatever speed the
   * camera carries on its axis seeds the glide, capped so it cannot overshoot. Returns false if
   * nothing remains.
   */
  const nextLeg = (legs: Leg[]): boolean => {
    while (legs.length && atRest(legs[0].axis, legs[0].to)) {
      const done = legs.shift();
      if (done) setPos(done.axis, done.to, 0);
    }
    const leg = legs[0];
    if (!leg) return false;
    const pos = getPos(leg.axis);
    setPos(leg.axis, pos, seedSpeed(pos, getVel(leg.axis), leg.to, TRAVEL[leg.axis]));
    return true;
  };

  /** Steps the leg `dt` seconds on from `t0` seconds into it; true once it has landed. */
  const stepLeg = ({ axis, to }: Leg, t0: number, dt: number): boolean => {
    let x = getPos(axis);
    let v = getVel(axis);
    const steps = Math.max(1, Math.ceil(dt / SUB_STEP));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) ({ x, v } = springStep(x, v, to, h, TRAVEL[axis], softStart(t0 + i * h)));
    if (Math.abs(v) < REST.speed && Math.abs(x - to) < REST.delta) {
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

    if (dt > 0) {
      const landed = stepLeg(m.legs[0], m.t, dt);
      m.t += dt;
      if (landed) {
        m.legs.shift();
        m.t = 0;
        if (!nextLeg(m.legs)) {
          motion = null;
          s.target = null;
          emit();
          m.done();
          return;
        }
      }
    }

    emit();
    if (motion) raf = clock.frame(tick);
  };

  /** Sets off on the legs: names the destination to listeners at once, before the first frame moves. */
  const sail = (legs: Leg[], target: Place, done: () => void) => {
    s.target = target;
    motion = { legs, t: 0, done };
    emit();
    prevT = clock.now();
    if (!raf) raf = clock.frame(tick);
  };

  const stop = (keepVelocity = false) => {
    motion?.done();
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
        if (!nextLeg(legs)) {
          s.target = null;
          emit();
          res();
          return;
        }
        sail(legs, to, res);
      });
    },
    drag(axis: 'x' | 'y', v: number) {
      stop(false);
      setPos(axis, v, 0);
      emit();
    },
    /** A released swipe glides on the same spring as a tap, seeded with the finger's speed. */
    release(axis: 'x' | 'y', vel: number, target: number) {
      stop(false);
      if (opts.reduce()) {
        setPos(axis, target, 0);
        emit();
        return;
      }
      setPos(axis, getPos(axis), vel);
      const legs: Leg[] = [{ axis, to: target }];
      const place = nearest(axis === 'x' ? target : s.x, axis === 'y' ? target : s.y);
      if (!nextLeg(legs)) {
        emit();
        return;
      }
      sail(legs, place, () => {});
    },
    dispose() {
      stop(false);
      listeners.clear();
    },
  };
}

export type Camera = ReturnType<typeof createCamera>;
