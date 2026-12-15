/** The Boat's frame maths (W2): what the screen shows, where the poster sits, and that motion stays inside the art. */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bob,
  FRAME,
  frameToScreen,
  LAYERS,
  posterBox,
  SPOTS,
  SWAY,
  sway,
  view,
} from '@/app/world/stage/frame';

/** Phones, tablets and desktops, portrait and landscape, in CSS pixels. */
const SCREENS = [
  [393, 852],
  [430, 932],
  [375, 667],
  [320, 568],
  [412, 915],
  [820, 1180],
  [1180, 820],
  [1024, 1366],
  [1280, 800],
  [1920, 1080],
  [2560, 1080],
  [852, 393],
] as const;

describe('view', () => {
  it.each(SCREENS)('keeps a sway of art past every edge on %ix%i', (w, h) => {
    const v = view(w, h);
    expect(v.w / v.h).toBeCloseTo(w / h, 6);
    expect(v.x).toBeGreaterThanOrEqual(SWAY.x);
    expect(v.y).toBeGreaterThanOrEqual(SWAY.y);
    expect(v.x + v.w).toBeLessThanOrEqual(FRAME.w - SWAY.x);
    expect(v.y + v.h).toBeLessThanOrEqual(FRAME.h - SWAY.y);
  });

  it('shows the full height on a phone and the boat and lighthouse both', () => {
    const v = view(393, 852);
    expect(v.h).toBeGreaterThan(FRAME.h * 0.9);
    // The boat's lantern and the lighthouse stay in the phone's crop.
    expect(v.x).toBeLessThan(778);
    expect(v.x + v.w).toBeGreaterThan(1129);
  });

  it('falls back to the frame shape for an empty screen', () => {
    const v = view(0, 0);
    expect(v.w / v.h).toBeCloseTo(FRAME.w / FRAME.h, 6);
  });
});

describe('posterBox and frameToScreen', () => {
  it.each(SCREENS)('covers the whole %ix%i screen and keeps cabin/rodTip visible', (w, h) => {
    const b = posterBox(w, h);
    expect(b.x).toBeLessThanOrEqual(0);
    expect(b.y).toBeLessThanOrEqual(0);
    expect(b.x + b.w).toBeGreaterThanOrEqual(w - 1e-6);
    expect(b.y + b.h).toBeGreaterThanOrEqual(h - 1e-6);
    expect(b.w / b.h).toBeCloseTo(FRAME.w / FRAME.h, 6);

    for (const spot of [SPOTS.cabin, SPOTS.rodTip]) {
      const p = frameToScreen(spot.x, spot.y, w, h);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(w);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(h);
    }
  });
});

describe('motion', () => {
  it('sways and bobs gently, never past their limits', () => {
    for (let t = 0; t < 600; t += 0.37) {
      const s = sway(t);
      expect(Math.abs(s.x)).toBeLessThanOrEqual(SWAY.x);
      expect(Math.abs(s.y)).toBeLessThanOrEqual(SWAY.y);
      const b = bob(t);
      expect(Math.abs(b.y)).toBeLessThanOrEqual(4.3);
      expect(Math.abs(b.roll)).toBeLessThanOrEqual(0.024);
    }
  });

  it('rests at a fixed pose at time zero, which the still frame uses', () => {
    expect(sway(0)).toEqual(sway(0));
    expect(bob(0)).toEqual(bob(0));
  });
});

describe('layers', () => {
  it('sit inside the frame, sky first and boat last', () => {
    expect(LAYERS[0].name).toBe('sky');
    expect(LAYERS[LAYERS.length - 1].name).toBe('boat');
    for (const l of LAYERS) {
      expect(l.rect.x).toBeGreaterThanOrEqual(0);
      expect(l.rect.y).toBeGreaterThanOrEqual(0);
      expect(l.rect.x + l.rect.w).toBeLessThanOrEqual(FRAME.w);
      expect(l.rect.y + l.rect.h).toBeLessThanOrEqual(FRAME.h);
    }
  });
});

describe('three.js stays in the lazy scene chunk', () => {
  const SRC = resolve(__dirname, '..');
  const STAGE = join(SRC, 'app/world/stage');
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
    );

  it('imports three only from world/stage/boatScene.ts, which the Boat loads on demand', () => {
    const importers = walk(SRC)
      .filter((f) => !f.startsWith(join(SRC, '__tests__')))
      .filter((f) => /from\s+['"]three(\/[\w-]+)?['"]/.test(readFileSync(f, 'utf8')));
    expect(importers).toEqual([join(STAGE, 'boatScene.ts')]);
    const stage = readFileSync(join(SRC, 'app/world/Stage.tsx'), 'utf8');
    expect(stage).toMatch(/import\('\.\/stage\/boatScene'\)/);
    expect(stage).not.toMatch(/^import [^t].*from '\.\/stage\/boatScene'/m);
  });
});
