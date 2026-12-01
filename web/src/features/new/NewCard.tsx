import { Banknote, Bookmark, ChevronRight, Clock, ExternalLink, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { JobSummary, ScoreBreakdown } from '@/api/types';
import { CommuteBadge } from '@/components/CommuteBadge';
import { GlassPill, Monogram, Notice, ScoreRing, SourceLine } from '@/components/ui';
import { sourceLabel } from '@/features/jobs/filters';
import { useRulesQuery, type ScoringWeights } from '@/features/settings/rules/api';
import { cn } from '@/lib/cn';
import { tint } from '@/lib/stages';
import { relativeAge, safeExternalUrl } from './queue';
import type { SwipeHandlers } from './useSwipeGesture';

const DEFAULT_WEIGHTS: ScoringWeights = {
  role_stack: 35,
  level_reachability: 25,
  vibe_culture: 25,
  logistics_comp: 15,
};

const FIT_PARTS: readonly {
  key: keyof ScoreBreakdown;
  weightKey: keyof ScoringWeights;
  label: string;
  color: string;
}[] = [
  { key: 'roleStack', weightKey: 'role_stack', label: 'Role', color: 'var(--fit-role)' },
  {
    key: 'levelReachability',
    weightKey: 'level_reachability',
    label: 'Level',
    color: 'var(--fit-level)',
  },
  { key: 'vibeCulture', weightKey: 'vibe_culture', label: 'Company', color: 'var(--fit-company)' },
  {
    key: 'logisticsComp',
    weightKey: 'logistics_comp',
    label: 'Logistics',
    color: 'var(--fit-logistics)',
  },
];

function FitBreakdown({
  breakdown,
  weights,
}: {
  breakdown: ScoreBreakdown;
  weights: ScoringWeights;
}) {
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-3" data-testid="fit-breakdown">
      {FIT_PARTS.map((part) => {
        const value = breakdown[part.key];
        const max = weights[part.weightKey];
        const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
        return (
          <li key={part.key}>
            <div className="font-mono-meta text-xs text-secondary">
              {`${part.label} ${value}/${max}`}
            </div>
            <div
              className="mt-1 h-1.5 overflow-hidden rounded-full"
              style={{ backgroundColor: tint(part.color, 18) }}
              aria-hidden="true"
            >
              <div
                className="h-full rounded-full"
                style={{ width: `${pct}%`, backgroundColor: part.color }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Chip({
  icon,
  missing = false,
  children,
}: {
  icon?: ReactNode;
  missing?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-xs font-medium',
        missing ? 'bg-warn-soft text-warn' : 'bg-raised text-secondary',
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Directional edge glow and floating pill badge; the gesture sets opacity/scale. */
function SwipeFeedback() {
  return (
    <>
      {(
        [
          ['shortlist', 'Save', 'var(--status-good)', 'left-4', Bookmark],
          ['skip', 'Skip', 'var(--status-bad)', 'right-4', X],
        ] as const
      ).map(([action, label, color, position, Icon]) => (
        <div key={action} aria-hidden="true">
          <div
            data-glow={action}
            className="pointer-events-none absolute inset-0 z-10 rounded-[inherit] opacity-0"
            style={{
              boxShadow: `inset 0 0 0 2px ${color}, inset 0 0 28px ${tint(color, 22)}`,
            }}
          />
          <GlassPill
            data-badge={action}
            className={cn(
              'pointer-events-none absolute top-4 z-20 gap-1 px-3 py-1 text-xs font-semibold opacity-0',
              position,
            )}
            style={{ color }}
          >
            <Icon className="h-4 w-4" />
            <span>{label}</span>
          </GlassPill>
        </div>
      ))}
    </>
  );
}

function Description({ job }: { job: JobSummary }) {
  const [expanded, setExpanded] = useState(false);
  const text = job.descriptionText?.trim() ?? '';

  if (!text) {
    return job.hasDescription ? null : (
      <Notice tone="warning">
        {job.matchScore === null
          ? 'No description yet.'
          : 'No description yet: the score may rest on the title alone.'}
      </Notice>
    );
  }
  const long = text.length > 280 || text.split('\n').length > 6;
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-muted">From the posting</h3>
      {/* Expanded text is for reading and selecting, so a drag on it never swipes. */}
      <p
        data-no-swipe={expanded ? '' : undefined}
        data-testid="card-description"
        className={cn(
          'whitespace-pre-line break-words text-sm leading-relaxed text-secondary',
          expanded ? 'select-text' : long && 'line-clamp-6',
        )}
      >
        {text}
      </p>
      {long ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="tap-control min-h-control text-sm font-medium text-accent-strong"
        >
          {expanded ? 'Show less' : 'Show full description'}
        </button>
      ) : null}
    </section>
  );
}

/**
 * One job, with everything needed to decide. On the mobile deck, the header and
 * footer stay put while the middle scrolls (`isTop` is false for the card behind).
 */
export function NewCard({
  job,
  isTop,
  draggable = true,
  handlers,
  onOpen,
}: {
  job: JobSummary;
  isTop: boolean;
  draggable?: boolean;
  handlers?: SwipeHandlers;
  onOpen?: () => void;
}) {
  const rulesQuery = useRulesQuery();
  const weights =
    rulesQuery.data?.targeting?.rules?.scoring_weights ??
    rulesQuery.data?.defaultWeights ??
    DEFAULT_WEIGHTS;

  const canDrag = isTop && draggable;
  const postingUrl = safeExternalUrl(job.url);
  const posted = relativeAge(job.postedAt);
  const found = relativeAge(job.discoveredAt);
  const remote = job.remotePolicy.toLowerCase().includes('remote');
  const place = [
    job.company,
    job.location,
    job.remotePolicy === 'unknown' ? null : job.remotePolicy,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <article
      data-testid={isTop ? 'focus-card' : 'next-card'}
      {...(canDrag ? handlers : undefined)}
      onDragStart={canDrag ? (e) => e.preventDefault() : undefined}
      className={cn(
        'relative flex w-full flex-col overflow-hidden rounded-lg text-primary',
        draggable
          ? 'paper-floating h-full select-none touch-pan-y touch-pinch-zoom [-webkit-touch-callout:none] [transition:transform_380ms_var(--ease-spring)] motion-reduce:[transition:none]'
          : 'paper-sheet',
        canDrag && 'cursor-grab active:cursor-grabbing',
      )}
    >
      {draggable ? <SwipeFeedback /> : null}

      <header className="flex shrink-0 items-start gap-3 px-4 pb-3 pt-4">
        <Monogram company={job.company} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="font-serif-title line-clamp-3 break-words text-2xl leading-tight">
            {job.title}
          </h2>
          <p className="mt-1 line-clamp-2 text-xs text-secondary">{place}</p>
          <SourceLine
            source={sourceLabel(job.source)}
            detail={found ? `found ${found}` : null}
            className="mt-1"
          />
        </div>
        <ScoreRing score={job.matchScore} size={56} />
      </header>

      <div
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-4"
        data-testid={isTop ? 'card-body' : undefined}
      >
        <div className="flex flex-wrap gap-2">
          <Chip icon={<Banknote className="h-4 w-4 shrink-0" />} missing={!job.compensation}>
            {job.compensation ?? 'Pay not listed'}
          </Chip>
          {posted ? (
            <Chip icon={<Clock className="h-4 w-4 shrink-0" />}>Posted {posted}</Chip>
          ) : null}
          {/* One commute lookup at a time: only for the card being decided. */}
          {isTop && !remote ? (
            <CommuteBadge jobId={job.id} remotePolicy={job.remotePolicy} compact />
          ) : null}
        </div>

        {job.dealbreakerReason ? (
          <Notice tone="danger">Dealbreaker: {job.dealbreakerReason}</Notice>
        ) : null}

        <section className="space-y-3 rounded-lg bg-raised p-3">
          <h3 className="text-xs font-medium text-muted">Why this score</h3>
          <p className="text-sm leading-relaxed">
            {job.matchSummary ||
              (job.matchScore === null ? 'Not scored yet.' : 'No reason was recorded.')}
          </p>
          {job.scoreBreakdown ? (
            <FitBreakdown breakdown={job.scoreBreakdown} weights={weights} />
          ) : null}
        </section>

        <Description job={job} />
      </div>

      <footer className="flex shrink-0 items-stretch border-t border-hairline">
        {postingUrl ? (
          <a
            href={postingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="tap-control flex min-h-12 items-center gap-2 border-r border-hairline px-4 text-xs font-medium text-secondary hover:text-primary"
          >
            <ExternalLink className="h-4 w-4" />
            Posting
          </a>
        ) : null}
        <button
          type="button"
          onClick={onOpen}
          className="tap-control flex min-h-12 min-w-0 flex-1 items-center justify-between gap-2 px-4 text-left text-xs font-medium text-accent-strong"
        >
          <span>Read posting &amp; deep analysis</span>
          <ChevronRight className="h-4 w-4 shrink-0" />
        </button>
      </footer>
    </article>
  );
}
