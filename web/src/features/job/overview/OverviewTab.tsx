import type { JobDetail } from '@/api/types';
import { DescriptionSection } from '@/components/DescriptionSection';
import { FitHorizon } from '@/components/FitHorizon';
import { Badge, PaperSheet } from '@/components/ui';
import { useRulesQuery } from '@/features/settings/rules/api';
import { ArchivedBanner, ManageCard } from './ArchiveControls';
import { DetailsCard } from './DetailsCard';
import { NotesCard, TagsCard } from './TagsNotesCards';

export function OverviewTab({
  job,
  onDeleted,
  hideFitSummary = false,
}: {
  job: JobDetail;
  onDeleted: () => void;
  hideFitSummary?: boolean;
}) {
  const rules = useRulesQuery();
  const weights = rules.data?.targeting?.rules?.scoring_weights ?? rules.data?.defaultWeights;

  return (
    <div className="space-y-4">
      <ArchivedBanner job={job} />

      {hideFitSummary ? null : (
        <PaperSheet className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">
              Fit breakdown
            </span>
            {job.dealbreakerReason ? (
              <Badge variant="danger">Dealbreaker: {job.dealbreakerReason}</Badge>
            ) : null}
          </div>
          <FitHorizon
            score={job.matchScore}
            breakdown={job.scoreBreakdown}
            source={job.source}
            weights={weights}
          />
          {job.matchSummary ? (
            <p className="text-sm leading-relaxed text-secondary">
              {job.matchSummary}
            </p>
          ) : null}
        </PaperSheet>
      )}

      <DescriptionSection key={job.id} jobId={job.id} text={job.descriptionText} />

      {job.requirements.length > 0 ? (
        <PaperSheet className="space-y-2 p-4">
          <h4 className="text-xs font-medium text-muted">Key requirements</h4>
          <ul className="max-w-[68ch] list-disc space-y-1 pl-5 text-sm text-secondary">
            {job.requirements.map((req) => (
              <li key={req}>{req}</li>
            ))}
          </ul>
        </PaperSheet>
      ) : null}

      <TagsCard jobId={job.id} />
      <NotesCard jobId={job.id} />
      <DetailsCard jobId={job.id} />
      <ManageCard job={job} onDeleted={onDeleted} />
    </div>
  );
}
