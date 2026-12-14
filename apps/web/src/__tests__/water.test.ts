import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CamState } from '../app/world/camera';
import { hexToRgb } from '../app/world/colour';
import { waterAt, waterOf } from '../app/world/light';
import { computeViewport, H, ROW_END, W, WATER } from '../app/world/scene';
import { SUN_FOR } from '../app/world/skyMath';
import {
  depthPx,
  makeStrokes,
  WATER_OVERHANG,
  waterBands,
  waterFrame,
  waterSheet,
  wrap,
} from '../app/world/waterMath';
import { createWaterPainter, tweenWater, type WaterLook } from '../app/world/waterPaint';

const fit = computeViewport(390, 844);
const wide = computeViewport(430, 932);

const cam = (over: Partial<CamState> = {}): CamState => ({
  x: 2 * W,
  y: 0,
  dir: 1,
  vx: 0,
  vy: 0,
  target: null,
  ...over,
});

describe('where the sea lies', () => {
  it('runs from the Shore’s left edge to the Horizon’s overhang, and from the waterline to the foot of the places’ screen', () => {
    for (const f of [fit, wide, computeViewport(1280, 800)]) {
      const s = waterSheet(f);
      // The Shore is the second panel: one screen along.
      expect(s.left).toBe(f.stageW);
      // The Horizon's panel ends five screens along, and its art runs on by the overhang.
      expect(s.left + s.width).toBeCloseTo(5 * f.stageW + WATER_OVERHANG);
      expect(s.width).toBeCloseTo((ROW_END / W) * f.stageW + WATER_OVERHANG);
      // The waterline, as the places' own art puts it: art y `WATER`, where the panel's top is `-bleedY`.
      expect(s.top).toBeCloseTo((WATER + f.bleedY) * f.artScale);
      // And it ends where the panel does, so the Shallows' water takes over.
      expect(s.top + s.height).toBeCloseTo(f.stageH);
    }
  });

  it('keeps the gradient’s far end at the depth the Shallows start from', () => {
    expect(depthPx(fit)).toBeCloseTo((H - WATER) * fit.artScale);
    // On the phone it is the sheet's whole height less the bleed below the places.
    expect(waterSheet(fit).height).toBeGreaterThanOrEqual(depthPx(fit));
  });
});

describe('the window and the bands follow the camera', () => {
  it('keeps one screen of the sea on the screen, and none at the Port', () => {
    const s = waterSheet(fit);
    // At the Port the camera is at the world's left: the window sits at the sheet's start, one screen right.
    expect(waterFrame(fit, 0, 0).windowX).toBe(0);
    // At the Surface the screen shows world px `2 * stageW`, which is `stageW` along the sheet.
    expect(waterFrame(fit, 2 * W, 0).windowX).toBeCloseTo(fit.stageW);
    // At the Horizon: three screens along, and it never runs past the sheet.
    expect(waterFrame(fit, 4 * W, 0).windowX).toBeCloseTo(3 * fit.stageW);
    expect(waterFrame(fit, 4 * W + 56, 0).windowX).toBeLessThanOrEqual(s.width - fit.stageW);
    expect(waterFrame(fit, 9 * W, 0).windowX).toBe(s.width - fit.stageW);
    // A pull past the Port never moves it back past the start.
    expect(waterFrame(fit, -56, 0).windowX).toBe(0);
  });

  it('slides the near band with the world and the far band a little less, and wraps', () => {
    const [far, near] = waterBands(fit);
    const tile = (b: typeof far) => b.tile * fit.artScale;
    const a = waterFrame(fit, 2 * W, 0);
    const b = waterFrame(fit, 2 * W + 20, 0);
    const px = (20 / W) * fit.stageW;
    // The bands go left as the camera goes right; the offsets stay inside one tile.
    expect(wrap(a.bands[1] - b.bands[1], tile(near))).toBeCloseTo(wrap(px, tile(near)));
    expect(wrap(a.bands[0] - b.bands[0], tile(far))).toBeCloseTo(wrap(px * far.parallax, tile(far)));
    for (const w of [a, b]) {
      expect(w.bands[0]).toBeLessThanOrEqual(0);
      expect(w.bands[0]).toBeGreaterThan(-tile(far) - 0.001);
      expect(w.bands[1]).toBeLessThanOrEqual(0);
      expect(w.bands[1]).toBeGreaterThan(-tile(near) - 0.001);
    }
  });

  it('puts a feature at the same place on the screen however the window has moved (the sea trails the camera, not the window)', () => {
    // A feature at pattern x `u` of the near band lies on screen at `onScreen + band + u`, and the world moves it by `-camPx`.
    const [, near] = waterBands(fit);
    const tile = near.tile * fit.artScale;
    const s = waterSheet(fit);
    for (const camX of [0, 0.4 * W, W, 2 * W, 3.3 * W, 4 * W]) {
      const f = waterFrame(fit, camX, 0);
      const camPx = (camX / W) * fit.stageW;
      const onScreen = s.left + f.windowX - camPx;
      const screenAt0 = onScreen + f.bands[1];
      // Whole tiles apart from the world's own motion.
      expect(wrap(screenAt0 + camPx, tile)).toBeCloseTo(0, 5);
    }
  });

  it('is hidden once the camera has dived below the sea or climbed away from it, and back when it returns', () => {
    expect(waterFrame(fit, 2 * W, 0).hidden).toBe(false);
    expect(waterFrame(fit, 2 * W, 0.6 * H).hidden).toBe(false);
    expect(waterFrame(fit, 2 * W, H).hidden).toBe(true);
    expect(waterFrame(fit, 2 * W, 2 * H).hidden).toBe(true);
    expect(waterFrame(fit, 2 * W, -H).hidden).toBe(true);
    expect(waterFrame(fit, 2 * W, 0).hidden).toBe(false);
  });
});

describe('the swell lines', () => {
  it('are the same every visit, spread across the tile, and thin out with depth', () => {
    for (const band of waterBands(fit)) {
      const a = makeStrokes(band);
      expect(makeStrokes(band)).toEqual(a);
      expect(a.length).toBeGreaterThan(3);
      for (const s of a) {
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x).toBeLessThan(band.tile);
        expect(s.y).toBeGreaterThanOrEqual(0);
        expect(s.y).toBeLessThanOrEqual(band.span);
        expect(s.a).toBeGreaterThan(0);
        expect(s.a).toBeLessThanOrEqual(band.aTop);
        expect(s.w).toBeGreaterThan(0);
      }
      // One in each equal slice of the tile: none bunched together, none missing.
      const slices = new Set(a.map((s) => Math.floor((s.x / band.tile) * a.length)));
      expect(slices.size).toBe(a.length);
      // More of them near the top of the band than at its foot.
      const upper = a.filter((s) => s.y < band.span / 2).length;
      expect(upper).toBeGreaterThan(a.length / 2);
    }
  });

  it('cover the foot of the sheet on a tall stage too, and keep the near band below the far one', () => {
    for (const f of [fit, wide, computeViewport(390, 1200)]) {
      const [far, near] = waterBands(f);
      expect(far.top + far.span).toBeLessThanOrEqual(near.top + 20);
      // The near band runs to the bottom of the places' screen.
      expect(near.top + near.span).toBeCloseTo(H + f.bleedY);
    }
  });
});

describe('the sea’s colours', () => {
  it('are the palettes exactly: a chosen light, and the sun between', () => {
    const day = waterOf('day');
    expect(day.sea).toEqual(hexToRgb('#4c8a88'));
    expect(day.deep).toEqual(hexToRgb('#123c44'));
    const night = waterOf('night');
    expect(night.sea).toEqual(hexToRgb('#0e3840'));
    expect(night.deep).toEqual(hexToRgb('#03131a'));
    // A sun high above is the day's, one far below is the night's.
    expect(waterAt({ alt: 60, rising: true })).toEqual(waterOf('day'));
    expect(waterAt({ alt: -40, rising: false })).toEqual(waterOf('night'));
    // In between, it is darker than the day and lighter than the night.
    const dusk = waterAt({ alt: -4, rising: false });
    expect(dusk.sea[1]).toBeLessThan(day.sea[1]);
    expect(dusk.sea[1]).toBeGreaterThan(night.sea[1]);
  });

  it('ease from one look to another, the ends exact', () => {
    const d = waterOf('day');
    const n = waterOf('night');
    const a: WaterLook = { ...d, alt: 40 };
    const b: WaterLook = { ...n, alt: -30 };
    expect(tweenWater(a, b, 0)).toEqual(a);
    expect(tweenWater(a, b, 1)).toEqual(b);
    const mid = tweenWater(a, b, 0.5);
    expect(mid.sea[1]).toBeLessThan(a.sea[1]);
    expect(mid.sea[1]).toBeGreaterThan(b.sea[1]);
    expect(mid.alt).toBeCloseTo(5);
  });
});

/** A canvas that counts what is drawn on it. */
function fakeCanvas() {
  const calls: Record<string, number> = {};
  const count = (n: string) => () => {
    calls[n] = (calls[n] ?? 0) + 1;
  };
  const gradient = { addColorStop: count('stop') };
  const ctx = {
    clearRect: count('clearRect'),
    fillRect: count('fillRect'),
    beginPath: count('beginPath'),
    moveTo: count('moveTo'),
    quadraticCurveTo: count('quadraticCurveTo'),
    stroke: count('stroke'),
    createLinearGradient: () => {
      count('linear')();
      return gradient;
    },
    fillStyle: '',
    strokeStyle: '',
    lineCap: '',
    lineWidth: 0,
    globalAlpha: 1,
  };
  const props: Record<string, string> = {};
  const canvas = {
    width: 0,
    height: 0,
    style: {
      setProperty: (k: string, v: string) => {
        props[k] = v;
      },
    } as Record<string, unknown>,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, calls, props };
}

function fakeSea() {
  const grad = fakeCanvas();
  const far = fakeCanvas();
  const near = fakeCanvas();
  const box = { style: {} as Record<string, string> } as unknown as HTMLElement;
  const view = { style: {} as Record<string, string> } as unknown as HTMLElement;
  let t = 0;
  const painter = createWaterPainter(
    { box, gradient: grad.canvas, view, far: far.canvas, near: near.canvas },
    () => (t += 16),
  );
  return { painter, box, view, grad, far, near };
}

const dayLook = (): WaterLook => ({ ...waterOf('day'), alt: SUN_FOR.day.alt });
const nightLook = (): WaterLook => ({ ...waterOf('night'), alt: SUN_FOR.night.alt });

describe('createWaterPainter', () => {
  it('has no painter where there is no 2d canvas', () => {
    const none = { style: {}, getContext: () => null } as unknown as HTMLCanvasElement;
    const el = { style: {} } as unknown as HTMLElement;
    expect(createWaterPainter({ box: el, gradient: none, view: el, far: none, near: none })).toBeNull();
    const throws = {
      style: {},
      getContext: () => {
        throw new Error('no canvas');
      },
    } as unknown as HTMLCanvasElement;
    expect(createWaterPainter({ box: el, gradient: throws, view: el, far: throws, near: throws })).toBeNull();
  });

  it('sizes the box to the sheet and paints the gradient and both bands', () => {
    const { painter, box, view, grad, far, near } = fakeSea();
    painter?.look(dayLook(), true);
    painter?.frame(cam(), fit);
    const s = waterSheet(fit);
    expect(box.style.left).toBe(`${s.left}px`);
    expect(box.style.width).toBe(`${Math.round(s.width * 100) / 100}px`);
    expect(view.style.width).toBe(`${fit.stageW}px`);
    // A thin gradient sheet, drawn once, from the surface colour to the depth.
    expect(grad.canvas.width).toBe(2);
    expect(grad.calls.linear).toBe(1);
    expect(grad.calls.stop).toBe(2);
    // Each band: wide enough for the screen and a tile, and its tile and drift are handed to the CSS.
    for (const [i, b] of [far, near].entries()) {
      const band = waterBands(fit)[i];
      expect(b.calls.quadraticCurveTo).toBeGreaterThan(0);
      expect(b.props['--tile']).toBe(`${Math.round(band.tile * fit.artScale * 100) / 100}px`);
      expect(b.props['--drift']).toBe(`${band.drift}s`);
      // The slide and the drift each take up to one tile, so two tiles are spare past the screen.
      expect(b.canvas.width).toBeGreaterThanOrEqual(fit.stageW + 2 * band.tile * fit.artScale - 1);
    }
  });

  it('draws nothing at all while the camera glides: it only moves the window and the bands', () => {
    const { painter, grad, far, near, view } = fakeSea();
    painter?.look(dayLook(), true);
    painter?.frame(cam(), fit);
    const drawn = () => JSON.stringify([grad.calls, far.calls, near.calls]);
    const before = drawn();
    const seen = new Set<string>();
    for (let i = 1; i <= 120; i++) {
      painter?.frame(cam({ x: 2 * W + i * 8, y: i * 3, vx: 480, vy: 240, target: 'horizon' }), fit);
      seen.add(`${view.style.transform}|${far.canvas.style.transform}|${near.canvas.style.transform}`);
    }
    expect(drawn()).toBe(before);
    // ... and they really moved.
    expect(seen.size).toBeGreaterThan(100);
  });

  it('draws again when the size changes, and only then', () => {
    const { painter, grad, far } = fakeSea();
    painter?.look(dayLook(), true);
    painter?.frame(cam(), fit);
    painter?.frame(cam(), computeViewport(390, 844));
    expect(grad.calls.linear).toBe(1);
    painter?.frame(cam(), computeViewport(430, 932));
    expect(grad.calls.linear).toBe(2);
    expect(far.calls.clearRect).toBe(2);
  });

  it('hides the sea once the camera has dived below it, and shows it again on the way up', () => {
    const { painter, box, view } = fakeSea();
    painter?.look(dayLook(), true);
    painter?.frame(cam(), fit);
    expect(box.style.visibility).toBeUndefined();
    painter?.frame(cam({ y: 2 * H }), fit);
    expect(box.style.visibility).toBe('hidden');
    // Nothing is moved while it is out of sight.
    const t = view.style.transform;
    painter?.frame(cam({ x: 3 * W, y: 2 * H }), fit);
    expect(view.style.transform).toBe(t);
    painter?.frame(cam({ y: 0 }), fit);
    expect(box.style.visibility).toBe('visible');
  });

  it('draws the new look when it arrives, and not at all without a size', () => {
    const { painter, grad } = fakeSea();
    painter?.look(nightLook(), true);
    expect(grad.calls.linear).toBeUndefined();
    painter?.frame(cam(), fit);
    expect(grad.calls.linear).toBe(1);
    painter?.look(dayLook(), true);
    expect(grad.calls.linear).toBe(2);
  });

  it('applies a tick of the clock at once, and eases a real change in the light', () => {
    const { painter, grad } = fakeSea();
    painter?.look(dayLook(), true);
    painter?.frame(cam(), fit);
    const base = grad.calls.linear ?? 0;
    // A minute of the clock: the sun moves a fraction of a degree. Drawn now, no tween.
    painter?.look({ ...dayLook(), alt: SUN_FOR.day.alt + 0.2 });
    expect(grad.calls.linear).toBe(base + 1);
    // A real change: the first frame of a tween is not drawn until the animation frame comes.
    painter?.look(nightLook());
    expect(grad.calls.linear).toBe(base + 1);
    painter?.dispose();
  });
});

describe('the sea is drawn once, on the canvas', () => {
  const dir = resolve(__dirname, '../app/world');
  const read = (f: string) => readFileSync(join(dir, f), 'utf8');
  const PLACES = ['Shore', 'Surface', 'Sea', 'Horizon'];

  it('no place of the row draws its own water or glints', () => {
    for (const p of PLACES) {
      const src = read(`${p}.tsx`);
      expect(src, `${p} draws a water rect`).not.toMatch(/url\('water'\)/);
      expect(src, `${p} draws glints`).not.toMatch(/<Glints\b/);
    }
    expect(read('art.tsx')).not.toMatch(/-water`/);
  });

  it('the painter never uses a blur or a filter', () => {
    const src = read('waterPaint.ts');
    expect(src).not.toMatch(/ctx\.filter|\.filter\s*=|shadowBlur/);
  });

  it('the painter never draws from a camera frame', () => {
    const src = read('waterPaint.ts');
    const frame = src.slice(src.indexOf('frame(cam, nextFit)'), src.lastIndexOf('dispose()'));
    expect(frame.length).toBeGreaterThan(50);
    expect(frame).not.toMatch(/draw\(|drawGradient|drawBand|fillRect|clearRect|stroke\(/);
  });

  it('the sea sits first in the world layer, hidden from assistive tech, and ignores the pointer', () => {
    const world = read('World.tsx');
    const layer = world.slice(world.indexOf('<m.div className="w-layer"'));
    const sea = layer.slice(layer.indexOf('<div className="w-sea"'), layer.indexOf('<section'));
    expect(sea.replace(/\s+/g, ' ')).toBe(
      '<div className="w-sea" aria-hidden="true" ref={waterBox}> <canvas className="w-sea-grad" ref={waterGrad} /> <div className="w-sea-view" ref={waterView}> <canvas className="w-sea-band" ref={waterFar} /> <canvas className="w-sea-band" ref={waterNear} /> </div> </div> ',
    );
    // ... and nothing is drawn in the layer before it.
    expect(
      layer.slice(0, layer.indexOf('<div className="w-sea"')).replace(/\{\/\*[^}]*\*\/\}/g, ''),
    ).not.toMatch(/<(section|svg|div)/);
    const css = read('world.css');
    expect(css).toMatch(/\.w-sea \{[^}]*pointer-events: none/);
    expect(css).toMatch(/\.w-sea canvas \{[^}]*pointer-events: none/);
  });

  it('the bands drift on their own by a transform, hold still while the camera moves, and stop under reduced motion', () => {
    const css = read('world.css');
    expect(css).toMatch(
      /@keyframes w-sea-drift \{ from \{ translate: 0 0; \} to \{ translate: calc\(var\(--tile, 0px\) \* -1\) 0; \} \}/,
    );
    expect(css).toMatch(/\.w-sea-band \{[^}]*animation: w-sea-drift var\(--drift, 60s\) linear infinite/);
    expect(css).toMatch(/\.w-heave\[data-moving\] \.w-sea-band \{ animation-play-state: paused; \}/);
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.w-sea-band[^)]*\) \{ animation: none/);
  });
});
