import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANTERN_SWING, LANTERN_SWING_MS } from '../app/world/camera';

const dir = resolve(__dirname, '../app/world');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');

describe("the boat's lantern swings once on landing", () => {
  it('starts out the way the boat was going, reverses with less each time, and hangs still', () => {
    const degs = LANTERN_SWING.map((k) => k.deg);
    expect(degs[0]).toBeGreaterThan(0);
    expect(degs.at(-1)).toBe(0);
    for (let i = 1; i < degs.length - 1; i++) {
      expect(Math.sign(degs[i])).toBe(-Math.sign(degs[i - 1]));
      expect(Math.abs(degs[i])).toBeLessThan(Math.abs(degs[i - 1]));
    }
    const offsets = LANTERN_SWING.map((k) => k.offset);
    expect(offsets[0]).toBe(0);
    expect(offsets.at(-1)).toBe(1);
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
    expect(LANTERN_SWING_MS).toBeGreaterThan(1000);
    expect(LANTERN_SWING_MS).toBeLessThan(3000);
  });

  it('swings only on a real landing, never under reduced motion, and the boat carries the group it turns', () => {
    const world = read('World.tsx');
    expect(world).toMatch(/if \(arrived\) swingLantern\(boat\.current, s\.dir, reduceRef\.current\)/);
    // The landing (place name, deferred work) comes first: a swing can never hold it back.
    expect(world.indexOf('setHere(n)')).toBeLessThan(world.indexOf('if (arrived) swingLantern'));
    expect(world).toMatch(/try \{\s+el\.animate\(/);
    expect(world).toMatch(/if \(!el \|\| reduce/);
    expect(read('Boat.tsx')).toMatch(/className="w-lantern"/);
  });
});

describe('the world heaves a little, only up and down', () => {
  it('wraps the places and the boat, but not the sky or the HUD, and holds still while the camera moves', () => {
    const world = read('World.tsx');
    const heave = world.slice(
      world.indexOf('<div className="w-heave"'),
      world.indexOf('<div className="w-tint"'),
    );
    expect(heave).toContain('className="w-layer"');
    expect(heave).toContain('className="w-boat"');
    expect(heave).not.toContain('w-sky');
    expect(heave).not.toContain('w-hud');
    expect(world).toMatch(/toggleAttribute\('data-moving', moving\)/);
    const css = read('world.css');
    expect(css).toMatch(/\.w-heave\[data-moving\] \{ animation-play-state: paused; \}/);
    // Vertical only: the keyframes move nothing sideways.
    expect(css).toMatch(
      /@keyframes w-heave \{ from \{ translate: 0 -[\d.]+px; \} to \{ translate: 0 [\d.]+px; \} \}/,
    );
  });

  it('is switched off under reduced motion', () => {
    const css = read('world.css');
    const rule = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(rule).toMatch(/\.w-heave[^)]*\) \{ animation: none/);
  });
});
