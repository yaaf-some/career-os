/**
 * EVO-12: the token palette in index.css keeps WCAG contrast in both schemes
 * (text 4.5:1, control boundaries and accent fills 3:1).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8');
const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));

function pair(token: string): [string, string] {
  const match = root.match(new RegExp(`${token}: light-dark\\((#[0-9a-fA-F]{6}), (#[0-9a-fA-F]{6})\\)`));
  if (!match) throw new Error(`${token} is not a light-dark() hex pair`);
  return [match[1], match[2]];
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `color` at `alpha` over `base`, as the browser composites a soft token. */
function over(color: string, base: string, alpha: number): string {
  const mixed = [1, 3, 5].map((i) =>
    Math.round(
      parseInt(color.slice(i, i + 2), 16) * alpha + parseInt(base.slice(i, i + 2), 16) * (1 - alpha),
    )
      .toString(16)
      .padStart(2, '0'),
  );
  return `#${mixed.join('')}`;
}

/** The percentage of a `-soft` token, read from index.css. */
function softAlpha(token: string): number {
  const match = root.match(
    new RegExp(`${token}-soft: color-mix\\(in oklab, var\\(${token}\\) (\\d+)%, transparent\\)`),
  );
  if (!match) throw new Error(`${token}-soft is not a color-mix with transparent`);
  return Number(match[1]) / 100;
}

const SURFACES = ['--bg-canvas', '--bg-surface', '--bg-raised'];
const EVERY_BACKGROUND = [...SURFACES, '--bg-sidebar'];
const CHECKS: [string, string[], number][] = [
  ['--text-primary', SURFACES, 4.5],
  ['--text-secondary', SURFACES, 4.5],
  ['--text-muted', SURFACES, 4.5],
  ['--accent-strong', EVERY_BACKGROUND, 4.5],
  ['--status-good', ['--bg-canvas', '--bg-surface'], 4.5],
  ['--status-bad', ['--bg-canvas', '--bg-surface'], 4.5],
  ['--status-warn', ['--bg-canvas', '--bg-surface'], 4.5],
  ['--border-control', ['--bg-canvas', '--bg-surface'], 3],
  // Focus rings, fills and icons.
  ['--accent', EVERY_BACKGROUND, 3],
  ['--accent-ink', ['--accent-strong'], 4.5],
];

/** Text on its own soft fill (badges, chips, notices). */
const TINTED: [text: string, soft: string][] = [
  ['--accent-strong', '--accent'],
  ['--text-primary', '--accent'],
  ['--status-good', '--status-good'],
  ['--status-bad', '--status-bad'],
  ['--status-warn', '--status-warn'],
];

describe('token contrast', () => {
  it('uses the locked blueprint values', () => {
    expect(pair('--bg-canvas')).toEqual(['#faf8f5', '#0f1012']);
    expect(pair('--bg-surface')).toEqual(['#ffffff', '#16181c']);
    expect(pair('--border-hairline')).toEqual(['#e7e4dd', '#262930']);
    // The owner replaced the dark ice blue with a warm accent (EVO-12 phase 2).
    expect(pair('--accent')).toEqual(['#c85a32', '#e58f6c']);
    expect(pair('--accent-strong')).toEqual(['#b0492a', '#e58f6c']);
  });

  for (const [fg, soft] of TINTED) {
    it(`${fg} on ${soft}-soft over a sheet is at least 4.5:1`, () => {
      const alpha = softAlpha(soft);
      const [fgLight, fgDark] = pair(fg);
      const [softLight, softDark] = pair(soft);
      const [baseLight, baseDark] = pair('--bg-surface');
      expect(contrast(fgLight, over(softLight, baseLight, alpha))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(fgDark, over(softDark, baseDark, alpha))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('keeps monogram initials at 4.5:1 on their 8% tint', () => {
    for (let hue = 1; hue <= 8; hue += 1) {
      const [light, dark] = pair(`--hue-${hue}`);
      const [baseLight, baseDark] = pair('--bg-surface');
      expect(contrast(light, over(light, baseLight, 0.08))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark, over(dark, baseDark, 0.08))).toBeGreaterThanOrEqual(4.5);
    }
  });

  for (const [fg, backgrounds, min] of CHECKS) {
    for (const bg of backgrounds) {
      it(`${fg} on ${bg} is at least ${min}:1 in light and dark`, () => {
        const [fgLight, fgDark] = pair(fg);
        const [bgLight, bgDark] = pair(bg);
        expect(contrast(fgLight, bgLight)).toBeGreaterThanOrEqual(min);
        expect(contrast(fgDark, bgDark)).toBeGreaterThanOrEqual(min);
      });
    }
  }

  it('has no global reduced-motion kill switch (motion guide)', () => {
    expect(css).not.toMatch(/animation-duration:\s*0\.01ms/);
  });
});
