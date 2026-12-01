import { Bookmark, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { JobSummary } from '@/api/types';
import { FitPill, Monogram, PaperSheet } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { VerdictAction } from './api';
import { relativeAge } from './queue';

const rowButton =
  'tap-control flex min-h-control min-w-control shrink-0 items-center justify-center rounded-md';
const checkboxClass = 'h-5 w-5 accent-accent';

function SelectAll({
  total,
  selected,
  onChange,
}: {
  total: number;
  selected: number;
  onChange: (all: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = selected > 0 && selected < total;
  }, [selected, total]);
  return (
    <label className="flex min-h-control cursor-pointer items-center gap-1 pr-3 text-sm font-medium">
      <span className="flex min-h-control min-w-control items-center justify-center">
        <input
          ref={ref}
          type="checkbox"
          className={checkboxClass}
          checked={total > 0 && selected === total}
          onChange={(e) => onChange(e.target.checked)}
        />
      </span>
      Select all
    </label>
  );
}

/** Queue list / desktop split-pane rail with quick actions and bulk selection. */
export function TriageList({
  jobs,
  selected,
  onSelectedChange,
  onVerdict,
  onBulk,
  onOpen,
  rail = false,
  activeId = null,
  onFocus,
}: {
  jobs: JobSummary[];
  selected: ReadonlySet<string>;
  onSelectedChange: (next: Set<string>) => void;
  onVerdict: (action: VerdictAction, jobId: string) => void;
  onBulk: (action: VerdictAction, jobs: JobSummary[]) => void;
  onOpen: (jobId: string) => void;
  rail?: boolean;
  activeId?: string | null;
  onFocus?: (jobId: string) => void;
}) {
  // Only what is on screen: a filter must not leave hidden jobs selected for a bulk action.
  const chosen = jobs.filter((j) => selected.has(j.id));
  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen.map((j) => j.id));
    if (on) next.add(id);
    else next.delete(id);
    onSelectedChange(next);
  };

  const activeRowRef = useRef<HTMLDivElement>(null);
  const prevActiveId = useRef<string | null>(activeId);
  useEffect(() => {
    if (!rail || !activeId) {
      prevActiveId.current = activeId;
      return;
    }
    if (prevActiveId.current !== activeId) {
      prevActiveId.current = activeId;
      activeRowRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [activeId, rail]);

  return (
    <div className="space-y-2" data-testid="triage-list">
      <div className="sticky top-0 z-20 flex min-h-14 flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-surface py-1 pl-1 pr-2">
        <SelectAll
          total={jobs.length}
          selected={chosen.length}
          onChange={(all) => onSelectedChange(new Set(all ? jobs.map((j) => j.id) : []))}
        />
        {chosen.length > 0 ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onBulk('skip', chosen)}
              className="tap-control min-h-control rounded-md bg-bad-soft px-3 text-sm font-medium text-bad"
            >
              Skip {chosen.length}
            </button>
            <button
              type="button"
              onClick={() => onBulk('shortlist', chosen)}
              className="tap-control min-h-control rounded-md bg-good px-3 text-sm font-medium text-surface"
            >
              Save {chosen.length}
            </button>
          </div>
        ) : null}
      </div>

      <PaperSheet className="divide-y divide-hairline overflow-hidden">
        {jobs.map((job) => {
          const age = relativeAge(job.postedAt ?? job.discoveredAt);
          const active = rail && job.id === activeId;
          return (
            <div
              key={job.id}
              ref={active ? activeRowRef : undefined}
              className={cn(
                'flex items-center gap-1 py-row pl-1 pr-2 transition-colors',
                active ? 'bg-accent-soft' : 'hover:bg-raised/45',
              )}
            >
              <label className="flex min-h-control min-w-control shrink-0 cursor-pointer items-center justify-center">
                <input
                  type="checkbox"
                  className={checkboxClass}
                  aria-label={`Select ${job.title} at ${job.company}`}
                  checked={selected.has(job.id)}
                  onChange={(e) => toggle(job.id, e.target.checked)}
                />
              </label>
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => (rail ? onFocus?.(job.id) : onOpen(job.id))}
                className="flex min-h-control-sm min-w-0 flex-1 items-center gap-3 text-left"
              >
                {!rail ? (
                  <span className="hidden sm:block">
                    <Monogram company={job.company} size="sm" />
                  </span>
                ) : null}
                <span className="block min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{job.title}</span>
                  <span className="block truncate text-xs text-muted">
                    {[job.company, job.location].filter(Boolean).join(' · ')}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <FitPill score={job.matchScore} size="sm" />
                    {job.dealbreakerReason ? (
                      <span className="font-medium text-bad">Dealbreaker</span>
                    ) : null}
                    {job.compensation ? (
                      <span className="text-secondary">{job.compensation}</span>
                    ) : null}
                    {age ? <span className="text-muted">{age}</span> : null}
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => onVerdict('skip', job.id)}
                aria-label={`Skip ${job.title} at ${job.company}`}
                className={`${rowButton} bg-bad-soft text-bad`}
              >
                <X className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onVerdict('shortlist', job.id)}
                aria-label={`Save ${job.title} at ${job.company}`}
                className={`${rowButton} bg-good-soft text-good`}
              >
                <Bookmark className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </PaperSheet>
    </div>
  );
}
