import { describe, expect, it } from 'vitest';
import type { Job } from '@/api/api';
import { createBoatState, DEFAULT_WORLD_TUNING, stepBoat } from '../app/world/stage/bay';
import { HULL_RADIUS } from '../app/world/stage/engine/boatController';
import { FishingClock, fishingEventTime } from '../app/world/stage/engine/fishingClock';
import { islandSdf } from '../app/world/stage/engine/sdf';

const job = { id: 'fictional-platform-role' } as Job;
describe('opt-in fishing clock', () => {
  it.each([15, 30, 60])('strikes exactly the same real window with %i Hz rendering', (hz) => {
    const clock = new FishingClock(job, false, 1000);
    for (let i = 0; i < hz; i++) clock.read(1000 + (i * 1000) / hz);
    const hit = clock.strike(2100);
    expect(hit.state).toBe('hit');
    expect(hit.job.id).toBe(job.id);
    expect(clock.read(2340).flashLeft).toBe(0);
    expect(clock.strike(2350).state).toBe('hit');
  });
  it('misses and retries with same job at an exact deadline even with a slow or dropped frame', () => {
    const clock = new FishingClock(job, false, 0);
    expect(clock.strike(300).state).toBe('miss');
    expect(clock.read(639).state).toBe('miss');
    expect(clock.read(640).state).toBe('active');
    expect(clock.strike(1740).state).toBe('hit');
    expect(clock.read(1980).job.id).toBe(job.id);
  });
  it('ignores a delayed strike timestamp from the previous missed attempt', () => {
    const clock = new FishingClock(job, false, 0);
    expect(clock.strike(300).state).toBe('miss');
    expect(clock.read(700).state).toBe('active');
    expect(clock.strike(500).state).toBe('active');
    expect(clock.strike(1740).state).toBe('hit');
  });

  it('rejects stale untimed events from a different cast or completed retry', () => {
    const nextJob = { id: 'next-role' } as Job;
    const next = new FishingClock(nextJob, false, 1000);
    expect(next.act(999, 1200, true).state).toBe('active');
    expect(next.act(1200, 1200, false).state).toBe('miss');
    // No intervening animation frame: dispatch itself observes retry deadline.
    expect(next.act(1300, 1600, true).state).toBe('active');
    expect(next.act(1600, 1600, true).job.id).toBe(nextJob.id);
    expect(next.read(1600).state).toBe('hit');
  });
  it('rejects pre-pause and pre-resume events in both modes', () => {
    const clock = new FishingClock(job, false, 0);
    clock.pause(500);
    expect(clock.act(499, 1800, true).state).toBe('active');
    expect(clock.paused).toBe(true);
    expect(clock.act(499, 1800).state).toBe('active');
    expect(clock.paused).toBe(true);
    expect(clock.act(1800, 1800).state).toBe('active');
    expect(clock.paused).toBe(false);
    // Animation phase start is now 1300; an event at 1500 is still stale.
    expect(clock.act(1500, 1900, false).state).toBe('active');
    expect(clock.act(1500, 1900, true).state).toBe('active');
    expect(clock.act(2400, 2400).state).toBe('hit');
  });
  it('validates action time before explicitly reeling in while paused', () => {
    const clock = new FishingClock(job, false, 0);
    clock.pause(500);
    expect(clock.act(499, 1800, true).state).toBe('active');
    expect(clock.act(null, 1800, true).state).toBe('active');
    expect(clock.paused).toBe(true);
    expect(clock.act(1799, 1800, true).state).toBe('hit');
    expect(clock.paused).toBe(false);
    expect(clock.read(1800).job.id).toBe(job.id);
  });

  it('pauses on interruption and resumes without counting hidden time', () => {
    const clock = new FishingClock(job, true, 0);
    clock.pause(500);
    const phase = clock.read(500).angle;
    expect(clock.read(2500).angle).toBe(phase);
    expect(clock.strike(2000).state).toBe('active');
    clock.resume(2500);
    expect(clock.strike(3100).state).toBe('hit');
  });
  it('reel in is an actual timing-independent completion, including after a miss', () => {
    const clock = new FishingClock(job, false, 0);
    expect(clock.strike(100).state).toBe('miss');
    expect(clock.strike(200, true).state).toBe('hit');
    expect(clock.read(440).job.id).toBe(job.id);
  });
  it('defends against incompatible event timestamps without rewinding render clock', () => {
    expect(fishingEventTime(1050, 1100)).toBe(1050);
    expect(fishingEventTime(1700000001000, 1100, 1700000000000)).toBe(1000);
    expect(fishingEventTime(1700000000000, 1100, 1700000001000)).toBeNull();
    expect(fishingEventTime(-1, 1100)).toBeNull();
    expect(fishingEventTime(Number.NaN, 1100)).toBeNull();
  });
});
describe('opt-in precision settling', () => {
  const idle = { active: false, dx: 0, dy: 0 },
    full = { active: true, dx: 1, dy: 0 };
  const dt = 1 / 60,
    tuning = DEFAULT_WORLD_TUNING.boat;
  it('settles a 2.2u/s cast arrival inside 1.1u and 1.5s without affecting cruising', () => {
    let base = { ...createBoatState(), x: 0, z: 0, yaw: 0, vx: 2.2, speed: 2.2 },
      pilot = base;
    for (let i = 0; i < 90; i++) {
      base = stepBoat(base, idle, null, 0, dt, i * dt, 0, tuning, [], true);
      pilot = stepBoat(pilot, idle, null, 0, dt, i * dt, 0, tuning, [], true, true);
    }
    expect(pilot.x).toBeLessThan(1.1);
    expect(pilot.speed).toBeLessThan(0.1);
    expect(base.x).toBeGreaterThan(pilot.x);
    for (let i = 0; i < 300; i++)
      pilot = stepBoat(pilot, full, null, 0, dt, i * dt, 0, tuning, [], true, true);
    expect(pilot.speed).toBeCloseTo(3.6, 2);
  });
  it('settles against the actual land SDF without crossing the coast', () => {
    let pilot = { ...createBoatState(), x: 50.5, z: 0, yaw: 0, vx: 2.2, speed: 2.2 };
    for (let i = 0; i < 180; i++) {
      pilot = stepBoat(pilot, idle, null, 0, dt, i * dt, 0, tuning, [], false, true);
      expect(islandSdf(pilot.x, pilot.z)).toBeGreaterThanOrEqual(HULL_RADIUS - 1e-6);
    }
    expect(pilot.speed).toBeLessThan(0.1);
  });
});
