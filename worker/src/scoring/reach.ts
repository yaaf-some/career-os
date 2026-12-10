/**
 * "One skill away" (ADR-029): for each skill the fact bank does not cover yet, how many open
 * postings would clear the match floor if it were covered by project work, and how far each
 * would rise.
 *
 * Pure: no database, no clock. It runs the real engine twice per (posting, skill): once on the
 * bank as it is, once with one assumed project fact for that skill added. Gates do not read the
 * fact bank, so a posting the gates drop stays dropped and is left out; only the stack part can
 * move. Because the numbers come from `evaluate` itself, they cannot drift from the scorer's.
 */
import { evaluate } from './engine';
import { matchTag, STRENGTH } from './parts';
import type { Fact, PostingFacts, ScoringConfig } from './types';

/** The id of the assumed fact. It never reaches D1. */
export const REACH_FACT_ID = 'reach:assumed';

export interface ReachInput {
  id: string;
  facts: PostingFacts;
  /** The config this posting is scored with (gates off when the owner overruled a filter). */
  config: ScoringConfig;
}

export interface ReachMove {
  id: string;
  /** Integer hundredths, as the engine gives them. */
  from: number;
  to: number;
  /** The posting calls this skill a must (weight 3), not a nice-to-have. */
  must: boolean;
}

export interface ReachEntry {
  /** The skill tag (vocab.ts). */
  skill: string;
  /** How the bank backs it today: nothing, or only a lab or work in progress. */
  coverage: 'missing' | 'stretch';
  /** Postings under the floor today that would clear it. */
  opens: number;
  /** Postings whose score would rise at all. */
  lifts: number;
  /** The rise summed over those postings, in hundredths. */
  hundredths: number;
  /** Postings that would rise: those that clear the floor first, then by new score, then by id. */
  moves: ReachMove[];
}

function assumed(skill: string): Fact {
  return { id: REACH_FACT_ID, tags: [skill], kind: 'project', status: 'verified', allowedUses: ['scoring'] };
}

/**
 * Every uncovered skill that lifts at least one posting, best first: most postings opened,
 * then most points, then the tag's name. `floor` is in hundredths (6500 is a 65 match).
 */
export function reach(postings: readonly ReachInput[], bank: readonly Fact[], floor: number): ReachEntry[] {
  const bySkill = new Map<string, ReachMove[]>();
  for (const p of postings) {
    const keys = new Set(p.facts.requirements.map((r) => r.key));
    const weight = new Map<string, number>();
    for (const r of p.facts.requirements) weight.set(r.key, Math.max(weight.get(r.key) ?? 0, r.weight));
    if (keys.size === 0) continue;
    // Only facts that carry one of this posting's tags can change its stack part.
    const near = bank.filter((f) => f.tags.some((t) => keys.has(t)));
    const base = evaluate(p.facts, near, p.config);
    if (base.verdict !== 'score') continue;
    for (const key of keys) {
      if (matchTag(key, near).strength >= STRENGTH.project) continue;
      const next = evaluate(p.facts, [...near, assumed(key)], p.config);
      if (next.verdict !== 'score' || next.score <= base.score) continue;
      const list = bySkill.get(key) ?? [];
      list.push({ id: p.id, from: base.score, to: next.score, must: weight.get(key) === 3 });
      bySkill.set(key, list);
    }
  }

  const entries: ReachEntry[] = [];
  for (const [skill, moves] of bySkill) {
    const clears = (m: ReachMove) => m.from < floor && m.to >= floor;
    moves.sort((a, b) => Number(clears(b)) - Number(clears(a)) || b.to - a.to || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    entries.push({
      skill,
      coverage: matchTag(skill, bank).strength > 0 ? 'stretch' : 'missing',
      opens: moves.filter(clears).length,
      lifts: moves.length,
      hundredths: moves.reduce((sum, m) => sum + (m.to - m.from), 0),
      moves,
    });
  }
  entries.sort(
    (a, b) => b.opens - a.opens || b.hundredths - a.hundredths || (a.skill < b.skill ? -1 : a.skill > b.skill ? 1 : 0),
  );
  return entries;
}
