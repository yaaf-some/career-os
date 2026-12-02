import { PaperSheet } from '@/components/ui';
import type { GroundingFlag, TailorVersion } from './api';

const DOC_NAMES: Record<string, string> = { resume: 'Resume', cover_letter: 'Cover letter' };

const claims = (count: number) => (count === 1 ? '1 claim' : `${count} claims`);

function FlagList({ flags }: { flags: GroundingFlag[] }) {
  return (
    <ul className="divide-y divide-hairline" data-testid="grounding-flags">
      {flags.map((flag, i) => (
        <li key={i} className="py-3 text-left text-xs">
          <div className="break-words font-medium text-primary">
            {DOC_NAMES[flag.doc] ?? flag.doc}: {flag.reason}
          </div>
          <p className="mt-1 break-words text-secondary">{flag.item}</p>
        </li>
      ))}
    </ul>
  );
}

/** Shows grounding warnings from the fact check alongside the live editor without blocking edits or printing. */
export function ReviewCard({ version }: { version: TailorVersion }) {
  const flags = version.grounding_flags;
  if (flags.length === 0) return null;

  return (
    <PaperSheet className="space-y-3 p-4" data-testid="grounding-review-card">
      <h3 className="text-sm font-medium text-warn">
        Review flagged claims ({claims(flags.length)})
      </h3>
      <p className="text-xs text-muted">
        The fact check could not trace {claims(flags.length)} to the facts cited. Edit or verify
        them in the editor below before printing or sending.
      </p>
      <FlagList flags={flags} />
    </PaperSheet>
  );
}
