import { describe, expect, it } from 'vitest';
import {
  advance,
  canObserve,
  chart,
  DISCOVERY,
  FIELD_DT,
  HOME,
  initialKnowledge,
  insideLand,
  makeCollision,
  near,
  observe,
  ROUTE,
  startBoat,
} from '../app/world/explorationPhysics';

const idle = { active: false, dx: 0, dy: 0 };
describe('fictional Broken Coast route pilot', () => {
  it('actually travels to marsh and home, preserves speed/shore, rejects unearned discovery', () => {
    let b = startBoat(),
      k = initialKnowledge(),
      time = 0,
      maxSpeed = 0;
    const f = makeCollision();
    expect(observe(b, k)).toBe(k);
    const sail = (target: { x: number; z: number }) => {
      const start = time;
      for (let i = 0; i < 9000; i++) {
        b = advance(b, idle, target, time, f);
        time += FIELD_DT;
        maxSpeed = Math.max(maxSpeed, b.speed);
        expect(insideLand(b)).toBe(false);
        if (near(b, target) && b.speed < 0.3) return time - start;
      }
      throw Error('failed to arrive');
    };
    const durations = ROUTE.slice(1).map(sail);
    expect(durations[0]).toBeGreaterThan(30);
    expect(durations[0]).toBeLessThan(55);
    expect(maxSpeed).toBeCloseTo(3.6, 2);
    expect(k).toEqual(initialKnowledge());
    sail(DISCOVERY);
    expect(canObserve(b, k)).toBe(true);
    k = observe(b, k);
    expect(k.observed).toBe(true);
    expect(observe(b, k)).toBe(k);
    expect(chart(b, k)).toBe(k);
    for (const p of [...ROUTE].reverse()) sail(p);
    expect(near(b, HOME)).toBe(true);
    expect(k.charted).toBe(false);
    k = chart(b, k);
    expect(k.charted).toBe(true);
    expect(chart(b, k)).toBe(k);
  });
  it('manual collision prevents sailing directly into Wheelhouse island', () => {
    let b = startBoat();
    const f = makeCollision();
    for (let i = 0; i < 600; i++) {
      b = advance(b, { active: true, dx: 0, dy: -1 }, null, i * FIELD_DT, f);
      expect(insideLand(b)).toBe(false);
    }
    expect(Math.hypot(b.x, b.z)).toBeGreaterThan(14.4);
  });
});
