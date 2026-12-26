import { describe, expect, it } from 'vitest';
import { LineTending } from '../app/world/stage/engine/lineTending';

describe('tactile line tending', () => {
  it.each([15, 30, 60])('broad pull/release control lands independent of %i Hz', (hz) => {
    const c = new LineTending(0);
    let maxTension = 0,
      done = 0;
    for (let i = 1; i < hz * 20; i++) {
      const now = (i * 1000) / hz,
        f = c.read(now);
      maxTension = Math.max(maxTension, f.tension);
      c.input(f.pull > 0.65 ? 0.15 : 0.68, now, now);
      if (f.phase === 'landed') {
        done = now;
        break;
      }
    }
    expect(done).toBeGreaterThan(5000);
    expect(done).toBeLessThan(12000);
    expect(maxTension).toBeLessThan(0.88);
  });
  it('full pull produces recoverable slip, release resets without new catch, then land', () => {
    const c = new LineTending(0);
    c.input(1, 0, 0);
    let now = 0,
      sawSlip = false;
    for (let i = 0; i < 240; i++) {
      now += 1000 / 60;
      if (c.read(now).phase === 'slipped') {
        sawSlip = true;
        break;
      }
    }
    expect(sawSlip).toBe(true);
    const paid = c.read(now).progress;
    c.input(0, now, now);
    for (let i = 0; i < 90; i++) {
      now += 1000 / 60;
      c.read(now);
    }
    expect(c.read(now).phase).toBe('tending');
    expect(c.read(now).progress).toBe(paid);
    for (let i = 0; i < 1200; i++) {
      now += 1000 / 60;
      const f = c.read(now);
      c.input(f.pull > 0.65 ? 0.15 : 0.68, now, now);
      if (f.phase === 'landed') break;
    }
    expect(c.read(now).phase).toBe('landed');
  });
  it('exclusive input owner rejects foreign release and forces valid owner safe on invalid cancel', () => {
    const c = new LineTending(0);
    expect(c.begin('pointer:7', 0.8, 0, 0)).toBe(true);
    expect(c.begin('key: ', 0.68, 1, 1)).toBe(false);
    expect(c.release('pointer:8', null, 100).effort).toBe(0.8);
    expect(c.update('key: ', 1, 100, 100).effort).toBe(0.8);
    expect(c.release('pointer:7', null, 100).effort).toBe(0);
    expect(c.paused).toBe(true);
    expect(c.resume(150, 150)).toBe(true);
    expect(c.begin('key: ', 0.68, 151, 151)).toBe(true);
    expect(c.release('pointer:7', null, 160).effort).toBe(0.68);
    expect(c.release('key: ', 160, 160).effort).toBe(0);
  });
  it.each([70, 140])('delayed release (%ims) reconciles already drawn slip without payout', (latency) => {
    const c = new LineTending(0);
    c.begin('pointer:1', 1, 0, 0);
    for (let now = 10; now <= 1840; now += 10) c.read(now);
    expect(c.read(1840).phase).toBe('slipped');
    const result = c.release('pointer:1', 1840 - latency, 1840);
    expect(result.effort).toBe(0);
    expect(result.phase).toBe('tending');
    expect(result.progress).toBeGreaterThan(0.26);
    expect(c.paused).toBe(latency > 100);
  });
  it('a late release can undo a provisional landing before it is awarded', () => {
    const c2 = new LineTending(0);
    c2.begin('pointer:1', 0.45, 0, 0);
    let t = 0;
    for (let i = 0; i < 2000; i++) {
      t += 10;
      if (c2.read(t).phase === 'landed') break;
    }
    expect(c2.read(t).phase).toBe('landed');
    expect(c2.canCommit(t + 100)).toBe(false);
    const result = c2.release('pointer:1', t - 80, t + 10);
    expect(result.phase).toBe('tending');
    expect(result.progress).toBeLessThan(1);
    expect(c2.canCommit(t + 300)).toBe(false);
  });
  it('pauses without draining progress and rejects queued input before resume', () => {
    const c = new LineTending(100);
    c.input(0.5, 100, 100);
    const f = c.read(200);
    c.pause(200);
    expect(c.read(1000).progress).toBe(f.progress);
    expect(c.resume(199, 1000)).toBe(false);
    expect(c.resume(999, 1000)).toBe(true);
    expect(c.input(1, 900, 1000).effort).toBe(0);
    expect(c.input(0.5, 1001, 1001).effort).toBe(0.5);
    c.read(2000);
    expect(c.paused).toBe(true);
  });
});
