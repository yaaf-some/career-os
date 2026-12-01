import { cn } from '@/lib/cn';

export type FitPillSize = 'sm' | 'md';

function tone(score: number | null): string {
  if (score === null) return 'bg-raised text-muted';
  if (score >= 75) return 'bg-good-soft text-good';
  if (score >= 60) return 'bg-warn-soft text-warn';
  return 'bg-raised text-secondary';
}

/** Tabular numeric Fit score pill with semantic tint (`—` when unscored). */
export function FitPill({
  score,
  size = 'md',
  className,
}: {
  score: number | null;
  size?: FitPillSize;
  className?: string;
}) {
  const rounded = score === null ? null : Math.round(score);
  return (
    <span
      data-testid="fit-pill"
      aria-label={rounded === null ? 'Not scored' : `Fit ${rounded}`}
      className={cn(
        'font-mono-meta inline-flex min-h-6 shrink-0 items-center justify-center rounded-full font-semibold tabular-nums',
        size === 'sm' ? 'px-2 text-xs' : 'px-3 py-1 text-xs',
        tone(score),
        className,
      )}
    >
      {rounded === null ? '—' : rounded}
    </span>
  );
}
