import { describe, expect, it } from 'vitest';
import { type Clock, createCamera } from '../app/world/camera';
import { W } from '../app/world/scene';
import { farX, type Lag, lagFrame, MOON } from '../app/world/skyMath';

function fakeClock() {
  let now = 0;
  let waiting: ((t: number) => void) | null = null;
  const clock: Clock = {
    now: () => now,
    frame: (f) => {
      waiting = f;
      return 1;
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
  return { clock, step, pending: () => waiting !== null };
}

/** Samples the moon's x every 60 Hz frame through a whole glide. */
function moonPath(
  go: (cam: ReturnType<typeof createCamera>) => void,
  from: 'surface' | 'sea' | 'horizon' | 'shore',
) {
  const c = fakeClock();
  const cam = createCamera(from, { reduce: () => false, clock: c.clock });
  const xs: number[] = [];
  let lag: Lag | null = null;
  cam.subscribe((s) => {
    lag = lagFrame(lag, s.x, 0, s.target === null && s.vx === 0, 1 / 60);
    xs.push(farX(MOON.baseX, lag.x));
  });
  go(cam);
  for (let i = 0; i < 400 && c.pending(); i++) c.step(1000 / 60);
  return { xs, end: cam.get() };
}

describe('the far layers trail the camera without ever running against it', () => {
  it('moves the moon steadily one way on a sail to the right, never back', () => {
    const { xs } = moonPath((cam) => void cam.go('sea'), 'surface');
    expect(xs.length).toBeGreaterThan(40);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeLessThanOrEqual(0.05);
    // It travelled its own, much smaller, share of the camera's way, and rests where it should.
    expect(xs[0] - xs.at(-1)!).toBeGreaterThan(20);
    expect(xs[0] - xs.at(-1)!).toBeLessThan(40);
  });

  it('and the other way on a sail to the left, and after a released swipe', () => {
    const left = moonPath((cam) => void cam.go('shore'), 'surface').xs;
    for (let i = 1; i < left.length; i++) expect(left[i] - left[i - 1]).toBeGreaterThanOrEqual(-0.05);
    const swipe = moonPath((cam) => {
      cam.drag('x', 2 * W + 120);
      cam.release('x', 900, 3 * W);
    }, 'surface').xs;
    for (let i = 2; i < swipe.length; i++) expect(swipe[i] - swipe[i - 1]).toBeLessThanOrEqual(0.05);
  });

  it('comes to rest exactly where a still camera would put it', () => {
    const { xs, end } = moonPath((cam) => void cam.go('horizon'), 'sea');
    expect(xs.at(-1)).toBe(farX(MOON.baseX, end.x));
    expect(end.vx).toBe(0);
  });
});
