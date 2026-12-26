/**
 * Compact report contract for S4-01/S9-13. No prose generation, no extra inference or database
 * reads. A finding cites a current posting span and (only when citable) a current fact version.
 * Exact spans prove provenance, not that an extracted label entails every word of a requirement.
 */
import { indexText, verifyQuote } from '../extract/quotes';
import type { RequirementInput } from '../scoring/adapter';
import type { Brief } from './brief';
import { citableReason } from './compose';
import type { TailorFact } from './types';

export interface StoredRequirement extends RequirementInput {
  id: string;
  charOffset: number;
}

/** Recheck and canonicalize the raw span, keeping the stable extraction row ID. */
export function liveRequirements<T extends RequirementInput>(
  posting: string | null,
  requirements: readonly T[],
): (T & { charOffset: number })[] {
  const index = indexText(posting ?? '');
  return requirements.flatMap((r) => {
    const span = verifyQuote(index, r.quote);
    return span ? [{ ...r, ...span }] : [];
  });
}

export interface PostingEvidence extends StoredRequirement {
  /** Offset is the current JS UTF-16 raw span; end = charOffset + quote.length. */
  url: string;
}

export interface FactEvidence {
  factId: string;
  versionId: string;
  statement: string;
  kind: TailorFact['kind'];
}

export interface CompactFindings {
  version: 1;
  jobId: string;
  sourceUrl: string;
  evidenceState: 'ready' | 'partial' | 'stale' | 'empty' | 'unchecked';
  /** Matching bank/config/engine/extraction and override, with surviving quotes do not prove the entire posting was unchanged. */
  scoreState: 'matching_inputs' | 'stale' | 'unscored';
  verifiedRequirements: number;
  staleRequirements: number;
  strength: { posting: PostingEvidence; fact: FactEvidence; yearsUnchecked: boolean } | null;
  gap: { posting: PostingEvidence; reason: 'missing' | 'close' | 'stretch' } | null;
  /** The composer reads this exact same lead; no additional capability claim. */
  angle: { requirementId: string; factId: string; versionId: string; yearsUnchecked: boolean } | null;
}

export function compactFindings(
  job: { id: string; url: string },
  live: readonly StoredRequirement[],
  storedCount: number,
  brief: Brief,
  bank: readonly TailorFact[],
  citableUses: readonly string[],
  scoreState: CompactFindings['scoreState'],
): CompactFindings {
  const staleRequirements = storedCount - live.length;
  const evidenceState =
    staleRequirements > 0
      ? live.length === 0
        ? 'stale'
        : 'partial'
      : live.length === 0
        ? 'empty'
        : brief.checked === 0
          ? 'unchecked'
          : 'ready';
  const source = (asked: RequirementInput): PostingEvidence | null => {
    const r = live.find(
      (r) =>
        r.skill === asked.skill &&
        r.level === asked.level &&
        r.quote === asked.quote &&
        r.years === asked.years,
    );
    return r ? { ...r, url: job.url } : null;
  };
  const point = brief.point;
  const pointPosting = point ? source(point) : null;
  const fact = point
    ? bank.find(
        (f) => f.id === point.factId && f.statement === point.fact && citableReason(f, citableUses) === null,
      )
    : null;
  const strength =
    pointPosting && fact
      ? {
          posting: pointPosting,
          fact: { factId: fact.id, versionId: fact.versionId, statement: fact.statement, kind: fact.kind },
          yearsUnchecked: pointPosting.years !== null,
        }
      : null;
  const gapPosting = brief.gap ? source(brief.gap) : null;
  return {
    version: 1,
    jobId: job.id,
    sourceUrl: job.url,
    evidenceState,
    scoreState: staleRequirements > 0 && scoreState === 'matching_inputs' ? 'stale' : scoreState,
    verifiedRequirements: live.length,
    staleRequirements,
    strength,
    gap: gapPosting && brief.gap ? { posting: gapPosting, reason: brief.gap.reason } : null,
    angle: strength
      ? {
          requirementId: strength.posting.id,
          factId: strength.fact.factId,
          versionId: strength.fact.versionId,
          yearsUnchecked: strength.yearsUnchecked,
        }
      : null,
  };
}
