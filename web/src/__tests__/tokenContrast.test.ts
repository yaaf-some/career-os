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

const SURFACES = ['--bg-canvas', '--bg-surface', '--bg-raised'];
const CHECKS: [string, string[], number][] = [
  ['--text-primary', SURFACES, 4.5],
  ['--text-secondary', SURFACES, 4.5],
  ['--text-muted', SURFACES, 4.5],
  ['--accent-strong', SURFACES, 4.5],
  ['--status-good', ['--bg-canvas', '--bg-surface'], 4.5],
  ['--status-bad', ['--bg-canvas', '--bg-surface'], 4.5],
  ['--status-warn', ['--bg-canvas', '--bg-surface'], 4.5],
  ['--border-control', ['--bg-canvas', '--bg-surface'], 3],
  ['--accent', ['--bg-canvas', '--bg-surface'], 3],
  ['--accent-ink', ['--accent-strong'], 4.5],
];

describe('token contrast', () => {
  it('uses the locked blueprint values', () => {
    expect(pair('--bg-canvas')).toEqual(['#faf8f5', '#0f1012']);
    expect(pair('--bg-surface')).toEqual(['#ffffff', '#16181c']);
    expect(pair('--border-hairline')).toEqual(['#e7e4dd', '#262930']);
    expect(pair('--accent')).toEqual(['#c85a32', '#60a5fa']);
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
