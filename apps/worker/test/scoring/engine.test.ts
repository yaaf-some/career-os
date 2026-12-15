import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION, evaluate, type FitResult, type PostingFacts } from '../../src/scoring/engine';
import { BANK, CONFIG, GOLDEN } from './golden';

const byName = (name: string): PostingFacts => {
  const g = GOLDEN.find((x) => x.name === name);
  if (!g) throw new Error(`no golden case ${name}`);
  return g.posting;
};
const run = (name: string): FitResult => evaluate(byName(name), BANK, CONFIG);
const scored = (name: string) => {
  const r = run(name);
  if (r.verdict !== 'score') throw new Error(`${name} was dropped on ${r.primaryRule}`);
  return r;
};
const dropped = (name: string) => {
  const r = run(name);
  if (r.verdict !== 'drop') throw new Error(`${name} was scored ${r.score}`);
  return r;
};

describe('gates come before scores', () => {
  it.each([
    ['senior-title', 'level_title'],
    ['years-hard-over', 'level_years'],
    ['commission-only', 'pay'],
    ['base-under-floor', 'pay'],
    ['degree-required', 'degree'],
    ['out-of-radius-onsite', 'location'],
  ])('%s drops on %s and carries no score', (name, rule) => {
    const r = dropped(name);
    expect(r.primaryRule).toBe(rule);
    expect('score' in r).toBe(false);
  });

  it('records every gate that fired, the first in order as primary', () => {
    const r = dropped('several-gates');
    expect(r.primaryRule).toBe('clearance');
    expect(r.matchedRules).toEqual(['clearance', 'dealbreakers', 'level_title', 'pay']);
  });

  it('never drops on unknown fields', () => {
    const r = scored('unknown-never-drops');
    expect(r.flags).toEqual(['no_requirements', 'pay_unknown', 'remote_policy_unknown', 'years_unknown']);
  });

  it('does not gate on preferred years or on a remote posting outside the radius', () => {
    scored('years-preferred-over');
    scored('out-of-radius-but-remote');
  });
});

describe('the rubric', () => {
  it('uses integer hundredths and caps at 10000', () => {
    for (const g of GOLDEN) {
      const r = evaluate(g.posting, BANK, CONFIG);
      if (r.verdict !== 'score') continue;
      expect(Number.isInteger(r.score)).toBe(true);
      expect(r.score).toBeLessThanOrEqual(10000);
      for (const p of r.parts) expect(Number.isInteger(p.hundredths)).toBe(true);
      expect(r.parts.reduce((s, p) => s + p.hundredths, 0)).toBe(r.score);
    }
  });

  it('hand-checked: strong fit', () => {
    // stack: linux 3*100 + terraform 2*80 = 460 of 500 -> 35*100*460/500 = 3220
    // level: 1 year asked, 1 held -> 100% of 25 = 2500
    // culture: 1 positive kind -> 65% of 25 = 1625
    // logistics: remote 40 + pay 60 = 100% of 15 = 1500
    const r = scored('strong-fit');
    expect(r.parts.map((p) => p.hundredths)).toEqual([3220, 2500, 1625, 1500]);
    expect(r.score).toBe(8845);
    expect(r.gaps).toEqual([]);
  });

  it('hand-checked: partial fit lists its gaps by name', () => {
    // linux 300 + kubernetes (lab 70) 2*70=140 + rust 0 = 440 of 600 -> 35*100*440/600 = 2566.67 -> 2567
    const r = scored('partial-fit-with-gaps');
    expect(r.parts[0]?.hundredths).toBe(2567);
    expect(r.gaps).toEqual(['rust']);
  });

  it('counts no fact whose status or allowed uses forbid it', () => {
    const r = scored('tbd-fact-does-not-count');
    expect(r.parts[0]?.hundredths).toBe(0);
    expect(r.gaps).toEqual(['golang', 'python']);
  });

  it('a lab counts for less than verified production work', () => {
    const lab = evaluate(
      { ...byName('no-requirements'), requirements: [{ key: 'kubernetes', weight: 2 }] },
      BANK,
      CONFIG,
    );
    const prod = evaluate(
      { ...byName('no-requirements'), requirements: [{ key: 'linux', weight: 2 }] },
      BANK,
      CONFIG,
    );
    if (lab.verdict !== 'score' || prod.verdict !== 'score') throw new Error('expected scores');
    expect(lab.score).toBeLessThan(prod.score);
  });

  it('travel is information only: it changes no score and no verdict', () => {
    const a = evaluate(byName('customer-facing-with-travel'), BANK, CONFIG);
    const b = evaluate({ ...byName('customer-facing-with-travel'), travelPercent: 0 }, BANK, CONFIG);
    const c = evaluate({ ...byName('customer-facing-with-travel'), travelPercent: 100 }, BANK, CONFIG);
    if (a.verdict !== 'score' || b.verdict !== 'score' || c.verdict !== 'score')
      throw new Error('expected scores');
    expect(a.score).toBe(b.score);
    expect(a.score).toBe(c.score);
    expect(a.info.travelPercent).toBe(40);
  });
});

describe('reproducibility', () => {
  it('gives byte-identical output for 100 shuffles of every input list', () => {
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const shuffle = <T>(xs: readonly T[]): T[] => {
      const a = [...xs];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [a[i], a[j]] = [a[j] as T, a[i] as T];
      }
      return a;
    };
    for (const g of GOLDEN) {
      const want = JSON.stringify(evaluate(g.posting, BANK, CONFIG));
      for (let i = 0; i < 100; i++) {
        const p: PostingFacts = {
          ...g.posting,
          requirements: shuffle(g.posting.requirements),
          signals: shuffle(g.posting.signals),
          dealbreakerHits: shuffle(g.posting.dealbreakerHits),
        };
        const cfg = {
          ...CONFIG,
          seniorTitleTerms: shuffle(CONFIG.seniorTitleTerms),
          cultureUp: shuffle(CONFIG.cultureUp),
        };
        expect(JSON.stringify(evaluate(p, shuffle(BANK), cfg))).toBe(want);
      }
    }
  });
});

describe('engine version pin', () => {
  it('fails when results change without bumping ENGINE_VERSION', async () => {
    const all = GOLDEN.map((g) => [g.name, evaluate(g.posting, BANK, CONFIG)]);
    const bytes = new TextEncoder().encode(JSON.stringify(all));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    // If this fails on purpose (a rule, formula or order changed): bump ENGINE_VERSION in
    // src/scoring/types.ts, then update PINNED and PINNED_VERSION together.
    const PINNED_VERSION = 4; // 4: the default senior-title words (scoring/adapter.ts) join every copy's own
    const PINNED = '379a6348b639b7e05831c1e46b19090390cadd7e82c942bf07d0e8ca14629e24';
    expect(ENGINE_VERSION).toBe(PINNED_VERSION);
    expect(hex).toBe(PINNED);
  });
});
