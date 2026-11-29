import { BarChart3, Filter } from 'lucide-react';
import { Section } from '@/features/job/activity/parts';
import { cn } from '@/lib/cn';
import { dayKey, type Week } from './time';

// Plain HTML bars. Every value is also written out, so color carries nothing.

const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' });
const LONG_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

export function WeeksChart({ weeks, goal }: { weeks: Week[]; goal: number | null }) {
  const top = Math.max(1, goal ?? 0, ...weeks.map((w) => w.count));
  const total = weeks.reduce((sum, w) => sum + w.count, 0);
  return (
    <Section id="today-weeks" title="Applications per week" icon={BarChart3} color="var(--stage-applied)">
      <ol aria-label="Applications per week" className="flex items-end gap-1.5">
        {weeks.map((week, i) => {
          const current = i === weeks.length - 1;
          return (
            <li key={dayKey(week.start)} className="min-w-0 flex-1 text-center">
              <span className="sr-only">
                Week of {LONG_DATE.format(week.start)}: {week.count}
                {current ? ' (this week)' : ''}
              </span>
              <span aria-hidden="true" className="block">
                <span className="font-mono-meta block text-xs font-semibold text-[var(--wp-ink)]">
                  {week.count}
                </span>
                <span className="mt-1 flex h-24 items-end">
                  <span
                    className="w-full rounded-t-[6px]"
                    style={{
                      height: `${(week.count / top) * 100}%`,
                      minHeight: 3,
                      backgroundColor: current ? 'var(--wp-accent)' : 'var(--stage-applied)',
                    }}
                  />
                </span>
                <span
                  className={cn(
                    'mt-1 block truncate text-[10px] text-[var(--wp-muted)]',
                    current && 'font-semibold text-[var(--wp-ink)]',
                  )}
                >
                  {current ? 'Now' : SHORT_DATE.format(week.start)}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-[var(--wp-muted)]">
        {total === 0 ? 'No applications in the last 8 weeks. ' : ''}
        {goal !== null ? `Goal: ${goal} a week. ` : ''}
        Weeks start Monday. A job counts once, in the week it was first marked Applied (or moved
        straight past it). Archived jobs and jobs moved back to Saved don’t count.
      </p>
    </Section>
  );
}

const STEPS: Record<string, { label: string; color: string }> = {
  found: { label: 'Found', color: 'var(--stage-new)' },
  saved: { label: 'Saved', color: 'var(--stage-saved)' },
  applied: { label: 'Applied', color: 'var(--stage-applied)' },
  recruiter: { label: 'Recruiter screen', color: 'var(--stage-screen)' },
  interviewing: { label: 'Interviewing', color: 'var(--stage-interview)' },
  offer: { label: 'Offer', color: 'var(--stage-offer)' },
};

export function Funnel({ steps }: { steps: { stage: string; count: number }[] }) {
  const all = steps[0]?.count ?? 0;
  return (
    <Section id="today-funnel" title="Your funnel" icon={Filter} color="var(--stage-interview)">
      {all === 0 ? (
        <p className="text-xs text-[var(--wp-muted)]">
          No jobs yet. The funnel fills in as you add and move them.
        </p>
      ) : null}
      <ol aria-label="Funnel" className="space-y-2.5">
        {steps.map((step, i) => {
          const style = STEPS[step.stage] ?? { label: step.stage, color: 'var(--wp-muted)' };
          const previous = i > 0 ? steps[i - 1] : null;
          return (
            <li key={step.stage} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className="font-medium text-[var(--wp-ink)]">{style.label}</span>
                <span className="text-right text-[var(--wp-muted)]">
                  <span className="font-mono-meta text-sm font-semibold text-[var(--wp-ink)]">
                    {step.count}
                  </span>
                  {previous && previous.count > 0
                    ? ` · ${Math.round((step.count / previous.count) * 100)}% of ${
                        STEPS[previous.stage]?.label.toLowerCase() ?? previous.stage
                      }`
                    : ''}
                </span>
              </div>
              <div aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-[var(--wp-raised)]">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: all > 0 ? `${(step.count / all) * 100}%` : 0,
                    backgroundColor: style.color,
                  }}
                />
              </div>
            </li>
          );
        })}
      </ol>
      <details className="text-xs text-[var(--wp-muted)]">
        <summary className="flex min-h-10 cursor-pointer items-center">What each step counts</summary>
        <div className="space-y-1.5">
          <p>Each step counts the jobs that reached it or a later one. Archived jobs are left out.</p>
          <p>Found is every job in your list. Saved is shortlisted or in your pipeline.</p>
          <p>
            Open applications count where they are now, so fixing a wrong move fixes the number.
            Closed ones count the furthest stage in their history; moves made before history was
            recorded may be missing.
          </p>
        </div>
      </details>
    </Section>
  );
}
