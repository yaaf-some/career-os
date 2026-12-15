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
    ['not-the-kind-of-work', 'kind'],
    ['senior-title', 'level_title'],
    ['commission-only', 'pay'],
    ['base-under-floor', 'pay'],
    ['onsite-elsewhere', 'location'],
    ['remote-limited-to-another-region', 'location'],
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

  it('checks the kind of work first', () => {
    const r = evaluate({ ...byName('several-gates'), title: 'Lead Account Executive' }, BANK, CONFIG);
    if (r.verdict !== 'drop') throw new Error('expected a drop');
    expect(r.primaryRule).toBe('kind');
    expect(r.matchedRules[0]).toBe('kind');
  });

  it('matches a work term as whole words and turns the check off when the list is empty', () => {
    const p = { ...byName('no-requirements'), title: 'SRE II' };
    expect(evaluate(p, BANK, CONFIG).verdict).toBe('score');
    const cloudless = { ...byName('no-requirements'), title: 'Cloudant Sales Specialist' };
    expect(evaluate(cloudless, BANK, CONFIG).verdict).toBe('drop');
    expect(evaluate(cloudless, BANK, { ...CONFIG, workTitleTerms: [] }).verdict).toBe('score');
  });

  it('never drops on unknown fields', () => {
    const r = scored('unknown-never-drops');
    expect(r.flags).toEqual(['no_requirements', 'pay_unknown', 'remote_policy_unknown', 'years_unknown']);
  });

  it('a clearance drops only when it must already be held and the owner holds none', () => {
    const needs = { ...byName('no-requirements'), clearanceRequired: true };
    expect(evaluate(needs, BANK, CONFIG)).toMatchObject({ verdict: 'drop', primaryRule: 'clearance' });
    // "Able to obtain" reaches the engine as false (extract/facts.ts) and never drops.
    expect(evaluate({ ...needs, clearanceRequired: false }, BANK, CONFIG).verdict).toBe('score');
    expect(evaluate(needs, BANK, { ...CONFIG, clearanceHeld: true }).verdict).toBe('score');
  });

  it('location gates only on a known place outside the area', () => {
    scored('hybrid-in-the-area');
    expect(
      evaluate({ ...byName('no-requirements'), remotePolicy: 'onsite', place: null }, BANK, CONFIG).verdict,
    ).toBe('score');
  });
});

describe('stretches are not drops', () => {
  it('years over the maximum scores with a flag and loses level credit', () => {
    const r = scored('years-hard-over');
    expect(r.flags).toContain('years_stretch');
    // 5 asked, 1 held: 4 years over at 25 each leaves nothing of the level part.
    expect(r.parts[1]?.hundredths).toBe(0);
    expect(scored('years-preferred-over').flags).toContain('years_stretch');
  });

  it('within the maximum, extra years cost a step each without a flag', () => {
    const r = evaluate({ ...byName('no-requirements'), years: { min: 3, hard: true } }, BANK, CONFIG);
    if (r.verdict !== 'score') throw new Error('expected a score');
    // 3 asked, 1 held: 2 years over -> 50% of 25 = 1250.
    expect(r.parts[1]?.hundredths).toBe(1250);
    expect(r.flags).not.toContain('years_stretch');
  });

  it('a strict degree the owner lacks is a stretch; a held degree is met', () => {
    const r = scored('degree-required');
    expect(r.flags).toContain('degree_stretch');
    // 1 year asked, 1 held = 100%, less 25 for the degree -> 75% of 25 = 1875.
    expect(r.parts[1]?.hundredths).toBe(1875);
    const held = evaluate(byName('degree-required'), BANK, { ...CONFIG, degreeHeld: true });
    if (held.verdict !== 'score') throw new Error('expected a score');
    expect(held.parts[1]?.hundredths).toBe(2500);
    expect(held.flags).not.toContain('degree_stretch');
  });
});

describe('the rubric', () => {
  it('weighs three parts summing to 100: no culture part', () => {
    const r = scored('strong-fit');
    expect(r.parts.map((p) => p.name)).toEqual(['stack', 'level', 'logistics']);
    expect(r.parts.reduce((s, p) => s + p.weight, 0)).toBe(100);
  });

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
    // stack: linux 3*100 + terraform 2*80 = 460 of 500 -> 60*100*460/500 = 5520
    // level: 1 year asked, 1 held -> 100% of 25 = 2500
    // logistics: remote 40 + pay 60 = 100% of 15 = 1500
    const r = scored('strong-fit');
    expect(r.parts.map((p) => p.hundredths)).toEqual([5520, 2500, 1500]);
    expect(r.score).toBe(9520);
    expect(r.gaps).toEqual([]);
  });

  it('hand-checked: partial fit lists its gaps by name', () => {
    // linux 300 + kubernetes (lab 70) 2*70=140 + rust 0 = 440 of 600 -> 60*100*440/600 = 4400
    const r = scored('partial-fit-with-gaps');
    expect(r.parts[0]?.hundredths).toBe(4400);
    expect(r.gaps).toEqual(['rust']);
  });

  it('hand-checked: missing information earns half, never full marks', () => {
    // stack: no requirements, half of 60 = 3000; level: years unknown, half of 25 = 1250;
    // logistics: unknown place 20 + unknown pay 30 = 50% of 15 = 750.
    const r = scored('unknown-never-drops');
    expect(r.parts.map((p) => p.hundredths)).toEqual([3000, 1250, 750]);
    expect(r.score).toBe(5000);
  });

  it('a requirement outside the vocabulary counts at half credit, flagged and not a gap', () => {
    // linux 3*100 + outside 3*50 = 450 of 600 -> 60*100*450/600 = 4500
    const r = scored('outside-the-vocabulary');
    expect(r.parts[0]?.hundredths).toBe(4500);
    expect(r.gaps).toEqual([]);
    expect(r.flags).toContain('requirements_outside_vocabulary');
    expect(r.parts[0]?.reason).toContain('1 outside the vocabulary');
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

  it('platform and customer-facing work rank the same', () => {
    expect(scored('customer-facing-with-travel').score).toBe(scored('platform-twin').score);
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
          dealbreakerHits: shuffle(g.posting.dealbreakerHits),
        };
        const cfg = {
          ...CONFIG,
          seniorTitleTerms: shuffle(CONFIG.seniorTitleTerms),
          workTitleTerms: shuffle(CONFIG.workTitleTerms),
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
    const PINNED_VERSION = 5; // 5: the kind-of-work gate, stretches for years and degree, no culture part (#442)
    const PINNED = '98173fd8377cb52f45d67ffaa6098d0e305946835117658364f3823216baa38d';
    expect(ENGINE_VERSION).toBe(PINNED_VERSION);
    expect(hex).toBe(PINNED);
  });
});
