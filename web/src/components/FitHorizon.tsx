import type { ScoreBreakdown, ScoringWeights } from '@/api/types';
import { formatMatchScore } from '@/api/jobs';
import { cn } from '@/lib/cn';

const DEFAULT_WEIGHTS: ScoringWeights = {
  role_stack: 35,
  level_reachability: 25,
  vibe_culture: 25,
  logistics_comp: 15,
};

export function FitHorizon({
  score,
  breakdown,
  source,
  weights,
}: {
  score: number | null;
  breakdown?: ScoreBreakdown | null;
  source?: string;
  weights?: ScoringWeights;
}) {
  const highConviction = score !== null && score >= 75;
  const w = weights ?? DEFAULT_WEIGHTS;
  const totalWeight = w.role_stack + w.level_reachability + w.vibe_culture + w.logistics_comp;
  const segmentPct = (value: number, max: number) => {
    if (max <= 0 || totalWeight <= 0) return 0;
    const clamped = Math.max(0, Math.min(max, value));
    return Math.min(100, (clamped / max) * (max / totalWeight) * 100);
  };
  const rolePct = breakdown ? segmentPct(breakdown.roleStack, w.role_stack) : 0;
  const levelPct = breakdown ? segmentPct(breakdown.levelReachability, w.level_reachability) : 0;
  const vibePct = breakdown ? segmentPct(breakdown.vibeCulture, w.vibe_culture) : 0;
  const logPct = breakdown ? segmentPct(breakdown.logisticsComp, w.logistics_comp) : 0;

  return (
    <div className="space-y-3" data-testid="fit-horizon">
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <span
            className={cn(
              'font-mono-meta text-2xl font-medium',
              highConviction ? 'text-good' : 'text-primary',
            )}
          >
            {score !== null ? Math.round(score) : '—'}
          </span>
          <span className="text-xs text-muted">
            {score !== null ? 'of 100 fit' : formatMatchScore(score)}
          </span>
        </div>
        {source ? (
          <span className="font-mono-meta text-xs text-muted">{source}</span>
        ) : null}
      </div>

      {breakdown ? (
        <>
          <div
            className="flex h-2 w-full gap-1 overflow-hidden rounded-full bg-raised"
            aria-label="4-part fit breakdown"
          >
            <div
              className="h-full rounded-l-full bg-[var(--fit-role)]"
              style={{ width: `${rolePct}%` }}
            />
            <div
              className="h-full bg-[var(--fit-level)]"
              style={{ width: `${levelPct}%` }}
            />
            <div
              className="h-full bg-[var(--fit-company)]"
              style={{ width: `${vibePct}%` }}
            />
            <div
              className="h-full rounded-r-full bg-[var(--fit-logistics)]"
              style={{ width: `${logPct}%` }}
            />
          </div>

          <div className="font-mono-meta flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-secondary">
            {[
              ['Role', breakdown.roleStack, w.role_stack, 'var(--fit-role)'],
              ['Level', breakdown.levelReachability, w.level_reachability, 'var(--fit-level)'],
              ['Company', breakdown.vibeCulture, w.vibe_culture, 'var(--fit-company)'],
              ['Logistics', breakdown.logisticsComp, w.logistics_comp, 'var(--fit-logistics)'],
            ].map(([label, value, max, color]) => (
              <span key={label} className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: String(color) }} />
                <span>{`${label} ${value}/${max}`}</span>
              </span>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
