import { Plus } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useJobsQuery } from '@/api/queries';
import type { JobSummary } from '@/api/types';
import { useAppActions } from '@/components/AppShell';
import {
  Badge,
  Button,
  Empty,
  FitPill,
  Monogram,
  Notice,
  PageHeader,
  SegmentedControl,
  Skeleton,
  StageBadge,
  useToast,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { BulkBar, type BulkPlan } from './BulkBar';
import { JobFilters } from './JobFilters';
import { TrackerView } from './PipelineView';
import { SavedViews } from './SavedViews';
import { useArchivedJobsQuery, useBulkMutation } from './api';
import {
  matchesFilters,
  matchesStatus,
  parseJobsSearch,
  searchKey,
  sortJobs,
  type JobsSearch,
  type StatusFilter,
} from './filters';

export type JobsViewMode = 'list' | 'pipeline';

const TILES: readonly { id: StatusFilter | undefined; label: string }[] = [
  { id: 'waiting', label: 'To review' },
  { id: 'pipeline', label: 'In pipeline' },
  { id: 'skipped', label: 'Skipped' },
  { id: undefined, label: 'All jobs' },
];

const PAGE = 60;
/** How far each list was expanded, so Back from a job returns to the same place. */
const expanded = new Map<string, number>();

interface Report {
  summary: string;
  failures: { id: string; name: string; error: string }[];
}

function followUpLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function JobRowBody({ job }: { job: JobSummary }) {
  const indicators: ReactNode[] = [];
  if (job.inPipeline) {
    indicators.push(<StageBadge key="stage" stage={job.stage} />);
  } else if (job.archivedAt) {
    indicators.push(<Badge key="archived">Archived</Badge>);
  } else if (job.triageStatus === 'skipped') {
    indicators.push(<Badge key="skipped">Skipped</Badge>);
  } else if (job.triageStatus === 'rejected') {
    indicators.push(<Badge key="rejected">Blacklisted</Badge>);
  }
  if (job.dealbreakerReason) {
    indicators.push(
      <Badge key="dealbreaker" variant="danger">
        Dealbreaker
      </Badge>,
    );
  } else if (job.nextFollowUpAt) {
    indicators.push(
      <Badge key="followup">Follow up {followUpLabel(job.nextFollowUpAt)}</Badge>,
    );
  }
  if (job.inPipeline && job.archivedAt) {
    indicators.push(<Badge key="archived">Archived</Badge>);
  }

  return (
    <>
      <Monogram company={job.company} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-primary">
          {job.title}
        </span>
        <span className="block truncate text-xs text-muted">
          {[job.company, job.location, job.compensation].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {indicators.slice(0, 2)}
        <FitPill score={job.matchScore} />
      </span>
    </>
  );
}

export function JobsView({
  search,
  onSearchChange,
  onSelectRole,
}: {
  search: JobsSearch;
  /** `replace` is for typing, so Back does not step through every keystroke. */
  onSearchChange: (next: JobsSearch, options?: { replace?: boolean }) => void;
  onSelectRole: (jobId: string) => void;
}) {
  const board = search.view === 'pipeline';
  const archived = Boolean(search.archived) && !board;
  const jobsQuery = useJobsQuery();
  const archivedQuery = useArchivedJobsQuery(archived);
  const listQuery = archived ? archivedQuery : jobsQuery;
  const { openQuickAdd } = useAppActions();
  const { showToast } = useToast();
  const bulk = useBulkMutation();

  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [report, setReport] = useState<Report | null>(null);
  const key = searchKey(search);
  const [, setExpansions] = useState(0);
  const shown = expanded.get(key) ?? PAGE;

  const all = useMemo(() => listQuery.data?.jobs ?? [], [listQuery.data]);
  const narrowed = useMemo(() => all.filter((j) => matchesFilters(j, search)), [all, search]);
  const visible = useMemo(
    () =>
      sortJobs(
        archived ? narrowed : narrowed.filter((j) => matchesStatus(j, search.status)),
        search.sort,
      ),
    [narrowed, archived, search.status, search.sort],
  );
  // A change only ever reaches jobs that match what is on screen.
  const selected = useMemo(() => visible.filter((j) => picked.has(j.id)), [visible, picked]);

  const loadedJobs = jobsQuery.data?.jobs;
  const options = useMemo(
    () => ({
      sources: [...new Set(all.map((j) => j.source))].sort(),
      tags: [...new Set(all.flatMap((j) => j.tags))],
    }),
    [all],
  );
  // The board shows applications; this narrows them by the job's own fields.
  const boardInclude = useMemo(() => {
    const filtered = parseJobsSearch({ ...search, stage: undefined });
    const active = Object.keys(filtered).some((k) => !['view', 'sort', 'status', 'archived'].includes(k));
    if (!active && !search.stage) return undefined;
    const byId = new Map((loadedJobs ?? []).map((j) => [j.id, j]));
    return (jobId: string) => {
      const job = byId.get(jobId);
      return job ? matchesFilters(job, filtered) : !active;
    };
  }, [loadedJobs, search]);

  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };
  const change = (next: JobsSearch, how?: { replace?: boolean }) => {
    if (Boolean(next.archived) !== Boolean(search.archived) || next.view !== search.view) {
      stopSelecting();
      setReport(null);
    }
    onSearchChange(next, how);
  };

  const run = useCallback(
    (plan: BulkPlan, names: ReadonlyMap<string, string>) => {
      setReport(null);
      bulk.mutate(
        { op: plan.op, ids: plan.ids },
        {
          onSuccess: ({ updated, failed }) => {
            const left = plan.leftAlone ? `, ${plan.leftAlone} left alone` : '';
            const count = `${updated.length} of ${plan.ids.length}`;
            const summary = `${plan.done} ${count}${left}`;
            // What failed stays selected, ready to try again.
            setPicked(new Set(failed.map((f) => f.id)));
            if (failed.length === 0) showToast({ tone: 'success', message: summary });
            else {
              setReport({
                summary,
                failures: failed.map((f) => ({
                  id: f.id,
                  name: names.get(f.id) ?? f.id,
                  error: f.error,
                })),
              });
            }
          },
        },
      );
    },
    [bulk, showToast],
  );
  const runFor = (plan: BulkPlan) =>
    run(plan, new Map(all.map((j) => [j.id, `${j.title} at ${j.company}`])));

  const toggle = (id: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="w-full space-y-4" data-testid="jobs-view">
      <PageHeader
        title="Saved"
        subtitle={loadedJobs ? `${loadedJobs.length} jobs you are tracking` : undefined}
        actions={
          <>
            <SegmentedControl<JobsViewMode>
              ariaLabel="Jobs layout"
              value={board ? 'pipeline' : 'list'}
              onValueChange={(next) =>
                change(
                  parseJobsSearch({
                    ...search,
                    view: next === 'pipeline' ? next : undefined,
                    archived: undefined,
                  }),
                )
              }
              options={[
                { value: 'list', label: 'List' },
                { value: 'pipeline', label: 'Board' },
              ]}
            />
            <Button variant="primary" size="sm" onClick={openQuickAdd}>
              <Plus className="h-4 w-4" />
              <span>Add job</span>
            </Button>
          </>
        }
      />

      {board || archived ? null : (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
          {TILES.map((tile) => {
            const active = search.status === tile.id;
            const count = narrowed.filter((j) => matchesStatus(j, tile.id)).length;
            return (
              <button
                key={tile.label}
                type="button"
                aria-pressed={active}
                onClick={() => change(parseJobsSearch({ ...search, status: tile.id }))}
                className={cn(
                  'tap-control inline-flex min-h-control-sm items-center gap-2 rounded-full border px-3 text-xs font-medium',
                  active
                    ? 'border-accent bg-accent-soft text-accent-strong'
                    : 'border-hairline bg-surface text-secondary hover:text-primary',
                )}
              >
                <span>{tile.label}</span>
                <span className={cn('font-mono-meta', active ? 'text-accent-strong' : 'text-muted')}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <JobFilters search={search} onChange={change} {...options} />
      <SavedViews search={search} onApply={change} />

      {board ? (
        <TrackerView embedded onSelectRole={onSelectRole} include={boardInclude} stage={search.stage} />
      ) : (
        <>
          {report ? (
            <Notice tone="danger">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    {report.summary}. {report.failures.length} not changed:
                  </p>
                  <ul className="space-y-1">
                    {report.failures.slice(0, 5).map((f) => (
                      <li key={f.id}>
                        {f.name}: {f.error}
                      </li>
                    ))}
                  </ul>
                  {report.failures.length > 5 ? (
                    <p>and {report.failures.length - 5} more.</p>
                  ) : null}
                </div>
                <Button size="sm" variant="ghost" onClick={() => setReport(null)}>
                  Dismiss
                </Button>
              </div>
            </Notice>
          ) : null}

          {listQuery.isLoading ? (
            <Skeleton className="h-72 w-full rounded-lg" />
          ) : listQuery.isError ? (
            <Empty
              title="Could not load your jobs"
              description={listQuery.error.message}
              action={<Button onClick={() => void listQuery.refetch()}>Try again</Button>}
            />
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted" aria-live="polite">
                  {visible.length} of {all.length} {archived ? 'archived jobs' : 'jobs'}
                </p>
                {!selecting && visible.length ? (
                  <Button size="sm" variant="ghost" onClick={() => setSelecting(true)}>
                    Select
                  </Button>
                ) : null}
              </div>
              {visible.length === 0 ? (
                <Empty
                  title={archived && all.length === 0 ? 'Nothing is archived' : 'No jobs here'}
                  description="Try another filter or search."
                  action={
                    key === searchKey({}) ? undefined : (
                      <Button onClick={() => change({})}>Show all jobs</Button>
                    )
                  }
                />
              ) : (
                <ul className="paper-sheet divide-y divide-hairline overflow-hidden rounded-lg">
                  {visible.slice(0, shown).map((job) => (
                    <li key={job.id} className="flex items-center">
                      {selecting ? (
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-4 py-row has-[:checked]:bg-accent-soft">
                          <input
                            type="checkbox"
                            aria-label={`Select ${job.title} at ${job.company}`}
                            checked={picked.has(job.id)}
                            onChange={() => toggle(job.id)}
                            className="h-5 w-5 shrink-0 accent-accent"
                          />
                          <JobRowBody job={job} />
                        </label>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSelectRole(job.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-row text-left hover:bg-raised/60"
                        >
                          <JobRowBody job={job} />
                        </button>
                      )}
                      {archived && !selecting ? (
                        <Button
                          size="sm"
                          className="mr-3 shrink-0"
                          aria-label={`Restore ${job.title} at ${job.company}`}
                          disabled={bulk.isPending}
                          onClick={() =>
                            runFor({
                              op: { type: 'unarchive' },
                              ids: [job.id],
                              leftAlone: 0,
                              done: 'Restored',
                            })
                          }
                        >
                          Restore
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {visible.length > shown ? (
                <div className="flex justify-center">
                  <Button
                    onClick={() => {
                      expanded.set(key, shown + PAGE);
                      setExpansions((n) => n + 1);
                    }}
                  >
                    Show more ({visible.length - shown} left)
                  </Button>
                </div>
              ) : null}
            </>
          )}

          {selecting ? (
            <BulkBar
              selected={selected}
              matching={visible.length}
              archived={archived}
              busy={bulk.isPending}
              onSelectAll={() => setPicked(new Set(visible.map((j) => j.id)))}
              onClear={() => setPicked(new Set())}
              onDone={stopSelecting}
              onRun={runFor}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
