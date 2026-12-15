/**
 * The four warm lamp colours. Each one's button text must read on its fill, its text
 * tone must read on the ground and on the logbook's night/day paper, and the ink must
 * read on its tint, all at 4.5:1 (WCAG 2.2 AA).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCENTS, DEFAULT_ACCENT } from '@/app/accents';

const css = readFileSync(join(process.cwd(), 'src/app/app.css'), 'utf8');

type Rgb = [number, number, number];

/** OKLCH to linear sRGB, clipped to the gamut. */
function oklchToLinear(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (v: number) => Math.min(1, Math.max(0, v));
  return [
    clip(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    clip(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    clip(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
  ];
}

function hexToLinear(hex: string): Rgb {
  const srgb = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  return srgb.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (x: Rgb, y: Rgb) => {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};

/** A token's value as linear sRGB: an `oklch()` literal, or a `var()` of a base token. */
function color(token: string): Rgb {
  const match = css.match(new RegExp(`${token}: (oklch\\([^)]*\\)|var\\(--[\\w-]+\\))`));
  if (!match) throw new Error(`no ${token} in app.css`);
  const value = match[1];
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (ref) return color(ref[1]);
  const [l, c, h] = value.match(/[\d.]+/g)!.map(Number);
  return oklchToLinear(l, c, h);
}

describe('lamp colours', () => {
  const ground = color('--ground');
  const ink = color('--ink');
  const nightPaper = hexToLinear('#d8c8a2');
  const dayPaper = hexToLinear('#f3e9d2');

  it('has four warm lamp colours with amber as default, three mapped through data-accent', () => {
    expect(ACCENTS).toHaveLength(4);
    expect(DEFAULT_ACCENT).toBe('amber');
    expect(css.match(/\.app\[data-accent="[a-z]+"\]/g)).toHaveLength(3);
  });

  it.each(ACCENTS.map((a) => a.id))(
    '%s: button text, text tone, tint, and paper links all read at >= 4.5:1',
    (id) => {
      expect(
        contrast(color(`--c-${id}-on`), color(`--c-${id}`)),
        'button text on fill',
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color(`--c-${id}-text`), ground), 'text tone on ground').toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, color(`--c-${id}-tint`)), 'ink on tint').toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(color(`--c-${id}-text`), nightPaper),
        'text tone on night paper',
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color(`--c-${id}-text`), dayPaper), 'text tone on day paper').toBeGreaterThanOrEqual(
        4.5,
      );
    },
  );

  it.each(ACCENTS.map((a) => a.id))('%s: has its palette and its data-accent mapping', (id) => {
    for (const part of ['', '-on', '-text', '-tint']) expect(css).toContain(`--c-${id}${part}:`);
    // Amber is the default on .app itself; every other lamp colour maps through data-accent.
    if (id !== 'amber') expect(css).toContain(`.app[data-accent="${id}"]`);
  });

  it('keeps the body text and night/day paper ink readable', () => {
    expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color('--soft'), ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hexToLinear('#1f180b'), nightPaper)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hexToLinear('#5a4d33'), nightPaper)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hexToLinear('#1f2a22'), dayPaper)).toBeGreaterThanOrEqual(4.5);
  });
});
