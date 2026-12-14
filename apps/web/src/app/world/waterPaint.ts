import type { CamState } from './camera';
import { mixRgb, type Rgb, rgba } from './colour';
import { type ViewportFit, WATER } from './scene';
import { TWEEN_ALT, TWEEN_MS } from './skyPaint';
import {
  type Band,
  depthPx,
  makeStrokes,
  type Stroke,
  waterBands,
  waterFrame,
  waterSheet,
} from './waterMath';

/**
 * Paints the sea on canvases inside one clipping box behind the places (`waterMath.ts` says where
 * everything goes): a thin gradient sheet (2 px wide, stretched by CSS across the row) from the
 * surface colour at the waterline to the depth colour, and two bands of swell lines, each drawn
 * once as a repeating tile. They are drawn only when the look or the size changes (and on each step
 * of one short colour tween after a light change, the same one the sky takes); every camera frame
 * only moves them with transforms, so a glide costs the compositor, not the canvas. The sea is
 * `aria-hidden` and ignores the pointer.
 */

/** What the sea looks like: its surface and depth colours, the pale of its glints, and the sun's height (a tween starts only when the light really changes). */
export interface WaterLook {
  sea: Rgb;
  deep: Rgb;
  glint: Rgb;
  alt: number;
}

/** The bands are drawn at up to this pixel ratio: soft thin lines on a dark sea need no more. */
const MAX_DPR = 1.5;

const smooth = (u: number) => {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
};

/** The look a tween shows `t` (0 to 1) of the way from one look to another. */
export function tweenWater(a: WaterLook, b: WaterLook, t: number): WaterLook {
  const e = smooth(t);
  return {
    sea: mixRgb(a.sea, b.sea, e),
    deep: mixRgb(a.deep, b.deep, e),
    glint: mixRgb(a.glint, b.glint, e),
    alt: a.alt + (b.alt - a.alt) * e,
  };
}

/** The elements the painter moves: the sheet's box, the gradient, the window that follows the screen, and the two bands in it (far, then near). */
export interface WaterEls {
  box: HTMLElement;
  gradient: HTMLCanvasElement;
  view: HTMLElement;
  far: HTMLCanvasElement;
  near: HTMLCanvasElement;
}

export interface WaterPainter {
  /** Takes on a new look: eased over `TWEEN_MS` when the light changes, at once for a tick of the clock (or when `instant`). */
  look(next: WaterLook, instant?: boolean): void;
  /** Moves the window and the bands for this camera and viewport; draws only if the size changed. */
  frame(cam: CamState, fit: ViewportFit): void;
  dispose(): void;
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  try {
    return canvas.getContext('2d');
  } catch {
    return null;
  }
}

/** A painter for these elements, or null where there is no 2D canvas (jsdom, a refused context). */
export function createWaterPainter(
  els: WaterEls,
  now: () => number = () => performance.now(),
): WaterPainter | null {
  const g = context(els.gradient);
  const cf = context(els.far);
  const cn = context(els.near);
  if (!g || !cf || !cn) return null;
  const sheets = [
    { canvas: els.far, c: cf },
    { canvas: els.near, c: cn },
  ];

  let fit: ViewportFit | null = null;
  let shown: WaterLook | null = null;
  let tween: { from: WaterLook; to: WaterLook; start: number } | null = null;
  let raf = 0;
  let key = '';
  let hidden = false;
  let bands: Band[] = [];
  let strokes: Stroke[][] = [];
  let k = 1;
  let dpr = 1;

  const drawGradient = (look: WaterLook) => {
    const grad = g.createLinearGradient(0, 0, 0, depthPx(fit as ViewportFit));
    grad.addColorStop(0, rgba(look.sea));
    grad.addColorStop(1, rgba(look.deep));
    g.fillStyle = grad;
    g.fillRect(0, 0, els.gradient.width, els.gradient.height);
  };

  const drawBand = (i: number, look: WaterLook) => {
    const { canvas, c } = sheets[i];
    const band = bands[i];
    const kd = k * dpr;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.lineCap = 'round';
    c.lineWidth = band.line * kd;
    c.strokeStyle = rgba(look.glint);
    const period = band.tile * kd;
    const pad = band.line * kd;
    for (const s of strokes[i]) {
      const w = s.w * kd;
      const y = s.y * kd + pad;
      c.globalAlpha = s.a;
      // Once a tile, from one tile before the first, so a line that runs over a tile's edge joins the next.
      for (let x = s.x * kd - period; x < canvas.width; x += period) {
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(x + w / 2, y - w * 0.05, x + w, y);
        c.stroke();
      }
    }
    c.globalAlpha = 1;
  };

  const draw = () => {
    if (!fit || !shown) return;
    drawGradient(shown);
    drawBand(0, shown);
    drawBand(1, shown);
  };

  /** Sizes the box, the gradient and the bands for a new stage, and draws them again. */
  const resize = (f: ViewportFit) => {
    const next = `${f.stageW}x${f.stageH}@${window.devicePixelRatio || 1}`;
    if (next === key) return;
    key = next;
    fit = f;
    k = f.artScale;
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const sheet = waterSheet(f);
    els.box.style.left = px(sheet.left);
    els.box.style.top = px(sheet.top);
    els.box.style.width = px(sheet.width);
    els.box.style.height = px(sheet.height);
    els.gradient.width = 2;
    els.gradient.height = Math.max(2, Math.ceil(sheet.height));
    els.view.style.width = px(f.stageW);
    bands = waterBands(f);
    strokes = bands.map(makeStrokes);
    bands.forEach((band, i) => {
      const { canvas } = sheets[i];
      const tilePx = band.tile * k;
      // Wide enough for the screen and two tiles to spare: the slide (`waterFrame`) and the CSS drift each carry it up to one tile left.
      const w = f.stageW + 2 * tilePx;
      const h = band.span * k;
      canvas.style.top = px((band.top - WATER) * k);
      canvas.style.width = px(w);
      canvas.style.height = px(h);
      canvas.style.setProperty('--tile', px(tilePx));
      canvas.style.setProperty('--drift', `${band.drift}s`);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    });
    draw();
  };

  const step = (t: number) => {
    raf = 0;
    if (!tween) return;
    const u = (t - tween.start) / TWEEN_MS;
    shown = u >= 1 ? tween.to : tweenWater(tween.from, tween.to, u);
    if (u >= 1) tween = null;
    draw();
    if (tween) raf = requestAnimationFrame(step);
  };

  return {
    look(next, instant = false) {
      const was = tween?.to ?? shown;
      if (tween && !instant && was) {
        // Mid-tween, a small move (a minute of the clock) just retargets it; it never snaps what is on show.
        tween.to = next;
        return;
      }
      if (!was || instant || Math.abs(next.alt - was.alt) <= TWEEN_ALT) {
        tween = null;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        shown = next;
        draw();
        return;
      }
      if (raf) cancelAnimationFrame(raf);
      tween = { from: shown ?? was, to: next, start: now() };
      raf = requestAnimationFrame(step);
    },
    frame(cam, nextFit) {
      resize(nextFit);
      const w = waterFrame(nextFit, cam.x, cam.y);
      if (w.hidden !== hidden) {
        hidden = w.hidden;
        els.box.style.visibility = hidden ? 'hidden' : 'visible';
      }
      if (hidden) return;
      els.view.style.transform = `translate3d(${px(w.windowX)}, 0, 0)`;
      els.far.style.transform = `translate3d(${px(w.bands[0])}, 0, 0)`;
      els.near.style.transform = `translate3d(${px(w.bands[1])}, 0, 0)`;
    },
    dispose() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      tween = null;
    },
  };
}
