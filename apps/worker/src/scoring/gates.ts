import { GATE_ORDER, type GateId, type PostingFacts, type ScoringConfig } from './types';

type GateTest = (p: PostingFacts, c: ScoringConfig) => boolean;

/** Customer-facing roles the owner wants (a role family), whose title holds the word "manager". */
const NOT_SENIOR_PHRASES: readonly string[] = ['technical account manager'];

/**
 * A term may be several words ("Head of", "Vice President"): match it as a run of whole
 * words, so "Lead" fires on "Team Lead" but not on "Leadership".
 */
export function titleHasTerm(titleText: string, terms: readonly string[]): boolean {
  const words = (s: string) =>
    s
      .toLowerCase()
      .split(/[^a-z0-9+#]+/)
      .filter(Boolean);
  let title = ` ${words(titleText).join(' ')} `;
  // A role that carries a seniority word without being senior or a people manager.
  for (const phrase of NOT_SENIOR_PHRASES) title = title.replaceAll(` ${phrase} `, ' ');
  return terms.some((t) => {
    const term = words(t).join(' ');
    return term.length > 0 && title.includes(` ${term} `);
  });
}

/**
 * Each gate returns true only on positive evidence. "Unknown" (null, empty)
 * never drops a posting (ADR-015): a missing field is a flag, not a verdict.
 */
const TESTS: Record<GateId, GateTest> = {
  clearance: (p, c) => c.dropOnClearance && p.clearanceRequired === true,
  location: (p) => p.commuteOk === false && p.remotePolicy !== 'remote',
  dealbreakers: (p) => p.dealbreakerHits.length > 0,
  level_title: (p, c) => titleHasTerm(p.title, c.seniorTitleTerms),
  level_years: (p, c) => p.years.hard && p.years.min !== null && p.years.min > c.maxRequiredYears,
  degree: (p, c) => c.dropOnRequiredDegree && p.degreeRequired === true,
  pay: (p, c) => p.comp.commissionOnly || (p.comp.baseMin !== null && p.comp.baseMin < c.baseFloor),
};

/** Every gate that fires, in the fixed GATE_ORDER. */
export function runGates(p: PostingFacts, c: ScoringConfig): GateId[] {
  return GATE_ORDER.filter((id) => TESTS[id](p, c));
}
