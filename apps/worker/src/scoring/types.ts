/**
 * Scoring engine types (ADR-015, ADR-021, ADR-024).
 *
 * The engine is pure: it takes already-extracted posting facts, the owner's
 * config and the fact bank, and returns a result. No model, no network, no
 * clock. Extraction (a model reads the posting and quotes it) happens before
 * and is not part of this module.
 */

/** Bump on ANY change to a rule, a formula or the order. A pinned test fails otherwise. */
export const ENGINE_VERSION = 3;

export type RoleFamily = 'platform' | 'customer_facing';
export type RemotePolicy = 'remote' | 'hybrid' | 'onsite' | 'unknown';

/** What extraction reads from one posting. `null` means "the posting does not say". */
export interface PostingFacts {
  title: string;
  family: RoleFamily;
  remotePolicy: RemotePolicy;
  /** Whether the location is within the owner's commute radius, decided upstream. */
  commuteOk: boolean | null;
  clearanceRequired: boolean | null;
  /** Years of experience the posting asks for, and whether it is a hard requirement. */
  years: { min: number | null; hard: boolean };
  /** A degree stated as a hard requirement. */
  degreeRequired: boolean | null;
  comp: { baseMin: number | null; commissionOnly: boolean };
  /** Phrases matching the owner's dealbreaker terms, verbatim from the posting. */
  dealbreakerHits: string[];
  /** Stated requirements; `key` is a normalized tag matched against the fact bank. */
  requirements: Requirement[];
  /** Signals found by code (ADR-021): kind plus the verbatim phrase. */
  signals: { kind: string; phrase: string }[];
  /** Information only. Never gates, never scored (owner decision, ADR-021). */
  travelPercent: number | null;
}

export interface Requirement {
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
  /** Weights sum to 100: stack, level, culture, logistics (ADR-024 decision 5). */
  weights: { stack: number; level: number; culture: number; logistics: number };
  /** Hard gate: more than this many required years drops the posting. */
  maxRequiredYears: number;
  /** Years the owner can credibly claim; the level part measures the gap. */
  ownerYears: number;
  /** Annual base floor; a known base below it drops the posting. */
  baseFloor: number;
  /** Title words that mean a level out of reach. */
  seniorTitleTerms: string[];
  /** Hard gate on the degree only when the posting requires it. */
  dropOnRequiredDegree: boolean;
  dropOnClearance: boolean;
  /** Signal kinds that raise or lower the culture part. */
  cultureUp: string[];
  cultureDown: string[];
}

export type GateId =
  | 'clearance'
  | 'location'
  | 'dealbreakers'
  | 'level_title'
  | 'level_years'
  | 'degree'
  | 'pay';

/** The order the gates run in, and so the order of "primary rule". */
export const GATE_ORDER: readonly GateId[] = [
  'clearance',
  'location',
  'dealbreakers',
  'level_title',
  'level_years',
  'degree',
  'pay',
];

export interface PartResult {
  name: 'stack' | 'level' | 'culture' | 'logistics';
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
