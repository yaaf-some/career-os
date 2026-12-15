/**
 * Scoring engine types (ADR-015, ADR-021, ADR-024; the rework is issue #442, grill rounds 11 and 12).
 *
 * The engine is pure: it takes already-extracted posting facts, the owner's
 * config and the fact bank, and returns a result. No model, no network, no
 * clock. Extraction (a model reads the posting and quotes it) happens before
 * and is not part of this module.
 */

/** Bump on ANY change to a rule, a formula or the order. A pinned test fails otherwise. */
export const ENGINE_VERSION = 5;

export type RoleFamily = 'platform' | 'customer_facing';
export type RemotePolicy = 'remote' | 'hybrid' | 'onsite' | 'unknown';

/** What extraction reads from one posting. `null` means "the posting does not say". */
export interface PostingFacts {
  title: string;
  /** Information only: both families rank the same (grill round 12). */
  family: RoleFamily;
  remotePolicy: RemotePolicy;
  /**
   * Whether the posting's location suits the owner's home (lib/visibility.ts), decided upstream:
   * `elsewhere` for an onsite or hybrid place outside the owner's area, or a remote posting limited
   * to a region that leaves the owner out. Null when unclear or when no home is set.
   */
  place: 'fits' | 'elsewhere' | null;
  /** A clearance the candidate must already hold. "Able to obtain" is false (extract/facts.ts). */
  clearanceRequired: boolean | null;
  /** Years of experience the posting asks for, and whether it is a hard requirement. */
  years: { min: number | null; hard: boolean };
  /** A degree stated as a hard requirement, with no equivalent experience allowed. */
  degreeRequired: boolean | null;
  comp: { baseMin: number | null; commissionOnly: boolean };
  /** Phrases matching the owner's dealbreaker terms, verbatim from the posting. */
  dealbreakerHits: string[];
  /** Stated requirements; `key` is a normalized tag matched against the fact bank. */
  requirements: Requirement[];
  /** Information only. Never gates, never scored (owner decision, ADR-021). */
  travelPercent: number | null;
}

/** A requirement whose words name no tag in the vocabulary has a key with this prefix. */
export const OUTSIDE_VOCABULARY = 'other:';

export interface Requirement {
  /** A vocabulary tag, or `other:` and the requirement's own words when it names none. */
  key: string;
  /** How much the posting stresses it: 1 (nice to have) to 3 (must have). */
  weight: 1 | 2 | 3;
}

export type FactKind = 'production' | 'project' | 'lab' | 'wip';
export type FactStatus = 'verified' | 'draft' | 'wip' | 'tbd';

/** One entry of the fact bank (ADR-024). */
export interface Fact {
  id: string;
  tags: string[];
  kind: FactKind;
  status: FactStatus;
  /** Document kinds that may cite it; scoring needs 'scoring'. */
  allowedUses: string[];
}

/** The owner's private preferences, versioned as data (ADR-024). Tests use synthetic values. */
export interface ScoringConfig {
  version: string;
  /** Weights sum to 100: stack, level, logistics. */
  weights: { stack: number; level: number; logistics: number };
  /** More required years than this is a stretch (a flag and a lower level part), never a drop. */
  maxRequiredYears: number;
  /** Years the owner can credibly claim; the level part measures the gap. */
  ownerYears: number;
  /** Annual base floor; a known base below it drops the posting. */
  baseFloor: number;
  /** Title words that mean a level out of reach. */
  seniorTitleTerms: string[];
  /** The kind of work: a title must name one of these. Empty turns the check off. */
  workTitleTerms: string[];
  /** Whether the owner holds a clearance. Without one, a posting that requires one held drops. */
  clearanceHeld: boolean;
  /** Whether the owner holds a degree. Without one, a strict degree requirement is a stretch. */
  degreeHeld: boolean;
}

export type GateId = 'kind' | 'clearance' | 'location' | 'dealbreakers' | 'level_title' | 'pay';

/** Gates of earlier engine versions. Stored results and overrides may still name them. */
export type RetiredGateId = 'level_years' | 'degree';

/** Any rule a stored result or override may name. */
export type StoredRuleId = GateId | RetiredGateId;

/** The order the gates run in, and so the order of "primary rule". The kind of work comes first. */
export const GATE_ORDER: readonly GateId[] = [
  'kind',
  'clearance',
  'location',
  'dealbreakers',
  'level_title',
  'pay',
];

export interface PartResult {
  name: 'stack' | 'level' | 'logistics';
  weight: number;
  /** Integer hundredths of a point: 3500 is 35.00. */
  hundredths: number;
  reason: string;
}

export type FitResult =
  | {
      engineVersion: number;
      configVersion: string;
      verdict: 'drop';
      /** The first gate that fired, in GATE_ORDER. */
      primaryRule: GateId;
      /** Every gate that fired, in GATE_ORDER. */
      matchedRules: GateId[];
      info: { travelPercent: number | null };
    }
  | {
      engineVersion: number;
      configVersion: string;
      verdict: 'score';
      /** Integer hundredths, 0 to 10000. */
      score: number;
      parts: PartResult[];
      /** Requirement keys with no supporting fact, sorted. */
      gaps: string[];
      flags: string[];
      info: { travelPercent: number | null };
    };
