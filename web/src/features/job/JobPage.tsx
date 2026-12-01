import { ArrowLeft, Bookmark, ExternalLink, RotateCcw, X } from 'lucide-react';
import { useJobDetailQuery, useTriageMutation, useUpdateTrackerMutation } from '@/api/queries';
import type { JobDetail, TriageActionRequest } from '@/api/types';
import { CommuteBadge } from '@/components/CommuteBadge';
import {
  Badge,
  Button,
  ButtonLink,
  Empty,
  FitPill,
  Monogram,
  PaperSheet,
  Select,
  Skeleton,
  SourceLine,
  StageBadge,
  TabsList,
  TabsPanel,
  TabsRoot,
  TabsTab,
  useToast,
} from '@/components/ui';
import { sourceLabel } from '@/features/jobs/filters';
import { relativeAge } from '@/features/new/queue';
import { STAGES } from '@/lib/stages';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { ActivityTab } from './activity/ActivityTab';
import { DocumentsTab } from './documents/DocumentsTab';
import { guardFlagLines, triageDetail } from './fit/api';
import {
  CompanyScoutCard,
  DeepAnalysisSection,
  FitScoreCard,
  FitTab,
  GuardFlagsNotice,
} from './fit/FitTab';
import { useRawJobQuery } from './overview/api';
import { OverviewTab } from './overview/OverviewTab';
import { DESKTOP_JOB_TABS, JOB_TABS, effectiveJobTab, type JobTab } from './tabs';

const TAB_LABELS: Record<JobTab, string> = {
  overview: 'Overview',
  fit: 'Fit',
  activity: 'Activity',
  documents: 'Documents',
};

function JobActions({ job }: { job: JobDetail }) {
  const triageMutation = useTriageMutation();
  const trackerMutation = useUpdateTrackerMutation();
  const { showToast } = useToast();

  const verdict = (action: TriageActionRequest['action'], done: string) =>
    triageMutation.mutate(
      { id: job.id, payload: { action } },
      {
        onSuccess: () => showToast({ tone: 'success', message: done }),
        onError: (err) => showToast({ message: `Could not update: ${err.message}` }),
      },
    );
  const busy = triageMutation.isPending;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {job.inPipeline ? (
        <Select
          ariaLabel="Application stage"
          size="sm"
          value={job.stage}
          disabled={trackerMutation.isPending}
          onValueChange={(stage) =>
            trackerMutation.mutate(
              { jobId: job.id, stage },
              {
                onError: (err) => showToast({ message: `Stage not saved: ${err.message}` }),
              },
            )
          }
          options={STAGES.map((s) => ({ value: s.id, label: s.label }))}
        />
      ) : (
        <>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => verdict('shortlist', `Saved ${job.company}`)}>
            <Bookmark className="h-4 w-4" />
            <span>Save</span>
          </Button>
          {job.triageStatus === 'pending' ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => verdict('skip', `Skipped ${job.company}`)}>
              <X className="h-4 w-4" />
              <span>Skip</span>
            </Button>
          ) : (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => verdict('restore', `${job.company} is back in New`)}>
              <RotateCcw className="h-4 w-4" />
              <span>Back to New</span>
            </Button>
          )}
        </>
      )}
      <ButtonLink href={job.url} target="_blank" rel="noopener noreferrer" size="sm">
        <span>Posting</span>
        <ExternalLink className="h-4 w-4" />
      </ButtonLink>
    </div>
  );
}

function JobHeader({ job, compact = false }: { job: JobDetail; compact?: boolean }) {
  const found = relativeAge(job.discoveredAt);
  return (
    <header className="paper-sheet space-y-4 rounded-lg p-4">
      <div className="flex items-start gap-4">
        <Monogram company={job.company} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-secondary">{job.company}</div>
          <div className="text-xs text-muted">
            {[job.location, job.compensation].filter(Boolean).join(' · ')}
          </div>
          <h1 className="font-serif-title mt-1 text-2xl leading-tight text-primary">
            {job.title}
          </h1>
          <SourceLine
            source={sourceLabel(job.source)}
            detail={found ? `found ${found}` : null}
            className="mt-1"
          />
        </div>
        {compact ? null : <FitPill score={job.matchScore} />}
      </div>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {job.inPipeline ? <StageBadge stage={job.stage} /> : null}
        {!job.inPipeline && job.triageStatus === 'skipped' ? <Badge>Skipped</Badge> : null}
        {!job.inPipeline && job.triageStatus === 'pending' ? (
          <Badge>Waiting for review</Badge>
        ) : null}
        {job.dealbreakerReason ? (
          <Badge variant="danger">Dealbreaker: {job.dealbreakerReason}</Badge>
        ) : null}
        {compact ? null : (
          <CommuteBadge jobId={job.id} remotePolicy={job.remotePolicy} compact />
        )}
      </div>
      {compact ? null : <JobActions job={job} />}
    </header>
  );
}

function JobWorkspace({
  job,
  tab,
  isDesktop,
  onTabChange,
  onBack,
}: {
  job: JobDetail;
  tab: JobTab;
  isDesktop: boolean;
  onTabChange: (tab: JobTab) => void;
  onBack: () => void;
}) {
  const raw = useRawJobQuery(job.id);
  const activeTab = effectiveJobTab(tab, isDesktop);
  const visibleTabs = isDesktop ? DESKTOP_JOB_TABS : JOB_TABS;
  const detail = triageDetail(raw.data?.job);
  const guardLines = guardFlagLines(raw.data?.job.guard_flags_json);

  const mainColumn = (
    <div className="min-w-0 space-y-6">
      <JobHeader job={job} compact={isDesktop} />
      <TabsRoot value={activeTab} onValueChange={(next) => onTabChange(next as JobTab)}>
        <TabsList className="overflow-x-auto">
          {visibleTabs.map((id) => (
            <TabsTab key={id} value={id} className="shrink-0 px-1 text-sm">
              {TAB_LABELS[id]}
            </TabsTab>
          ))}
        </TabsList>
        {/* Panels stay mounted so unsaved drafts survive switching tabs. */}
        <TabsPanel value="overview" keepMounted className="pt-5">
          {isDesktop ? (
            <div className="space-y-4">
              <OverviewTab job={job} onDeleted={onBack} hideFitSummary />
              <DeepAnalysisSection job={job} />
            </div>
          ) : (
            <OverviewTab job={job} onDeleted={onBack} />
          )}
        </TabsPanel>
        {isDesktop ? null : (
          <TabsPanel value="fit" keepMounted className="pt-5">
            <FitTab job={job} />
          </TabsPanel>
        )}
        <TabsPanel value="activity" keepMounted className="pt-5">
          <ActivityTab job={job} />
        </TabsPanel>
        <TabsPanel value="documents" keepMounted className="pt-5">
          <DocumentsTab job={job} />
        </TabsPanel>
      </TabsRoot>
    </div>
  );

  if (!isDesktop) return mainColumn;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-6">
      {mainColumn}
      <aside data-testid="job-rail" className="sticky top-6 space-y-4">
        <PaperSheet className="space-y-3 p-4">
          <JobActions job={job} />
          <div>
            <CommuteBadge jobId={job.id} remotePolicy={job.remotePolicy} compact />
          </div>
        </PaperSheet>
        <FitScoreCard job={job} detail={detail} />
        <GuardFlagsNotice lines={guardLines} />
        <CompanyScoutCard />
      </aside>
    </div>
  );
}

export function JobPage({
  jobId,
  tab,
  onTabChange,
  onBack,
}: {
  jobId: string;
  tab: JobTab;
  onTabChange: (tab: JobTab) => void;
  onBack: () => void;
}) {
  const detailQuery = useJobDetailQuery(jobId);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const job = detailQuery.data;

  return (
    <div className="space-y-6" data-testid="job-page">
      <button
        type="button"
        onClick={onBack}
        className="tap-control inline-flex min-h-control-sm items-center gap-2 rounded-md pr-3 text-sm font-medium text-secondary hover:text-primary"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back</span>
      </button>

      {detailQuery.isLoading ? (
        <Skeleton className="h-56 w-full rounded-lg" />
      ) : !job ? (
        <Empty
          title="Unable to load this job"
          description={detailQuery.error?.message}
          action={<Button onClick={() => void detailQuery.refetch()}>Try again</Button>}
        />
      ) : (
        // Keyed by job so no form or mutation state carries to another job.
        <JobWorkspace
          key={job.id}
          job={job}
          tab={tab}
          isDesktop={isDesktop}
          onTabChange={onTabChange}
          onBack={onBack}
        />
      )}
    </div>
  );
}
