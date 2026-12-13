import type { StripItem } from '@/api/api';
import { type MarkKind, markedCounts, markParagraph } from './mark';

const WORD: Record<MarkKind, string> = { covered: 'covered', stretch: 'stretch', missing: 'missing' };

/**
 * The posting with the owner's facts marked into it: each requirement's quote is underlined where
 * the posting says it, solid on a tint when covered, dotted when a stretch, dashed when missing.
 * The kind is also said in words for VoiceOver, so colour and line style are never the only cue.
 */
export function MarkedPosting({ paragraphs, items }: { paragraphs: string[]; items: StripItem[] }) {
  const counts = markedCounts(paragraphs, items);
  const legend = (['covered', 'stretch', 'missing'] as const).filter((k) => counts[k] > 0);
  return (
    <>
      {legend.length > 0 && (
        <p className="legend">
          {legend.map((k) => (
            <span key={k} className="key">
              <i data-s={k} aria-hidden="true" />
              {counts[k]} {WORD[k]}
            </span>
          ))}
        </p>
      )}
      {paragraphs.map((p, i) => (
        <p key={i}>
          {/* Text runs only: the posting is external data, never markup (docs/trust.md). */}
          {markParagraph(p, items).map((r, j) =>
            r.mark ? (
              <mark key={j} data-s={r.mark.kind}>
                {r.text}
                <span className="vh">
                  {' '}
                  ({r.mark.skill}, {WORD[r.mark.kind]})
                </span>
              </mark>
            ) : (
              r.text
            ),
          )}
        </p>
      ))}
    </>
  );
}
