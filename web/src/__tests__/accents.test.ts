/**
 * The twelve accents. Each one's button text must read on its fill and its text tone
 * must read on the ground, both at 4.5:1 (WCAG 2.2 AA), and the ink must read on the
 * tint that marks the current place. The colours are parsed out of app.css, so a new
 * accent cannot ship without passing.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCENTS } from '@/app/accents';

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

describe('accents', () => {
  const ground = color('--ground');
  const ink = color('--ink');

  it('has twelve accents, eleven mapped through data-accent', () => {
    expect(ACCENTS).toHaveLength(12);
    expect(css.match(/\.app\[data-accent="[a-z]+"\]/g)).toHaveLength(11);
  });

  it.each(ACCENTS.map((a) => a.id))('%s: button text, text tone and current-place tint all read', (id) => {
    expect(contrast(color(`--c-${id}-on`), color(`--c-${id}`)), 'button text on fill').toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(`--c-${id}-text`), ground), 'text tone on ground').toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, color(`--c-${id}-tint`)), 'ink on tint').toBeGreaterThanOrEqual(4.5);
  });

  it.each(ACCENTS.map((a) => a.id))('%s: has its palette and its data-accent mapping', (id) => {
    for (const part of ['', '-on', '-text', '-tint']) expect(css).toContain(`--c-${id}${part}:`);
    // Cobalt is the default on .app itself; every other accent maps through data-accent.
    if (id !== 'cobalt') expect(css).toContain(`.app[data-accent="${id}"]`);
  });

  it('keeps the body text readable on the ground', () => {
    expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color('--soft'), ground)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps text readable in the water under the line', () => {
    const deep = hex('--deep');
    const abyss = hex('--abyss');
    for (const [name, fg] of [['foam', hex('--foam')], ['soft foam', hex('--foam-soft')], ['tide', hex('--tide')]] as const) {
      expect(contrast(fg, deep), `${name} on deep`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(fg, abyss), `${name} on abyss`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(hex('--tide-ink'), hex('--tide')), 'tide ink on tide').toBeGreaterThanOrEqual(4.5);
  });
});

/** A `#rrggbb` token as linear sRGB. */
function hex(token: string): Rgb {
  const match = css.match(new RegExp(`${token}: (#[0-9a-f]{6});`));
  if (!match) throw new Error(`no hex ${token} in app.css`);
  const v = match[1];
  const ch = (i: number) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [ch(1), ch(3), ch(5)];
}
