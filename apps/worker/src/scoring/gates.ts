import { GATE_ORDER, type GateId, type PostingFacts, type ScoringConfig } from './types';

type GateTest = (p: PostingFacts, c: ScoringConfig) => boolean;

/** Customer-facing roles the owner wants (a role family), whose title holds the word "manager". */
const NOT_SENIOR_PHRASES: readonly string[] = ['technical account manager'];

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean);

/** The title padded with spaces, words only, so a term matches as a run of whole words. */
const padded = (title: string) => ` ${words(title).join(' ')} `;

function namesAny(paddedTitle: string, terms: readonly string[]): boolean {
  return terms.some((t) => {
    const term = words(t).join(' ');
    return term.length > 0 && paddedTitle.includes(` ${term} `);
  });
}

/** True when the title names one of the terms as a run of whole words ("SRE" in "SRE II"). */
export function titleNames(titleText: string, terms: readonly string[]): boolean {
  return namesAny(padded(titleText), terms);
}

/**
 * A seniority term may be several words ("Head of", "Vice President"): match it as a run of whole
 * words, so "Lead" fires on "Team Lead" but not on "Leadership".
 */
export function titleHasTerm(titleText: string, terms: readonly string[]): boolean {
  let title = padded(titleText);
  // A role that carries a seniority word without being senior or a people manager.
  for (const phrase of NOT_SENIOR_PHRASES) title = title.replaceAll(` ${phrase} `, ' ');
  return namesAny(title, terms);
}

/**
 * Each gate returns true only on positive evidence. "Unknown" (null, empty)
 * never drops a posting (ADR-015): a missing field is a flag, not a verdict.
 * The kind of work is the one gate read from the title's absence of a term: a title is always there.
 */
const TESTS: Record<GateId, GateTest> = {
  kind: (p, c) => c.workTitleTerms.length > 0 && !titleNames(p.title, c.workTitleTerms),
  clearance: (p, c) => !c.clearanceHeld && p.clearanceRequired === true,
  location: (p) => p.place === 'elsewhere',
  dealbreakers: (p) => p.dealbreakerHits.length > 0,
  level_title: (p, c) => titleHasTerm(p.title, c.seniorTitleTerms),
  pay: (p, c) => p.comp.commissionOnly || (p.comp.baseMin !== null && p.comp.baseMin < c.baseFloor),
};

/** Every gate that fires, in the fixed GATE_ORDER. */
export function runGates(p: PostingFacts, c: ScoringConfig): GateId[] {
  return GATE_ORDER.filter((id) => TESTS[id](p, c));
}
