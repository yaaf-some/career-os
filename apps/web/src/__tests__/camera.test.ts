import { describe, expect, it } from 'vitest';
import {
  boatLean,
  boatPose,
  type CamState,
  type Clock,
  createCamera,
  diveTint,
  lampLight,
  lampScreenY,
  mistAt,
  nearest,
  releaseTarget,
  rubber,
  SPRING,
  springStep,
  TRAVEL,
} from '../app/world/camera';
import { H, PORT_WATER, W, WATER } from '../app/world/scene';

/** A clock the test moves by hand: each step runs the one frame waiting, as the browser would. */
function fakeClock() {
  let now = 0;
  let waiting: ((t: number) => void) | null = null;
  let id = 0;
  const clock: Clock = {
    now: () => now,
    frame: (f) => {
      waiting = f;
      return ++id;
    },
    cancel: () => {
      waiting = null;
    },
  };
  const step = (ms: number) => {
    now += ms;
    const f = waiting;
    waiting = null;
    f?.(now);
  };
  /** Runs frames stepMs apart until nothing is waiting (or 10 s), returning total ms. */
  const settle = (stepMs = 16) => {
    const start = now;
    for (let i = 0; i < 625 && waiting; i++) step(stepMs);
    return now - start;
  };
  return { clock, step, settle, pending: () => waiting !== null };
}

describe('camera helpers', () => {
  it('configures near-critically-damped spring constants and steps toward target', () => {
    const dampingRatio = SPRING.damping / (2 * Math.sqrt(SPRING.stiffness * SPRING.mass));
    expect(dampingRatio).toBeGreaterThan(0.9);
    expect(dampingRatio).toBeLessThan(1.05);
    const next = springStep(2 * W, 0, W, 1 / 240);
    expect(next.x).toBeLessThan(2 * W);
    expect(next.v).toBeLessThan(0);
  });

  it('keeps the travel springs near critical damping and slower than the drag spring', () => {
    for (const axis of ['x', 'y'] as const) {
      const { stiffness, damping } = TRAVEL[axis];
      const ratio = damping / (2 * Math.sqrt(stiffness));
      expect(ratio).toBeGreaterThan(0.9);
      expect(ratio).toBeLessThan(1.05);
      expect(stiffness).toBeLessThan(SPRING.stiffness / 4);
    }
    // The column is calmer than the row, so the lantern can be followed down.
    expect(TRAVEL.y.stiffness).toBeLessThan(TRAVEL.x.stiffness);
  });

  it('rides the boat on the screen water, berths it at the Port, and sinks it away with the dive', () => {
    const at = (x: number, y: number) => boatPose(x, y, H);
    expect(at(2 * W, 0)).toEqual({ dx: 0, dy: 0, scale: 1 });
    expect(at(W, 0)).toEqual({ dx: 0, dy: 0, scale: 1 });
    expect(at(4 * W, 0)).toEqual({ dx: 0, dy: 0, scale: 1 });
    const port = at(0, 0);
    expect(port.dy).toBe(PORT_WATER - WATER);
    expect(port.scale).toBeLessThan(0.8);
    expect(port.dx).toBeGreaterThan(0);
    const half = at(W / 2, 0);
    expect(half.dy).toBeCloseTo((PORT_WATER - WATER) / 2);
    expect(half.scale).toBeGreaterThan(port.scale);
    expect(at(2 * W, -H).dy).toBe(H);
    expect(at(2 * W, H).dy).toBe(-H);
    // On a taller screen the art is taller, and so is the distance the boat falls away.
    expect(boatPose(2 * W, -H, H * 1.2).dy).toBeCloseTo(H * 1.2);
  });

  it('leans the boat into the sail by a few degrees at most', () => {
    expect(boatLean(0)).toBe(0);
    expect(boatLean(600)).toBeCloseTo(1.25);
    expect(boatLean(-5000)).toBe(-2.5);
  });

  it('keeps the lantern in view into the Deep and dims it as it goes down', () => {
    expect(lampScreenY(0)).toBe(718);
    expect(lampScreenY(H)).toBeGreaterThan(400);
    // At the Deep it is still on the screen, in its upper half.
    expect(lampScreenY(2 * H)).toBeGreaterThan(100);
    expect(lampScreenY(2 * H)).toBeLessThan(H / 2);
    expect(lampLight(0)).toBe(1);
    expect(lampLight(H)).toBe(1);
    expect(lampLight(1.5 * H)).toBeGreaterThan(0.5);
    expect(lampLight(1.5 * H)).toBeLessThan(0.8);
    expect(lampLight(2 * H)).toBe(0);
    expect(lampLight(3 * H)).toBe(0);
  });

  it('names the nearest place', () => {
    expect(nearest(0, 0)).toBe('port');
    expect(nearest(W * 0.6, 0)).toBe('shore');
    expect(nearest(2.4 * W, 0)).toBe('surface');
    expect(nearest(2.6 * W, 0)).toBe('sea');
    expect(nearest(3.4 * W, 0)).toBe('sea');
    expect(nearest(3.6 * W, 0)).toBe('horizon');
    expect(nearest(6 * W, 0)).toBe('horizon');
    expect(nearest(2 * W, H * 0.6)).toBe('shallows');
    expect(nearest(2 * W, H * 1.4)).toBe('shallows');
    expect(nearest(2 * W, H * 1.6)).toBe('deep');
    expect(nearest(2 * W, H * 2.4)).toBe('deep');
    expect(nearest(2 * W, H * 2.6)).toBe('seabed');
    expect(nearest(2 * W, H * 5)).toBe('seabed');
    expect(nearest(2 * W, -H * 0.4)).toBe('surface');
    expect(nearest(2 * W, -H * 0.6)).toBe('sky');
    expect(nearest(2 * W, -H * 2)).toBe('sky');
  });

  it('gives a quarter of the pull past either end', () => {
    expect(rubber(-100, 0, 780)).toBe(-25);
    expect(rubber(880, 0, 780)).toBe(805);
    expect(rubber(300, 0, 780)).toBe(300);
  });

  it('settles a short drag back and a long drag or a flick on the next stop', () => {
    const stops = [0, W, 2 * W];
    expect(releaseTarget(W + 40, 0, W, stops, W)).toBe(W);
    expect(releaseTarget(W + 140, 0, W, stops, W)).toBe(2 * W);
    expect(releaseTarget(W + 20, 600, W, stops, W)).toBe(2 * W);
    expect(releaseTarget(W - 20, -600, W, stops, W)).toBe(0);
    expect(releaseTarget(2 * W + 200, 0, 2 * W, stops, W)).toBe(2 * W);
  });

  it('keeps crossing mist subtle (<= 0.24) and the dive tint light (<= 0.28)', () => {
    expect(mistAt(W, 0)).toBe(0);
    expect(mistAt(W * 1.5, 0)).toBeGreaterThan(0.15);
    expect(mistAt(W * 1.5, 0)).toBeLessThanOrEqual(0.24);
    expect(mistAt(W * 1.5, 40)).toBe(0);
    expect(diveTint(2 * W, 0)).toBe(0);
    expect(diveTint(2 * W, H / 2)).toBeCloseTo(0.28, 2);
    expect(diveTint(W, H / 2)).toBe(0);
  });
});

describe('createCamera', () => {
  it('glides to an adjacent place via a calm critically-damped spring (~1.1-1.8 s) and notifies listeners', async () => {
    const c = fakeClock();
    const cam = createCamera('surface', { reduce: () => false, clock: c.clock });
    const seen: CamState[] = [];
    cam.subscribe((s) => seen.push({ ...s }));
    const arrived = cam.go('shore');
    c.step(120);
    const mid = cam.get();
    expect(mid.x).toBeLessThan(2 * W);
    expect(mid.x).toBeGreaterThan(W);
    expect(mid.target).toBe('shore');
    const elapsed = 120 + c.settle();
    expect(elapsed).toBeGreaterThanOrEqual(1100);
    expect(elapsed).toBeLessThanOrEqual(1800);
    expect(cam.get()).toMatchObject({ x: W, y: 0, dir: -1, target: null, vx: 0, vy: 0 });
    expect(c.pending()).toBe(false);
    await arrived;
    expect(seen.length).toBeGreaterThan(2);
  });

  it('follows the same physical trajectory at 60Hz and 120Hz', async () => {
    const c60 = fakeClock();
    const c120 = fakeClock();
    const cam60 = createCamera('surface', { reduce: () => false, clock: c60.clock });
    const cam120 = createCamera('surface', { reduce: () => false, clock: c120.clock });
    const done60 = cam60.go('shore');
    const done120 = cam120.go('shore');

    for (let i = 0; i < 15; i++) c60.step(1000 / 60);
    for (let i = 0; i < 30; i++) c120.step(1000 / 120);
    expect(Math.abs(cam60.get().x - cam120.get().x)).toBeLessThan(2);

    for (let i = 0; i < 15; i++) c60.step(1000 / 60);
    for (let i = 0; i < 30; i++) c120.step(1000 / 120);
    expect(Math.abs(cam60.get().x - cam120.get().x)).toBeLessThan(1.5);

    c60.settle(1000 / 60);
    c120.settle(1000 / 120);
    await Promise.all([done60, done120]);
    expect(cam60.get().x).toBe(W);
    expect(cam120.get().x).toBe(W);
  });

  it('jumps straight there under reduced motion', async () => {
    const c = fakeClock();
    const cam = createCamera('surface', { reduce: () => true, clock: c.clock });
    await cam.go('port');
    expect(cam.get()).toMatchObject({ x: 0, y: 0, target: null });
    expect(c.pending()).toBe(false);
  });

  it('rises to the surface before crossing the row from the shallows', async () => {
    const c = fakeClock();
    const cam = createCamera('shallows', { reduce: () => false, clock: c.clock });
    const path: CamState[] = [];
    cam.subscribe((s) => path.push({ ...s }));
    const arrived = cam.go('shore');
    c.settle();
    await arrived;
    expect(cam.get()).toMatchObject({ x: W, y: 0 });
    // Every point while the camera still moved sideways was already at the surface.
    const sideways = path.filter((p) => p.x < 2 * W - 0.01);
    expect(sideways.every((p) => p.y === 0)).toBe(true);
  });

  it('comes down from the sky before sailing along the row', async () => {
    const c = fakeClock();
    const cam = createCamera('sky', { reduce: () => false, clock: c.clock });
    const path: CamState[] = [];
    cam.subscribe((s) => path.push({ ...s }));
    const arrived = cam.go('port');
    c.settle();
    await arrived;
    expect(cam.get()).toMatchObject({ x: 0, y: 0 });
    expect(path.filter((p) => p.x < 2 * W - 0.01).every((p) => p.y === 0)).toBe(true);
  });

  it('climbs straight up the column from the deep to the sky', async () => {
    const c = fakeClock();
    const cam = createCamera('deep', { reduce: () => false, clock: c.clock });
    const path: CamState[] = [];
    cam.subscribe((s) => path.push({ ...s }));
    const arrived = cam.go('sky');
    c.settle();
    await arrived;
    expect(cam.get()).toMatchObject({ x: 2 * W, y: -H });
    expect(path.every((p) => p.x === 2 * W)).toBe(true);
  });

  it('sails out to sea from the shallows by the surface', async () => {
    const c = fakeClock();
    const cam = createCamera('shallows', { reduce: () => false, clock: c.clock });
    const path: CamState[] = [];
    cam.subscribe((s) => path.push({ ...s }));
    const arrived = cam.go('sea');
    c.settle();
    await arrived;
    expect(cam.get()).toMatchObject({ x: 3 * W, y: 0 });
    expect(path.filter((p) => p.x > 2 * W + 0.01).every((p) => p.y === 0)).toBe(true);
  });

  it('springs a released drag onto its target', () => {
    const c = fakeClock();
    const cam = createCamera('shore', { reduce: () => false, clock: c.clock });
    cam.drag('x', W + 150);
    cam.release('x', 300, 2 * W);
    c.settle();
    expect(cam.get().x).toBe(2 * W);
  });

  it('a new trip stops the old one and settles its promise', async () => {
    const c = fakeClock();
    const cam = createCamera('surface', { reduce: () => false, clock: c.clock });
    const first = cam.go('port');
    c.step(200);
    const second = cam.go('shallows');
    await first;
    c.settle();
    await second;
    expect(cam.get()).toMatchObject({ x: 2 * W, y: H });
  });
});
