import { Plus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useJobsQuery } from '@/api/queries';
import type { JobSummary } from '@/api/types';
import { useAppActions } from '@/components/AppShell';
import {
  Badge,
  Button,
  Empty,
  Monogram,
  Notice,
  PageHeader,
  ScoreRing,
  SegmentedControl,
  Skeleton,
  StageBadge,
  StatTile,
  useToast,
} from '@/components/ui';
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

const TILES: readonly { id: StatusFilter | undefined; label: string; color: string }[] = [
  { id: 'waiting', label: 'To review', color: 'var(--wp-accent)' },
  { id: 'pipeline', label: 'In pipeline', color: 'var(--stage-applied)' },
  { id: 'skipped', label: 'Skipped', color: 'var(--stage-archived)' },
  { id: undefined, label: 'All jobs', color: 'var(--stage-interview)' },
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
  return (
    <>
      <Monogram company={job.company} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-[var(--wp-ink)]">
          {job.title}
        </span>
        <span className="block truncate text-xs text-[var(--wp-muted)]">
          {[job.company, job.location, job.compensation].filter(Boolean).join(' · ')}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5 empty:hidden">
          {job.inPipeline ? <StageBadge stage={job.stage} /> : null}
          {!job.inPipeline && job.triageStatus === 'skipped' ? <Badge>Skipped</Badge> : null}
          {!job.inPipeline && job.triageStatus === 'rejected' ? <Badge>Blacklisted</Badge> : null}
          {job.archivedAt ? <Badge>Archived</Badge> : null}
          {job.dealbreakerReason ? <Badge variant="danger">Dealbreaker</Badge> : null}
          {job.nextFollowUpAt ? <Badge>Follow up {followUpLabel(job.nextFollowUpAt)}</Badge> : null}
          {job.tags.map((tag) => (
            <Badge key={tag} variant="brand">
              {tag}
            </Badge>
          ))}
        </span>
      </span>
      <ScoreRing score={job.matchScore} />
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
    <div
      className={`mx-auto space-y-4 ${board ? 'max-w-full' : 'max-w-[860px]'}`}
      data-testid="jobs-view"
    >
      <PageHeader
        title="Jobs"
        subtitle={loadedJobs ? `${loadedJobs.length} roles you are tracking` : undefined}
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
              <Plus className="h-3.5 w-3.5" />
              <span>Add job</span>
            </Button>
          </>
        }
      />

      {board || archived ? null : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TILES.map((tile) => (
            <StatTile
              key={tile.label}
              label={tile.label}
              color={tile.color}
              value={narrowed.filter((j) => matchesStatus(j, tile.id)).length}
              active={search.status === tile.id}
              onClick={() => change(parseJobsSearch({ ...search, status: tile.id }))}
            />
          ))}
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
                  <p className="font-semibold">
                    {report.summary}. {report.failures.length} not changed:
                  </p>
                  <ul className="space-y-0.5">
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
            <Skeleton className="h-72 w-full rounded-[16px]" />
          ) : listQuery.isError ? (
            <Empty
              title="Could not load your jobs"
              description={listQuery.error.message}
              action={<Button onClick={() => void listQuery.refetch()}>Try again</Button>}
            />
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-[var(--wp-muted)]" aria-live="polite">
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
                <ul className="paper-sheet divide-y divide-[var(--wp-hairline)] overflow-hidden rounded-[16px]">
                  {visible.slice(0, shown).map((job) => (
                    <li key={job.id} className="flex items-center">
                      {selecting ? (
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3.5 py-3 has-[:checked]:bg-[var(--wp-accent-soft)]">
                          <input
                            type="checkbox"
                            aria-label={`Select ${job.title} at ${job.company}`}
                            checked={picked.has(job.id)}
                            onChange={() => toggle(job.id)}
                            className="h-5 w-5 shrink-0 accent-[var(--wp-accent)]"
                          />
                          <JobRowBody job={job} />
                        </label>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSelectRole(job.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-3 text-left hover:bg-[var(--wp-raised)]/60"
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
