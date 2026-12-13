import type { Fact, FactKind, PartResult, PostingFacts, ScoringConfig } from './types';

/**
 * All arithmetic is on integers. A part is `weight * 100` hundredths times a
 * share, where the share is a whole-number ratio (num / den) rounded half up
 * once. No floats, so no result depends on summation order.
 */
function share(weight: number, num: number, den: number): number {
  if (den <= 0) return 0;
  const a = weight * 100 * num;
  return Math.trunc((2 * a + den) / (2 * den));
}

/** Support strength in percent: verified production work counts more than a lab. */
export const STRENGTH: Record<FactKind, number> = { production: 100, project: 80, lab: 70, wip: 40 };

/** A fact may back a score only when its status and allowed uses say so. */
function usable(f: Fact): boolean {
  return f.status !== 'tbd' && f.allowedUses.includes('scoring');
}

/**
 * The one matcher for a tag (ADR-026 decision 4). `strength` is the best any usable fact gives
 * it; `facts` are every usable fact carrying the tag, strongest first, bank order within a
 * strength (a stable sort). Scoring reads only `strength`; coverage and the composer read `facts`.
 */
export function matchTag<F extends Fact>(key: string, bank: readonly F[]): { strength: number; facts: F[] } {
  const facts = bank
    .filter((f) => usable(f) && f.tags.includes(key))
    .sort((a, b) => STRENGTH[b.kind] - STRENGTH[a.kind]);
  return { strength: facts.length ? STRENGTH[facts[0]!.kind] : 0, facts };
}

function bestStrength(key: string, bank: readonly Fact[]): number {
  return matchTag(key, bank).strength;
}

export type Coverage = 'covered' | 'stretch' | 'missing';

/**
 * How well the fact bank backs one requirement tag. The strip in the app shows
 * this, and the stack part scores from the same strength, so they cannot disagree:
 * production or project work covers it, a lab or work in progress is a stretch.
 * `facts` are the usable facts that reach that coverage, strongest first (the composer cites
 * from them, so a next-best fact can stand in for a used one): a covered tag takes project or
 * production facts, a stretch takes every usable fact, a missing tag none.
 */
export function coverageOf<F extends Fact>(
  key: string,
  bank: readonly F[],
): { coverage: Coverage; strength: number; facts: F[] } {
  const { strength, facts } = matchTag(key, bank);
  const coverage: Coverage = strength >= STRENGTH.project ? 'covered' : strength > 0 ? 'stretch' : 'missing';
  const floor =
    coverage === 'covered' ? STRENGTH.project : coverage === 'stretch' ? 1 : Number.POSITIVE_INFINITY;
  return { coverage, strength, facts: facts.filter((f) => STRENGTH[f.kind] >= floor) };
}

export function stackPart(
  p: PostingFacts,
  bank: readonly Fact[],
  c: ScoringConfig,
): { part: PartResult; gaps: string[]; flags: string[] } {
  const reqs = p.requirements;
  if (reqs.length === 0) {
    return {
      part: {
        name: 'stack',
        weight: c.weights.stack,
        hundredths: share(c.weights.stack, 1, 2),
        reason: 'no stated requirements; neutral half credit',
      },
      gaps: [],
      flags: ['no_requirements'],
    };
  }
  let num = 0;
  let den = 0;
  let matched = 0;
  const gaps: string[] = [];
  for (const r of reqs) {
    const s = bestStrength(r.key, bank);
    num += r.weight * s;
    den += r.weight * 100;
    if (s > 0) matched += 1;
    else gaps.push(r.key);
  }
  gaps.sort();
  return {
    part: {
      name: 'stack',
      weight: c.weights.stack,
      hundredths: share(c.weights.stack, num, den),
      reason: `matched ${matched} of ${reqs.length} requirements${gaps.length ? `; gaps: ${gaps.join(', ')}` : ''}`,
    },
    gaps,
    flags: [],
  };
}

export function levelPart(p: PostingFacts, c: ScoringConfig): PartResult {
  // 100% when the ask is within the owner's years; 25 points lost per extra year.
  const years = p.years.min;
  const over = years === null ? 0 : Math.max(0, years - c.ownerYears);
  const pct = Math.max(0, 100 - 25 * over);
  return {
    name: 'level',
    weight: c.weights.level,
    hundredths: share(c.weights.level, pct, 100),
    reason:
      years === null
        ? 'years not stated; full credit'
        : `${years} years asked, ${c.ownerYears} held: ${pct}% reachable`,
  };
}

export function culturePart(p: PostingFacts, c: ScoringConfig): PartResult {
  const kinds = new Set(p.signals.map((s) => s.kind));
  const up = c.cultureUp.filter((k) => kinds.has(k)).length;
  const down = c.cultureDown.filter((k) => kinds.has(k)).length;
  // Start at 50%; +15 per positive kind, -20 per negative kind; clamp 0..100.
  const pct = Math.min(100, Math.max(0, 50 + 15 * up - 20 * down));
  return {
    name: 'culture',
    weight: c.weights.culture,
    hundredths: share(c.weights.culture, pct, 100),
    reason: `${up} positive and ${down} negative signal kinds: ${pct}%`,
  };
}

const REMOTE_PCT: Record<PostingFacts['remotePolicy'], number> = {
  remote: 40,
  hybrid: 30,
  onsite: 20,
  unknown: 20,
};

export function logisticsPart(p: PostingFacts, c: ScoringConfig): PartResult {
  const where = REMOTE_PCT[p.remotePolicy];
  const base = p.comp.baseMin;
  // Unknown pay is neutral (30 of 60). A known base at or above the floor earns the
  // full 60; the pay gate already dropped anything below the floor.
  const pay = base === null ? 30 : 60;
  return {
    name: 'logistics',
    weight: c.weights.logistics,
    hundredths: share(c.weights.logistics, where + pay, 100),
    reason: `${p.remotePolicy} ${where}/40; pay ${base === null ? 'unknown' : 'clears the floor'} ${pay}/60`,
  };
}
