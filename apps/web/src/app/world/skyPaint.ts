import type { CamState } from './camera';
import { mixRgb, type Rgb, rgba } from './colour';
import type { Sun } from './light';
import { type ViewportFit, WATER } from './scene';
import {
  bodies,
  camArtY,
  farDx,
  farDy,
  farField,
  gradientSpan,
  illumination,
  type Lag,
  lagFrame,
  litShape,
  MOON,
  MOON_COLOUR,
  makeStars,
  type Rect,
  SKY_TOP,
  type Star,
  sunSpot,
  sunTint,
} from './skyMath';

/**
 * Paints the far sky on two canvases inside one clipping box behind the places: a thin gradient
 * sheet (2 px wide, stretched by CSS) and one far sheet with the stars, the one big faded moon with
 * tonight's phase and a soft sun glow by day. They are drawn only when the look or the size changes
 * (and on each step of one short colour tween after a light change); every camera frame only
 * moves them with transforms, so a glide costs the compositor, not the canvas. The sky is
 * `aria-hidden` and ignores the pointer.
 *
 * Coordinates: "art" units are the world's (a place is 390 by 844), y down from the Surface's top.
 * The far sheet is drawn in far-space (before its camera shift); `lagFrame` follows the camera a
 * touch late so the far layers trail it without ever running against it.
 */

/** What the sky looks like: its two colours, where the sun stands, the moon's phase. */
export interface SkyLook {
  sky: Rgb;
  skylow: Rgb;
  sun: Sun;
  phase: number;
}

/** The CSS tokens ease over this long (`transition-duration` on `.world`); the canvas follows suit. */
export const TWEEN_MS = 2400;
/** A light that moves the sun by no more than this (a minute of the clock) is applied at once, not eased. */
export const TWEEN_ALT = 2;
const STAR_COLOUR: Rgb = [243, 233, 210];
/** The far sheet is drawn at up to this pixel ratio: soft shapes on a faded sky need no more. */
const MAX_DPR = 1.5;

const smooth = (u: number) => {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
};

/** The look a tween shows `t` (0 to 1) of the way from one look to another. */
export function tweenLook(a: SkyLook, b: SkyLook, t: number): SkyLook {
  const e = smooth(t);
  return {
    sky: mixRgb(a.sky, b.sky, e),
    skylow: mixRgb(a.skylow, b.skylow, e),
    sun: { alt: a.sun.alt + (b.sun.alt - a.sun.alt) * e, rising: e < 0.5 ? a.sun.rising : b.sun.rising },
    phase: b.phase,
  };
}

/** The elements the painter moves: a clipping box holding the gradient sheet and the far sheet. */
export interface SkyEls {
  box: HTMLElement;
  gradient: HTMLCanvasElement;
  far: HTMLCanvasElement;
}

export interface SkyPainter {
  /** Takes on a new look: eased over `TWEEN_MS` when the light changes, at once for a tick of the clock (or when `instant`). */
  look(next: SkyLook, instant?: boolean): void;
  /** Moves the sheets for this camera and viewport; draws only if the size changed. */
  frame(cam: CamState, fit: ViewportFit, dt?: number): void;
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
export function createSkyPainter(
  els: SkyEls,
  now: () => number = () => performance.now(),
): SkyPainter | null {
  const g = context(els.gradient);
  const c = context(els.far);
  if (!g || !c) return null;

  let fit: ViewportFit | null = null;
  let shown: SkyLook | null = null;
  let tween: { from: SkyLook; to: SkyLook; start: number } | null = null;
  let raf = 0;
  let key = '';
  let lag: Lag | null = null;
  let lastAt = 0;
  let hidden = false;
  // Geometry of the current size, in art units and CSS pixels per art unit.
  let field: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  let stars: Star[] = [];
  let top = 0;
  let k = 1;
  let dpr = 1;

  const drawGradient = (look: SkyLook) => {
    const f = fit;
    if (!f) return;
    // Where the gradient's two ends fall on the sheet, in its own pixels.
    const h = els.gradient.height;
    const y0 = (SKY_TOP - top) * k;
    const y1 = (WATER - top) * k;
    const grad = g.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, rgba(look.sky));
    grad.addColorStop(1, rgba(look.skylow));
    g.fillStyle = grad;
    g.fillRect(0, 0, els.gradient.width, h);
  };

  const drawFar = (look: SkyLook) => {
    const kd = k * dpr;
    c.clearRect(0, 0, els.far.width, els.far.height);
    const b = bodies(look.sun);
    const toX = (ax: number) => (ax - field.x0) * kd;
    const toY = (ay: number) => (ay - field.y0) * kd;

    if (b.stars > 0.01) {
      c.fillStyle = rgba(STAR_COLOUR);
      for (const s of stars) {
        c.globalAlpha = s.a * b.stars;
        c.beginPath();
        c.arc(toX(s.x), toY(s.y), s.r * kd, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
    }

    if (b.moon > 0.01) {
      const x = toX(MOON.baseX);
      const y = toY(MOON.worldY);
      const r = MOON.r * kd;
      const lit = illumination(look.phase);
      c.globalAlpha = b.moon;
      // A soft halo that swells with the light, made of a radial gradient: never a blur.
      const halo = c.createRadialGradient(x, y, r * 0.6, x, y, r * 4.2);
      halo.addColorStop(0, rgba(MOON_COLOUR, 0.16 + 0.16 * lit));
      halo.addColorStop(1, rgba(MOON_COLOUR, 0));
      c.fillStyle = halo;
      c.fillRect(x - r * 4.2, y - r * 4.2, r * 8.4, r * 8.4);
      // The dark side, barely there; then the lit part: a limb on one side and a terminator back.
      c.fillStyle = rgba(MOON_COLOUR, 0.09);
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      const { litRight, k: t } = litShape(look.phase);
      c.fillStyle = rgba(MOON_COLOUR, 0.55);
      c.beginPath();
      c.arc(x, y, r, -Math.PI / 2, Math.PI / 2, !litRight);
      c.ellipse(
        x,
        y,
        Math.max(0.01, Math.abs(t)) * r,
        r,
        0,
        Math.PI / 2,
        -Math.PI / 2,
        (litRight ? 1 : -1) * t > 0,
      );
      c.fill();
      c.globalAlpha = 1;
    }

    if (b.sun > 0.01) {
      const spot = sunSpot(look.sun);
      const x = toX(spot.x);
      const y = toY(spot.worldY);
      const r = 30 * kd;
      const tint = sunTint(look.sun);
      c.globalAlpha = b.sun;
      const glow = c.createRadialGradient(x, y, r * 0.3, x, y, r * 7);
      glow.addColorStop(0, rgba(tint, 0.5));
      glow.addColorStop(0.35, rgba(tint, 0.2));
      glow.addColorStop(1, rgba(tint, 0));
      c.fillStyle = glow;
      c.fillRect(x - r * 7, y - r * 7, r * 14, r * 14);
      c.fillStyle = rgba(tint, 0.55);
      c.beginPath();
      c.arc(x, y, r * 0.8, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 1;
    }
  };

  const draw = () => {
    if (!fit || !shown) return;
    drawGradient(shown);
    drawFar(shown);
  };

  /** Sizes the sheets for a new stage, and draws them again. */
  const resize = (f: ViewportFit) => {
    const next = `${f.stageW}x${f.stageH}@${window.devicePixelRatio || 1}`;
    if (next === key) return;
    key = next;
    fit = f;
    k = f.artScale;
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const span = gradientSpan(f.viewH, f.bleedY);
    top = span.top;
    const boxH = (span.bottom - span.top) * k;
    els.box.style.height = px(boxH);
    els.gradient.width = 2;
    els.gradient.height = Math.max(2, Math.ceil(boxH));
    field = farField(f.viewW, f.viewH, f.bleedX, f.bleedY);
    stars = makeStars(field);
    const w = (field.x1 - field.x0) * k;
    const h = (field.y1 - field.y0) * k;
    els.far.style.width = px(w);
    els.far.style.height = px(h);
    els.far.width = Math.round(w * dpr);
    els.far.height = Math.round(h * dpr);
    draw();
  };

  const step = (t: number) => {
    raf = 0;
    if (!tween) return;
    const u = (t - tween.start) / TWEEN_MS;
    shown = u >= 1 ? tween.to : tweenLook(tween.from, tween.to, u);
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
      if (!was || instant || Math.abs(next.sun.alt - was.sun.alt) <= TWEEN_ALT) {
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
    frame(cam, nextFit, dt) {
      resize(nextFit);
      const t = now();
      const sec = dt ?? Math.min(0.1, Math.max(0, (t - lastAt) / 1000));
      lastAt = t;
      const cy = camArtY(cam.y, nextFit.viewH);
      lag = lagFrame(lag, cam.x, cy, cam.target === null && cam.vx === 0 && cam.vy === 0, sec);
      // The box rides with the foreground (one for one); once it is wholly above the screen, it is not shown at all.
      const boxY = (top + nextFit.bleedY - cy) * k;
      const boxBottom = boxY + parseFloat(els.box.style.height || '0');
      const off = boxBottom <= 0;
      if (off !== hidden) {
        hidden = off;
        els.box.style.visibility = off ? 'hidden' : 'visible';
      }
      els.box.style.transform = `translate3d(0, ${px(boxY)}, 0)`;
      // The far sheet rides a share of the lagged camera; its place in the box is its place on the screen less the box's.
      const fx = (field.x0 + farDx(lag.x) + nextFit.bleedX) * k;
      const fy = (field.y0 + farDy(lag.y) - top + cy) * k;
      els.far.style.transform = `translate3d(${px(fx)}, ${px(fy)}, 0)`;
    },
    dispose() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      tween = null;
    },
  };
}
