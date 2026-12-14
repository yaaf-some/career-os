/** Stones and weights are objects in the water: a weight is as wide as the jobs it holds are many, and no list sheet is left. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { weightWidth } from '../app/world/Deep';

const read = (f: string) => readFileSync(join(resolve(__dirname, '../app/world'), f), 'utf8');

describe('a weight is sized by the jobs it holds', () => {
  it('grows with each job and stops growing at twelve', () => {
    expect(weightWidth(2)).toBeGreaterThan(weightWidth(1));
    expect(weightWidth(5)).toBeGreaterThan(weightWidth(2));
    expect(weightWidth(12)).toBe(weightWidth(40));
  });

  it('is wide enough for a requirement inked on it, and never past the Deep column', () => {
    expect(weightWidth(1)).toBeGreaterThanOrEqual(92);
    expect(weightWidth(12)).toBeLessThanOrEqual(160);
  });
});

describe('stones and weights are not cards or sheets', () => {
  it('the Shallows and the Deep open the wet note, not a list sheet', () => {
    const logs = read('Logbooks.tsx');
    expect(logs).not.toContain('WeightLog');
    expect(logs).not.toContain('StoneLog');
    const world = read('World.tsx');
    expect(world).not.toContain('<WeightLog');
    expect(world).not.toContain('<StoneLog');
    expect(read('Shallows.tsx')).not.toContain('w-near-score');
  });

  it('the requirement is inked on the stone and the weight', () => {
    expect(read('Shallows.tsx')).toContain('w-stone-ink');
    expect(read('Deep.tsx')).toContain('w-weight-ink');
  });
});
