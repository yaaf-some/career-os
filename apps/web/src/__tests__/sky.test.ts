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
  farDx,
  farField,
  farX,
  farY,
  gradientSpan,
  illumination,
  lagFrame,
  lagStep,
  lightPath,
  litShape,
  MOON,
  makeStars,
  moonPhase,
  SKY_END,
  STAR_AREA,
  STAR_BOTTOM,
  SUN_FOR,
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
  it('drifts at a fraction of the camera, settling at the row end', () => {
    expect(farX(215, 4 * W)).toBe(215);
    expect(farX(215, 2 * W)).toBeCloseTo(215 + FAR_X * 2 * W);
    expect(farX(215, 0)).toBeGreaterThan(farX(215, 2 * W));
    expect(farDx(2 * W)).toBeCloseTo(FAR_X * 2 * W);
  });

  it('follows the camera late, and sits exactly on it once it is still', () => {
    // One-pole: each frame closes part of the gap, never overshooting, and never going back.
    let x = 0;
    for (let i = 0; i < 90; i++) {
      const next = lagStep(x, 100, 1 / 60);
      expect(next).toBeGreaterThanOrEqual(x);
      expect(next).toBeLessThanOrEqual(100);
      x = next;
    }
    expect(x).toBeGreaterThan(99);
    // The same at any frame rate, give or take: 120 Hz covers about what two 60 Hz frames do.
    expect(lagStep(0, 100, 1 / 120)).toBeLessThan(lagStep(0, 100, 1 / 60));
    expect(lagStep(0, 100, 0)).toBe(0);
    const behind = lagFrame({ x: 10, y: 5 }, 100, 50, false, 1 / 60);
    expect(behind.x).toBeGreaterThan(10);
    expect(behind.x).toBeLessThan(100);
    expect(lagFrame({ x: 10, y: 5 }, 100, 50, true, 1 / 60)).toEqual({ x: 100, y: 50 });
    expect(lagFrame(null, 100, 50, false, 1 / 60)).toEqual({ x: 100, y: 50 });
  });

  it("lays the light's path under the one body in the sky: the moon by night, the sun by day, fainter when high", () => {
    const night = lightPath(SUN_FOR.night);
    expect(night.x).toBe(MOON.baseX);
    expect(night.strength).toBeCloseTo(1);
    const dusk = lightPath(SUN_FOR.dusk);
    expect(dusk.x).toBe(sunSpot(SUN_FOR.dusk).x);
    expect(dusk.strength).toBeGreaterThan(lightPath(SUN_FOR.day).strength);
    expect(lightPath(SUN_FOR.day).strength).toBeGreaterThan(0.2);
    // Low light is amber, noon is nearly white.
    expect(dusk.colour[2]).toBeLessThan(lightPath(SUN_FOR.day).colour[2]);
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

  it('keeps the same stars every visit, spread over the whole sheet and none below the waterline', () => {
    const fit = computeViewport(390, 844);
    const field = farField(fit.viewW, fit.viewH, fit.bleedX, fit.bleedY);
    const stars = makeStars(field);
    expect(makeStars(field)).toEqual(stars);
    expect(stars.length).toBeGreaterThan(40);
    expect(stars.length).toBeCloseTo(((field.x1 - field.x0) * (STAR_BOTTOM - field.y0)) / STAR_AREA, -1);
    for (const s of stars) {
      expect(s.x).toBeGreaterThanOrEqual(field.x0);
      expect(s.x).toBeLessThanOrEqual(field.x1);
      expect(s.y).toBeGreaterThanOrEqual(field.y0);
      expect(s.y).toBeLessThanOrEqual(STAR_BOTTOM);
    }
    // A bigger stage gets more stars, not bigger ones.
    const wide = computeViewport(1440, 900);
    expect(makeStars(farField(wide.viewW, wide.viewH, wide.bleedX, wide.bleedY)).length).toBeGreaterThan(
      stars.length,
    );
  });

  it('covers every far-space point a screen can show, for a phone and a wide stage', () => {
    for (const [w, h] of [
      [390, 844],
      [1440, 900],
    ]) {
      const f = computeViewport(w, h);
      const field = farField(f.viewW, f.viewH, f.bleedX, f.bleedY);
      // Leftmost screen at the camera's far-left end (largest shift) and rightmost at the row's end (none).
      expect(field.x0).toBeLessThanOrEqual(-f.bleedX - farDx(0));
      expect(field.x1).toBeGreaterThanOrEqual(f.viewW - f.bleedX - farDx(4 * W));
      // Highest screen at the Sky place (a screen up, a quarter-rate rise).
      expect(field.y0).toBeLessThanOrEqual(-f.bleedY - 0.25 * f.viewH);
      const g = gradientSpan(f.viewH, f.bleedY);
      expect(g.top).toBeLessThanOrEqual(-f.bleedY - f.viewH);
      expect(g.bottom).toBe(SKY_END);
    }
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
  const canvas = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, calls };
}

/** The clipping box, the gradient sheet and the far sheet, each recording its own draws. */
function fakeSky() {
  const grad = fakeCanvas();
  const far = fakeCanvas();
  const box = { style: {} as Record<string, string> } as unknown as HTMLElement;
  let t = 0;
  const painter = createSkyPainter({ box, gradient: grad.canvas, far: far.canvas }, () => (t += 16));
  return { painter, box, grad, far };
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

const fit = computeViewport(390, 844);

describe('createSkyPainter', () => {
  it('has no painter where there is no 2d canvas', () => {
    const none = { style: {}, getContext: () => null } as unknown as HTMLCanvasElement;
    const box = { style: {} } as unknown as HTMLElement;
    expect(createSkyPainter({ box, gradient: none, far: none })).toBeNull();
    const throws = {
      style: {},
      getContext: () => {
        throw new Error('no canvas');
      },
    } as unknown as HTMLCanvasElement;
    expect(createSkyPainter({ box, gradient: throws, far: throws })).toBeNull();
  });

  it('paints the gradient on a thin sheet and the stars and the moon on the far sheet at night', () => {
    const { painter, grad, far } = fakeSky();
    painter?.look(look(true), true);
    painter?.frame(cam(), fit);
    expect(grad.canvas.width).toBe(2);
    expect(grad.canvas.height).toBeGreaterThan(1000);
    expect(grad.calls.linear).toBe(1);
    expect(far.calls.arc).toBeGreaterThan(40);
    // One moon: a halo, a limb and a terminator.
    expect(far.calls.ellipse).toBe(1);
    expect(far.calls.radial).toBe(1);
    expect(far.canvas.width).toBeGreaterThan(fit.stageW);
  });

  it('paints the sun glow and no moon or stars by day, and never both bodies', () => {
    const { painter, far } = fakeSky();
    painter?.look(look(false), true);
    painter?.frame(cam(), fit);
    expect(far.calls.ellipse).toBeUndefined();
    expect(far.calls.radial).toBe(1);
    // The sun's disc is the one arc.
    expect(far.calls.arc).toBe(1);
  });

  it('draws nothing at all while the camera glides: it only moves the sheets', () => {
    const { painter, grad, far, box } = fakeSky();
    painter?.look(look(true), true);
    painter?.frame(cam(), fit);
    const drawn = () => JSON.stringify([grad.calls, far.calls]);
    const before = drawn();
    const seen = new Set<string>();
    for (let i = 1; i <= 120; i++) {
      painter?.frame(cam({ x: 2 * W + i * 8, y: i * 4, vx: 480, vy: 240, target: 'horizon' }), fit);
      seen.add(`${box.style.transform}|${far.canvas.style.transform}`);
    }
    expect(drawn()).toBe(before);
    // ... and the sheets really moved.
    expect(seen.size).toBeGreaterThan(100);
  });

  it('draws again when the size changes, and only then', () => {
    const { painter, grad, far } = fakeSky();
    painter?.look(look(true), true);
    painter?.frame(cam(), fit);
    painter?.frame(cam(), computeViewport(390, 844));
    expect(grad.calls.linear).toBe(1);
    painter?.frame(cam(), computeViewport(430, 932));
    expect(grad.calls.linear).toBe(2);
    expect(far.calls.clearRect).toBe(2);
  });

  it('rides the foreground with the gradient box, and the far sheet a quarter as far', () => {
    const { painter, box, far } = fakeSky();
    painter?.look(look(true), true);
    painter?.frame(cam({ y: 0 }), fit);
    const y = (el: { style: { transform: string } }) =>
      Number(/, (-?[\d.]+)px, 0/.exec(el.style.transform)?.[1]);
    const boxAt0 = y(box);
    const farAt0 = y(far.canvas);
    painter?.frame(cam({ y: 400 }), fit);
    expect(boxAt0 - y(box)).toBeCloseTo(400 * (fit.viewH / 844) * fit.artScale);
    // The far sheet sits inside the box, so on screen it moves a quarter as far: box moves -k, sheet +0.75k in it.
    const screenFar = (b: number, f: number) => b + f;
    expect(screenFar(boxAt0, farAt0) - screenFar(y(box), y(far.canvas))).toBeCloseTo(
      0.25 * 400 * (fit.viewH / 844) * fit.artScale,
    );
  });

  it('hides the sky once the camera has dived below it, and shows it again on the way up', () => {
    const { painter, box } = fakeSky();
    painter?.look(look(true), true);
    painter?.frame(cam(), fit);
    expect(box.style.visibility).toBeUndefined();
    painter?.frame(cam({ y: 2 * 844 }), fit);
    expect(box.style.visibility).toBe('hidden');
    painter?.frame(cam({ y: 0 }), fit);
    expect(box.style.visibility).toBe('visible');
  });

  it('draws the new look when it arrives, and not at all without a size', () => {
    const { painter, grad } = fakeSky();
    painter?.look(look(false), true);
    expect(grad.calls.linear).toBeUndefined();
    painter?.frame(cam(), fit);
    expect(grad.calls.linear).toBe(1);
    painter?.look(look(true), true);
    expect(grad.calls.linear).toBe(2);
  });

  it('eases a light change, but applies a tick of the clock at once', () => {
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 1);
    try {
      const { painter, grad } = fakeSky();
      painter?.look(look(false), true);
      painter?.frame(cam(), fit);
      const drawn = grad.calls.linear;
      // A minute of the clock: the sun is a hair lower; nothing eases, it draws now.
      const tick: SkyLook = { ...look(false), sun: { ...SUN_FOR.day, alt: SUN_FOR.day.alt - 0.5 } };
      painter?.look(tick);
      expect(grad.calls.linear).toBe((drawn ?? 0) + 1);
      expect(raf).not.toHaveBeenCalled();
      // A new light: it eases, so the first step is on the next animation frame.
      painter?.look(look(true));
      expect(raf).toHaveBeenCalledTimes(1);
      expect(grad.calls.linear).toBe((drawn ?? 0) + 1);
    } finally {
      raf.mockRestore();
    }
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

  it('the canvases sit in one hidden wrapper that ignores the pointer', () => {
    expect(read('World.tsx')).toMatch(
      /<div className="w-sky" aria-hidden="true" ref=\{skyBox\}>\s*<canvas className="w-sky-grad" ref=\{skyGrad\} \/>\s*<canvas className="w-sky-far" ref=\{skyFar\} \/>\s*<\/div>/,
    );
    expect(read('world.css')).toMatch(/\.w-sky[^{]*\{[^}]*pointer-events: none/);
  });

  it('the painter never draws from a camera frame', () => {
    // Draws happen from `look` and a size change; `frame` only moves the sheets.
    const src = read('skyPaint.ts');
    const frame = src.slice(src.indexOf('frame(cam, nextFit, dt)'), src.indexOf('dispose()'));
    expect(frame).not.toMatch(/draw\(|drawGradient|drawFar|fillRect|clearRect/);
  });
});
