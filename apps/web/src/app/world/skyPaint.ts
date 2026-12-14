import type { CamState } from './camera';
import { mixRgb, type Rgb, rgba } from './colour';
import type { Sun } from './light';
import { type ViewportFit, WATER } from './scene';
import {
  bodies,
  camArtY,
  farX,
  farY,
  illumination,
  litShape,
  MOON,
  makeStars,
  SKY_END,
  SKY_TOP,
  STAR_Y,
  starSpan,
  starX,
  sunSpot,
  sunWarmth,
} from './skyMath';

/**
 * Draws the far sky on the one canvas behind the places: the gradient, the stars, one big faded
 * moon with tonight's phase, a soft sun glow by day. It draws when the camera moves (from the same
 * frames that move the DOM) or when the look changes, and never on a loop of its own except for the
 * one short colour tween after a change. The canvas is `aria-hidden` and ignores the pointer.
 *
 * Coordinates: "art" units are the world's (a place is 390 by 844); a canvas pixel is
 * `(art + bleed) * artScale * dpr` across and down. Y is measured down from the Surface's top.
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
const MOON_COLOUR: Rgb = [236, 227, 199];
const SUN_COLOUR: Rgb = [251, 244, 225];
const WARM_COLOUR: Rgb = [240, 173, 85];
const STAR_COLOUR: Rgb = [243, 233, 210];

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

export interface SkyPainter {
  /** Takes on a new look, easing the colours and the sun over `TWEEN_MS` unless `instant`. */
  look(next: SkyLook, instant?: boolean): void;
  /** Draws for this camera and viewport. */
  frame(cam: CamState, fit: ViewportFit): void;
  dispose(): void;
}

/** A painter for `canvas`, or null where there is no 2D canvas (jsdom, a refused context). */
export function createSkyPainter(canvas: HTMLCanvasElement): SkyPainter | null {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return null;
  const c = ctx;

  const stars = makeStars();
  let cam: CamState | null = null;
  let fit: ViewportFit | null = null;
  let shown: SkyLook | null = null;
  let tween: { from: SkyLook; to: SkyLook; start: number } | null = null;
  let raf = 0;
  let size = '';
  let blank = false;

  /** Sizes the canvas to the stage at up to 2x; returns the pixel ratio. */
  const resize = (f: ViewportFit): number => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const key = `${f.stageW}x${f.stageH}@${dpr}`;
    if (key !== size) {
      size = key;
      canvas.width = Math.round(f.stageW * dpr);
      canvas.height = Math.round(f.stageH * dpr);
      blank = false;
    }
    return dpr;
  };

  const draw = () => {
    if (!cam || !fit || !shown) return;
    const look = shown;
    const f = fit;
    const dpr = resize(f);
    const k = f.artScale * dpr;
    const cy = camArtY(cam.y, f.viewH);
    // Art to canvas pixels: x from the core's left edge, y down from the Surface's top.
    const toX = (ax: number) => (ax + f.bleedX) * k;
    const toY = (ay: number) => (ay + f.bleedY) * k;

    const end = toY(SKY_END - cy);
    if (end <= 0) {
      // Dived below the sky: nothing to paint, and nothing to clear twice.
      if (!blank) c.clearRect(0, 0, canvas.width, canvas.height);
      blank = true;
      return;
    }
    blank = false;
    c.clearRect(0, 0, canvas.width, canvas.height);

    const g = c.createLinearGradient(0, toY(SKY_TOP - cy), 0, toY(WATER - cy));
    g.addColorStop(0, rgba(look.sky));
    g.addColorStop(1, rgba(look.skylow));
    c.fillStyle = g;
    c.fillRect(0, 0, canvas.width, Math.min(canvas.height, end));

    const b = bodies(look.sun);

    if (b.stars > 0.01) {
      const span = starSpan(f.viewW);
      c.fillStyle = rgba(STAR_COLOUR);
      for (const s of stars) {
        const ay = farY(s.y, cy, cam.vy, STAR_Y);
        if (ay + f.bleedY < -4 || ay + f.bleedY > f.viewH + 4) continue;
        const ax = starX(s.u, cam.x, span, cam.vx);
        c.globalAlpha = s.a * b.stars;
        c.beginPath();
        c.arc(ax * k, toY(ay), s.r * k, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
    }

    if (b.moon > 0.01) {
      const x = toX(farX(MOON.baseX, cam.x, cam.vx));
      const y = toY(farY(MOON.worldY, cy, cam.vy));
      const r = MOON.r * k;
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
      const x = toX(farX(spot.x, cam.x, cam.vx));
      const y = toY(farY(spot.worldY, cy, cam.vy));
      const r = 30 * k;
      const tint = mixRgb(SUN_COLOUR, WARM_COLOUR, 0.55 * sunWarmth(look.sun));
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
      const was = shown;
      if (!was || instant) {
        tween = null;
        shown = next;
        draw();
        return;
      }
      if (raf) cancelAnimationFrame(raf);
      tween = { from: was, to: next, start: performance.now() };
      raf = requestAnimationFrame(step);
    },
    frame(nextCam, nextFit) {
      cam = nextCam;
      fit = nextFit;
      draw();
    },
    dispose() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      tween = null;
    },
  };
}
