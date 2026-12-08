/**
 * UI redesign: every accent preset keeps WCAG contrast in both schemes, on every
 * background, including the accent-tinted frame and canvas. The tints are
 * mixed in oklab here, exactly as `color-mix(in oklab, …)` does in the browser.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCENTS } from '@/features/settings/appearance/prefs';

const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8');
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block`);
  return css.slice(start, css.indexOf('}', start));
};
const root = block(':root');

type Rgb = [number, number, number];
type Pair = [string, string];

const HEX = '(#[0-9a-fA-F]{6})';

function pairIn(src: string, token: string): Pair {
  const match = src.match(new RegExp(`${token}: light-dark\\(${HEX}, ${HEX}\\)`));
  if (!match) throw new Error(`${token} is not a light-dark() hex pair`);
  return [match[1], match[2]];
}
const pair = (token: string) => pairIn(root, token);

/** A tinted background: `light-dark(color-mix(in oklab, var(--accent) P%, #base), …)`. */
function tint(token: string): [[number, string], [number, string]] {
  const mix = `color-mix\\(in oklab, var\\(--accent\\) ([\\d.]+)%, ${HEX}\\)`;
  const match = root.match(new RegExp(`${token}: light-dark\\(${mix}, ${mix}\\)`));
  if (!match) throw new Error(`${token} is not an accent tint`);
  return [
    [Number(match[1]) / 100, match[2]],
    [Number(match[3]) / 100, match[4]],
  ];
}

const rgb = (hex: string): Rgb =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => {
  const v = Math.min(1, Math.max(0, c));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
};

function toOklab([r, g, b]: Rgb): Rgb {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(fromLinear) as Rgb;
}

/** `color-mix(in oklab, a p, b)`. */
function mixOklab(a: Rgb, b: Rgb, p: number): Rgb {
  const [A, B] = [toOklab(a), toOklab(b)];
  return fromOklab([0, 1, 2].map((i) => A[i] * p + B[i] * (1 - p)) as Rgb);
}

/** `a` at `alpha` over `base`, as the browser composites a translucent fill. */
const over = (a: Rgb, base: Rgb, alpha: number): Rgb =>
  [0, 1, 2].map((i) => a[i] * alpha + base[i] * (1 - alpha)) as Rgb;

function luminance(c: Rgb): number {
  const [r, g, b] = c.map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The percentage of a `-soft` token, read from index.css. */
function softAlpha(token: string): number {
  const match = root.match(
    new RegExp(`${token}-soft: color-mix\\(in oklab, var\\(${token}\\) (\\d+)%, transparent\\)`),
  );
  if (!match) throw new Error(`${token}-soft is not a color-mix with transparent`);
  return Number(match[1]) / 100;
}

/** Every preset's accent pair: Cobalt from :root, the rest from their blocks. */
const PRESETS = ACCENTS.map(({ value }) => {
  const src = value === 'cobalt' ? root : block(`:root[data-accent="${value}"],\n[data-accent-swatch="${value}"]`);
  return { name: value, accent: pairIn(src, '--accent'), strong: pairIn(src, '--accent-strong') };
});

const SCHEMES = [
  ['light', 0],
  ['dark', 1],
] as const;

describe('token contrast', () => {
  it('has a CSS block for every preset in prefs.ts, and none extra', () => {
    const inCss = [...css.matchAll(/:root\[data-accent="([a-z]+)"\]/g)].map((m) => m[1]);
    expect(['cobalt', ...inCss].sort()).toEqual(ACCENTS.map((a) => a.value).sort());
    // The swatch for the default preset repeats the :root values.
    const swatch = block('[data-accent-swatch="cobalt"]');
    expect(pairIn(swatch, '--accent')).toEqual(pair('--accent'));
    expect(pairIn(swatch, '--accent-strong')).toEqual(pair('--accent-strong'));
  });

  for (const preset of PRESETS) {
    for (const [scheme, i] of SCHEMES) {
      describe(`${preset.name} (${scheme})`, () => {
        const accent = rgb(preset.accent[i]);
        const strong = rgb(preset.strong[i]);
        const [frameMix, canvasMix] = [tint('--bg-frame')[i], tint('--bg-canvas')[i]];
        const backgrounds: Record<string, Rgb> = {
          frame: mixOklab(accent, rgb(frameMix[1]), frameMix[0]),
          canvas: mixOklab(accent, rgb(canvasMix[1]), canvasMix[0]),
          surface: rgb(pair('--bg-surface')[i]),
          raised: rgb(pair('--bg-raised')[i]),
        };
        const surface = backgrounds.surface;

        const atLeast = (fg: Rgb, bgs: string[], min: number) => {
          for (const bg of bgs) expect(contrast(fg, backgrounds[bg]), bg).toBeGreaterThanOrEqual(min);
        };
        const ALL = Object.keys(backgrounds);

        it('text tokens are 4.5:1 on every background', () => {
          for (const token of ['--text-primary', '--text-secondary', '--text-muted']) {
            atLeast(rgb(pair(token)[i]), ALL, 4.5);
          }
        });

        it('accent text is 4.5:1 on every background', () => atLeast(strong, ALL, 4.5));

        it('the primary button label is 4.5:1', () => {
          expect(contrast(rgb(pair('--accent-ink')[i]), strong)).toBeGreaterThanOrEqual(4.5);
        });

        it('accent fills and focus rings are 3:1 on every background', () => atLeast(accent, ALL, 3));

        it('text on the accent-soft fill is 4.5:1', () => {
          const soft = over(accent, surface, softAlpha('--accent'));
          expect(contrast(strong, soft)).toBeGreaterThanOrEqual(4.5);
          expect(contrast(rgb(pair('--text-primary')[i]), soft)).toBeGreaterThanOrEqual(4.5);
        });

        it('status text is 4.5:1 and control borders 3:1 on canvas and surface', () => {
          for (const token of ['--status-good', '--status-bad', '--status-warn']) {
            atLeast(rgb(pair(token)[i]), ['canvas', 'surface'], 4.5);
          }
          atLeast(rgb(pair('--border-control')[i]), ['canvas', 'surface'], 3);
        });
      });
    }
  }

  it('keeps status text at 4.5:1 on its own soft fill', () => {
    for (const token of ['--status-good', '--status-bad', '--status-warn']) {
      for (const [, i] of SCHEMES) {
        const fg = rgb(pair(token)[i]);
        const base = rgb(pair('--bg-surface')[i]);
        expect(contrast(fg, over(fg, base, softAlpha(token))), token).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps monogram initials at 4.5:1 on their 8% tint', () => {
    for (let hue = 1; hue <= 8; hue += 1) {
      for (const [, i] of SCHEMES) {
        const fg = rgb(pair(`--hue-${hue}`)[i]);
        const base = rgb(pair('--bg-surface')[i]);
        expect(contrast(fg, over(fg, base, 0.08))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('defaults to Cobalt with the agreed values', () => {
    expect(pair('--accent')).toEqual(['#3a5ccc', '#7d9bff']);
    expect(pair('--accent-strong')).toEqual(['#2f4fb8', '#9db4ff']);
    expect(pair('--bg-surface')).toEqual(['#ffffff', '#1c1e23']);
  });

  it('has no global reduced-motion kill switch (motion guide)', () => {
    expect(css).not.toMatch(/animation-duration:\s*0\.01ms/);
  });
});
