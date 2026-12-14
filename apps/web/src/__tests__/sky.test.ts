import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CamState } from '../app/world/camera';
import { hexToRgb, mixRgb, rgba } from '../app/world/colour';
import { skyAt, skyOf } from '../app/world/light';
import { computeViewport, H, W } from '../app/world/scene';
import {
  bodies,
  FAR_X,
  farX,
  farY,
  illumination,
  litShape,
  makeStars,
  moonPhase,
  STAR_BOTTOM,
  STAR_TOP,
  SUN_FOR,
  starSpan,
  starX,
  sunSpot,
  sunWarmth,
} from '../app/world/skyMath';
import { createSkyPainter, type SkyLook, TWEEN_MS, tweenLook } from '../app/world/skyPaint';

/** The distance between two points of the cycle, which wraps: 0.98 is close to 0.02. */
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b));

describe('colour', () => {
  it('reads hex and prints rgba', () => {
    expect(hexToRgb('#cfe0db')).toEqual([207, 224, 219]);
    expect(rgba([1, 2, 3], 0.5)).toBe('rgba(1,2,3,0.5)');
  });

  it('mixes in Oklab: the ends exact, a grey halfway between black and white, a colour with itself unchanged', () => {
    const a = hexToRgb('#0b2026');
    const b = hexToRgb('#eef2ea');
    expect(mixRgb(a, b, 0)).toEqual(a);
    expect(mixRgb(a, b, 1)).toEqual(b);
    const grey = mixRgb([0, 0, 0], [255, 255, 255], 0.5);
    for (const c of grey) expect(Math.abs(c - 99)).toBeLessThanOrEqual(1);
    const same = mixRgb(a, a, 0.4);
    for (let i = 0; i < 3; i++) expect(Math.abs(same[i] - a[i])).toBeLessThanOrEqual(1);
    // Monotone from dark to light.
    let last = -1;
    for (let t = 0; t <= 1; t += 0.1) {
      const [r] = mixRgb([0, 0, 0], [255, 255, 255], t);
      expect(r).toBeGreaterThanOrEqual(last);
      last = r;
    }
  });
});

describe("the moon's phase", () => {
  // Eclipses happen only at an exact new or full moon, so their published instants are exact anchors.
  it('lands on new and full moons at published eclipses, within a day and a half', () => {
    // Total solar eclipse, 8 April 2024, about 18:20 UTC: a new moon.
    expect(apart(moonPhase(new Date(Date.UTC(2024, 3, 8, 18, 20))), 0)).toBeLessThan(0.05);
    // Total lunar eclipse, 14 March 2025, about 06:55 UTC: a full moon.
    expect(apart(moonPhase(new Date(Date.UTC(2025, 2, 14, 6, 55))), 0.5)).toBeLessThan(0.05);
    // Total solar eclipse, 12 August 2026, about 17:45 UTC: a new moon.
    expect(apart(moonPhase(new Date(Date.UTC(2026, 7, 12, 17, 45))), 0)).toBeLessThan(0.05);
  });

  it('stays within 0 to 1, before the epoch too, and a week after new is about a quarter', () => {
    for (const ms of [Date.UTC(1999, 5, 1), Date.UTC(2000, 0, 6, 18, 14), Date.UTC(2031, 8, 9)]) {
      const p = moonPhase(new Date(ms));
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThan(1);
    }
    expect(moonPhase(new Date(Date.UTC(2024, 3, 8, 18, 20) + 7.4 * 86_400_000))).toBeCloseTo(0.25, 1);
  });

  it('lights none at new, half at a quarter, all at full', () => {
    expect(illumination(0)).toBeCloseTo(0);
    expect(illumination(0.25)).toBeCloseTo(0.5);
    expect(illumination(0.5)).toBeCloseTo(1);
    expect(illumination(0.75)).toBeCloseTo(0.5);
  });

  it('is lit on the right while waxing and on the left while waning, with the terminator in between', () => {
    expect(litShape(0.1).litRight).toBe(true);
    expect(litShape(0.4).litRight).toBe(true);
    expect(litShape(0.6).litRight).toBe(false);
    expect(litShape(0.9).litRight).toBe(false);
    expect(litShape(0).k).toBeCloseTo(1);
    expect(litShape(0.25).k).toBeCloseTo(0);
    expect(litShape(0.5).k).toBeCloseTo(-1);
    // A crescent's terminator bulges toward the lit limb, a gibbous one away from it.
    expect(litShape(0.1).k).toBeGreaterThan(0);
    expect(litShape(0.4).k).toBeLessThan(0);
  });
});

describe('which body shows', () => {
  it('shows the moon and stars at night, only the sun by day', () => {
    expect(bodies(SUN_FOR.night)).toEqual({ sun: 0, moon: 1, stars: 1 });
    const day = bodies(SUN_FOR.day);
    expect(day.sun).toBeCloseTo(1);
    expect(day.moon).toBe(0);
    expect(day.stars).toBe(0);
  });

  it('never shows more than one body: the sun and the moon cross-fade as the sun sets', () => {
    let both = 0;
    for (let alt = -30; alt <= 60; alt += 0.5) {
      const b = bodies({ alt, rising: false });
      expect(b.sun + b.moon).toBeLessThanOrEqual(1 + 1e-9);
      if (b.sun > 0 && b.moon > 0) both++;
      // Falling light only ever dims the sun and brightens the moon.
      const next = bodies({ alt: alt + 0.5, rising: false });
      expect(next.sun).toBeGreaterThanOrEqual(b.sun);
      expect(next.moon).toBeLessThanOrEqual(b.moon);
    }
    // They overlap only through the short dusk (a few degrees), never for long.
    expect(both).toBeLessThan(12);
  });

  it('lights the stars after the moon, and a chosen dawn or dusk shows the low sun, not the moon', () => {
    expect(bodies({ alt: -3, rising: false }).stars).toBeLessThan(bodies({ alt: -3, rising: false }).moon);
    for (const t of ['dawn', 'dusk'] as const) {
      const b = bodies(SUN_FOR[t]);
      expect(b.sun).toBeGreaterThan(0.2);
      expect(b.moon).toBe(0);
      expect(b.stars).toBe(0);
    }
  });
});

describe('where the far bodies hang', () => {
  it('drifts at a fraction of the camera, settling at the row end, and trails the speed only while moving', () => {
    expect(farX(215, 4 * W, 0)).toBe(215);
    expect(farX(215, 2 * W, 0)).toBeCloseTo(215 + FAR_X * 2 * W);
    expect(farX(215, 0, 0)).toBeGreaterThan(farX(215, 2 * W, 0));
    // Sailing right drags the far layer a touch to the right of where it will rest; at rest, no trail.
    expect(farX(215, 2 * W, 600)).toBeGreaterThan(farX(215, 2 * W, 0));
    expect(farX(215, 2 * W, 0)).toBe(farX(215, 2 * W));
  });

  it('rises more slowly than the foreground as the camera dives', () => {
    expect(farY(170, 0)).toBe(170);
    expect(farY(170, H)).toBeGreaterThan(170 - H);
    expect(farY(170, H)).toBeLessThan(170);
  });

  it('puts the sun low in the east at dawn, high and central at noon, low in the west at dusk', () => {
    const dawn = sunSpot({ alt: 5, rising: true });
    const noon = sunSpot({ alt: 55, rising: true });
    const dusk = sunSpot({ alt: 5, rising: false });
    expect(dawn.x).toBeLessThan(195);
    expect(dusk.x).toBeGreaterThan(195);
    expect(noon.x).toBeCloseTo(195, 0);
    expect(noon.worldY).toBeLessThan(dawn.worldY);
    expect(dawn.worldY).toBeCloseTo(dusk.worldY, 0);
    expect(sunWarmth({ alt: 2, rising: true })).toBeGreaterThan(sunWarmth({ alt: 30, rising: true }));
    expect(sunWarmth({ alt: 40, rising: true })).toBe(0);
  });

  it('keeps the same stars every visit, inside the field, and wraps the field as the camera sails', () => {
    const stars = makeStars();
    expect(makeStars()).toEqual(stars);
    expect(stars.length).toBeGreaterThan(40);
    for (const s of stars) {
      expect(s.u).toBeGreaterThanOrEqual(0);
      expect(s.u).toBeLessThan(1);
      expect(s.y).toBeGreaterThanOrEqual(STAR_TOP);
      expect(s.y).toBeLessThanOrEqual(STAR_BOTTOM);
    }
    const span = starSpan(390);
    for (const camX of [-500, 0, 390, 1560, 4000]) {
      const x = starX(0.37, camX, span);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(span);
    }
    // Sailing right slides the stars left, more slowly than the foreground.
    expect(starX(0.5, 100, span)).toBeLessThan(starX(0.5, 0, span));
    expect(starX(0.5, 0, span) - starX(0.5, 100, span)).toBeLessThan(100);
  });
});

describe('the sky colours', () => {
  it('are the palettes exactly: night, day, and the twilight of each side', () => {
    expect(skyOf('night')).toEqual({ sky: hexToRgb('#0b2026'), skylow: hexToRgb('#17353b') });
    expect(skyOf('day')).toEqual({ sky: hexToRgb('#cfe0db'), skylow: hexToRgb('#eef2ea') });
    expect(skyAt({ alt: -40, rising: true })).toEqual(skyOf('night'));
    expect(skyAt({ alt: 40, rising: false })).toEqual(skyOf('day'));
    expect(skyAt({ alt: 1, rising: true })).toEqual(skyOf('dawn'));
    expect(skyAt({ alt: 1, rising: false })).toEqual(skyOf('dusk'));
  });

  it('ease from night to day as the sun climbs, brightening all the way', () => {
    let last = -1;
    for (let alt = -12; alt <= 16; alt += 2) {
      const [r, g, b] = skyAt({ alt, rising: true }).skylow;
      const light = r + g + b;
      expect(light).toBeGreaterThanOrEqual(last - 3);
      last = light;
    }
  });
});

const look = (night: boolean, phase = 0.2): SkyLook => ({
  ...skyOf(night ? 'night' : 'day'),
  sun: night ? SUN_FOR.night : SUN_FOR.day,
  phase,
});

describe('tweenLook', () => {
  it('starts at one look, ends at the other and passes through the sun between', () => {
    const a = look(true);
    const b = look(false);
    expect(tweenLook(a, b, 0)).toEqual({ ...a, phase: b.phase });
    expect(tweenLook(a, b, 1)).toEqual(b);
    const mid = tweenLook(a, b, 0.5);
    expect(mid.sun.alt).toBeGreaterThan(a.sun.alt);
    expect(mid.sun.alt).toBeLessThan(b.sun.alt);
    expect(TWEEN_MS).toBe(2400);
  });
});

/** A 2D context that only records what was drawn. */
function fakeCanvas() {
  const calls: Record<string, number> = {};
  const count = (name: string) => () => {
    calls[name] = (calls[name] ?? 0) + 1;
  };
  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    clearRect: count('clearRect'),
    fillRect: count('fillRect'),
    beginPath: count('beginPath'),
    arc: count('arc'),
    ellipse: count('ellipse'),
    fill: count('fill'),
    createLinearGradient: () => {
      count('linear')();
      return gradient;
    },
    createRadialGradient: () => {
      count('radial')();
      return gradient;
    },
    fillStyle: '',
    globalAlpha: 1,
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, calls };
}

const cam = (over: Partial<CamState> = {}): CamState => ({
  x: 2 * W,
  y: 0,
  dir: 1,
  vx: 0,
  vy: 0,
  target: null,
  ...over,
});

describe('createSkyPainter', () => {
  it('has no painter where there is no 2d canvas', () => {
    const none = { getContext: () => null } as unknown as HTMLCanvasElement;
    expect(createSkyPainter(none)).toBeNull();
    const throws = {
      getContext: () => {
        throw new Error('no canvas');
      },
    } as unknown as HTMLCanvasElement;
    expect(createSkyPainter(throws)).toBeNull();
  });

  it('sizes the canvas to the stage and paints the gradient, the stars and the moon at night', () => {
    const { canvas, calls } = fakeCanvas();
    const painter = createSkyPainter(canvas);
    const fit = computeViewport(390, 844);
    painter?.look(look(true), true);
    painter?.frame(cam(), fit);
    expect(canvas.width).toBe(390);
    expect(canvas.height).toBe(844);
    expect(calls.linear).toBe(1);
    expect(calls.arc).toBeGreaterThan(20);
    // One moon: a halo, a limb and a terminator.
    expect(calls.ellipse).toBe(1);
    expect(calls.radial).toBe(1);
  });

  it('paints the sun glow and no moon or stars by day, and never both bodies', () => {
    const { canvas, calls } = fakeCanvas();
    const painter = createSkyPainter(canvas);
    painter?.look(look(false), true);
    painter?.frame(cam(), computeViewport(390, 844));
    expect(calls.ellipse).toBeUndefined();
    expect(calls.radial).toBe(1);
    // The sun's disc is the one arc.
    expect(calls.arc).toBe(1);
  });

  it('paints nothing once the camera has dived below the sky, and clears only once', () => {
    const { canvas, calls } = fakeCanvas();
    const painter = createSkyPainter(canvas);
    const fit = computeViewport(390, 844);
    painter?.look(look(true), true);
    painter?.frame(cam(), fit);
    const fills = calls.fillRect;
    painter?.frame(cam({ y: 2 * H }), fit);
    painter?.frame(cam({ y: 2.5 * H }), fit);
    expect(calls.fillRect).toBe(fills);
    expect(calls.clearRect).toBe(2);
  });

  it('draws the new look on the next frame, and not at all without a look or a frame', () => {
    const { canvas, calls } = fakeCanvas();
    const painter = createSkyPainter(canvas);
    painter?.frame(cam(), computeViewport(390, 844));
    expect(calls.linear).toBeUndefined();
    painter?.look(look(false), true);
    expect(calls.linear).toBe(1);
  });
});

describe('the sky is drawn once, on the canvas', () => {
  const dir = resolve(__dirname, '../app/world');
  const read = (f: string) => readFileSync(join(dir, f), 'utf8');
  const PLACES = ['Port', 'Shore', 'Surface', 'Sea', 'Horizon', 'Sky'];

  it('no place draws its own sky, stars, moon or sun', () => {
    for (const p of PLACES) {
      const src = read(`${p}.tsx`);
      expect(src, `${p} draws a sky rect`).not.toMatch(/url\('sky'\)/);
      expect(src, `${p} draws stars`).not.toMatch(/<Stars\b/);
      expect(src, `${p} draws a moon`).not.toMatch(/f-moon/);
      expect(src, `${p} draws a sun`).not.toMatch(/f-sun/);
      expect(src, `${p} draws a body's halo`).not.toMatch(/url\('pale'\)/);
    }
  });

  it('the painter uses radial gradients for its glows, never a blur', () => {
    const src = read('skyPaint.ts');
    expect(src).not.toMatch(/ctx\.filter|\.filter\s*=|shadowBlur/);
    expect(src).toMatch(/createRadialGradient/);
  });

  it('the canvas is hidden from assistive tech and ignores the pointer', () => {
    expect(read('World.tsx')).toMatch(
      /<div className="w-sky" aria-hidden="true">\s*<canvas ref=\{skyCanvas\} \/>\s*<\/div>/,
    );
    expect(read('world.css')).toMatch(/\.w-sky[^{]*\{[^}]*pointer-events: none/);
  });
});
