/**
 * Interview prep (ADR-028). Pure: same input, same prep. No model text: each requirement gets the
 * owner's own verified fact statements, copied byte for byte, or is listed as something to
 * prepare. Reads the same strip as the decide card and the cover note.
 */
import { type RequirementInput, stripWithSupport } from '../scoring/adapter';
import { STRENGTH } from '../scoring/parts';
import { matchOf } from './brief';
import { statementProblem } from './check';
import type { TailorFact } from './types';

/** Facts to talk about for one requirement, the strongest first. */
export const PREP_MAX_FACTS = 3;

export interface PrepFact {
  factId: string;
  versionId: string;
  statement: string;
}

export interface PrepItem {
  skill: string;
  level: 'must' | 'nice';
  /** The posting's own words. Data: shown as text, never as markup. */
  quote: string;
  /** `talk`: verified facts cover it. `near`: close but no fact claims it. `prepare`: nothing to say yet. */
  state: 'talk' | 'near' | 'prepare';
  /** Why `prepare`: no fact in the bank, a skill the app does not know, or facts not yet verified. */
  why: 'missing' | 'unknown' | 'unverified' | null;
  facts: PrepFact[];
}

export interface Prep {
  items: PrepItem[];
  counts: { talk: number; near: number; prepare: number };
}

/** A fact may be spoken to when it is current, verified, not retired and its statement is clean. */
export function talkable(f: TailorFact): boolean {
  return f.current && !f.retired && f.status === 'verified' && statementProblem(f.statement) === null;
}

/** Strongest kind first, then id, so the same bank always gives the same order. */
function order(a: TailorFact, b: TailorFact): number {
  return STRENGTH[b.kind] - STRENGTH[a.kind] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function composePrep(requirements: readonly RequirementInput[], bank: readonly TailorFact[]): Prep {
  const items: PrepItem[] = stripWithSupport(requirements, bank).map((s, i) => {
    const base = { skill: s.skill, level: s.level, quote: s.quote };
    if (s.coverage === 'unknown') return { ...base, state: 'prepare', why: 'unknown', facts: [] };
    if (s.coverage === 'missing') return { ...base, state: 'prepare', why: 'missing', facts: [] };
    const facts = s.support
      .filter(talkable)
      .sort(order)
      .slice(0, PREP_MAX_FACTS)
      .map((f) => ({ factId: f.id, versionId: f.versionId, statement: f.statement }));
    if (s.coverage === 'stretch' || matchOf(requirements[i]!, bank).match === 'close')
      return { ...base, state: 'near', why: null, facts };
    if (facts.length === 0) return { ...base, state: 'prepare', why: 'unverified', facts: [] };
    return { ...base, state: 'talk', why: null, facts };
  });
  const count = (state: PrepItem['state']) => items.filter((i) => i.state === state).length;
  return { items, counts: { talk: count('talk'), near: count('near'), prepare: count('prepare') } };
}
