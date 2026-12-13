import { describe, expect, it } from 'vitest';
import {
  type CamState,
  type Clock,
  createCamera,
  diveTint,
  easeTravel,
  fogAt,
  nearest,
  releaseTarget,
  rubber,
  travelSeconds,
} from '../app/world/camera';
import { H, W } from '../app/world/world';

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
  /** Runs frames 16 ms apart until nothing is waiting, or a minute has passed. */
  const settle = () => {
    for (let i = 0; i < 3750 && waiting; i++) step(16);
  };
  return { clock, step, settle, pending: () => waiting !== null };
}

describe('camera helpers', () => {
  it('takes about 1.33 s from one place to the next and never more than 1.73 s', () => {
    expect(travelSeconds(W)).toBeCloseTo(1.33, 2);
    expect(travelSeconds(-W)).toBeCloseTo(1.33, 2);
    expect(travelSeconds(10 * W)).toBe(1.73);
  });

  it('eases from rest to rest', () => {
    expect(easeTravel(0)).toBeCloseTo(0, 3);
    expect(easeTravel(1)).toBeCloseTo(1, 3);
    expect(easeTravel(0.5)).toBeGreaterThan(0.5);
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

  it('keeps the fog to the crossings and the dark to the dive', () => {
    expect(fogAt(W, 0)).toBe(0);
    expect(fogAt(W * 1.5, 0)).toBeGreaterThan(0.5);
    expect(fogAt(W * 1.5, 40)).toBe(0);
    expect(diveTint(2 * W, 0)).toBe(0);
    expect(diveTint(2 * W, H / 2)).toBeCloseTo(0.7, 2);
    expect(diveTint(W, H / 2)).toBe(0);
  });
});

describe('createCamera', () => {
  it('sails to the next place in about 1.33 s and tells listeners as it goes', async () => {
    const c = fakeClock();
    const cam = createCamera('surface', { reduce: () => false, clock: c.clock });
    const seen: CamState[] = [];
    cam.subscribe((s) => seen.push({ ...s }));
    const arrived = cam.go('shore');
    c.step(665);
    const half = cam.get().x;
    expect(half).toBeLessThan(2 * W);
    expect(half).toBeGreaterThan(W);
    c.step(700);
    expect(cam.get().x).toBe(W);
    expect(c.pending()).toBe(false);
    await arrived;
    expect(cam.get().dir).toBe(-1);
    expect(seen.length).toBeGreaterThan(2);
  });

  it('jumps straight there under reduced motion', async () => {
    const c = fakeClock();
    const cam = createCamera('surface', { reduce: () => true, clock: c.clock });
    await cam.go('port');
    expect(cam.get()).toMatchObject({ x: 0, y: 0 });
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
