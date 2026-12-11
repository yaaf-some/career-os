// @vitest-environment node
/**
 * The water's colours, read straight from app.css: every pair of text on its ground clears 4.5:1
 * (WCAG AA), so a change to a token cannot quietly make the app hard to read.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../app/app.css', import.meta.url)), 'utf8');
const tokens = new Map([...css.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/g)].map((m) => [m[1], m[2]]));

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const token = (name: string) => {
  const hex = tokens.get(name);
  if (!hex) throw new Error(`app.css has no --${name}`);
  return hex;
};

/** Text, then the ground it sits on. */
const PAIRS: [string, string][] = [
  ['foam', 'deep'],
  ['foam-soft', 'deep'],
  ['foam', 'hull'],
  ['foam-soft', 'hull'],
  ['tide', 'deep'],
  ['tide', 'abyss'],
  ['tide-ink', 'tide'],
  ['danger', 'deep'],
  ['air-ink', 'air'],
  ['air-ink', 'air-2'],
  ['air-soft', 'air'],
  ['air-soft', 'air-2'],
  ['air-tide', 'air'],
  ['air-danger', 'air'],
  ['sand-ink', 'sand-card'],
  ['sand-ink', 'sand'],
];

describe('palette', () => {
  it.each(PAIRS)('%s on %s reads at 4.5:1 or better', (text, ground) => {
    expect(contrast(token(text), token(ground))).toBeGreaterThanOrEqual(4.5);
  });
});
