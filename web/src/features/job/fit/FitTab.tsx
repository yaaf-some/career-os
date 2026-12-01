import { RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { describeAiError } from '@/api/client';
import type { JobDetail } from '@/api/types';
import { FitHorizon } from '@/components/FitHorizon';
import { Badge, Button, Notice, PaperSheet, Skeleton, useToast } from '@/components/ui';
import { useRulesQuery } from '@/features/settings/rules/api';
import { UntrustedMarkdown } from '@/lib/untrusted/UntrustedMarkdown';
import { errorText, useRawJobQuery } from '../overview/api';
import {
  evaluationViews,
  fallbackViews,
  guardFlagLines,
  triageDetail,
  useEvaluateMutation,
  useRescoreJobMutation,
  type EvaluationView,
  type TriageDetail,
} from './api';

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function FitScoreCard({ job, detail }: { job: JobDetail; detail: TriageDetail }) {
  const rescore = useRescoreJobMutation(job.id);
  const rules = useRulesQuery();
  const { showToast } = useToast();
  const weights = rules.data?.targeting?.rules?.scoring_weights ?? rules.data?.defaultWeights;

  const run = () => {
    const wasWaiting = job.triageStatus === 'pending' && !job.inPipeline;
    rescore.mutate(undefined, {
      onSuccess: (result) =>
        showToast({
          tone: 'success',
          message:
            wasWaiting && result.triageStatus === 'skipped'
              ? `Rescored ${Math.round(result.score)} and moved to skipped`
              : `Rescored: ${Math.round(result.score)} of 100`,
        }),
    });
  };

  return (
    <PaperSheet className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-primary">First-pass score</h3>
          <p className="text-xs text-muted">
            {job.matchScore === null ? 'Not scored yet' : 'Quick match against your profile'}
          </p>
        </div>
        <Button disabled={rescore.isPending} onClick={run}>
          <RefreshCw className={`h-4 w-4 ${rescore.isPending ? 'motion-safe:animate-spin' : ''}`} />
          <span>{rescore.isPending ? 'Scoring…' : 'Rescore this job'}</span>
        </Button>
      </div>
      {rescore.isError ? <Notice tone="danger">{describeAiError(rescore.error)}</Notice> : null}

      {job.matchScore !== null ? (
        <FitHorizon score={job.matchScore} breakdown={job.scoreBreakdown} weights={weights} />
      ) : null}

      {detail.archetype || job.dealbreakerReason ? (
        <div className="flex flex-wrap gap-2">
          {detail.archetype ? <Badge>{detail.archetype}</Badge> : null}
          {job.dealbreakerReason ? (
            <Badge variant="danger">Dealbreaker: {job.dealbreakerReason}</Badge>
          ) : null}
        </div>
      ) : null}
      {job.matchSummary ? (
        <p className="text-sm leading-relaxed text-secondary">{job.matchSummary}</p>
      ) : null}
      {detail.scoredWithoutDescription ? (
        <Notice tone="warning">
          This score was made without a description. Rescore to include it.
        </Notice>
      ) : null}
    </PaperSheet>
  );
}

export function GuardFlagsNotice({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <Notice tone="warning">
      <div className="space-y-1">
        <p className="text-sm font-medium">Posting guard flags</p>
        <ul className="list-disc pl-4">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </Notice>
  );
}

export function CompanyScoutCard() {
  return (
    <PaperSheet className="space-y-2 p-4" data-testid="company-scout-card">
      <h3 className="text-sm font-medium text-primary">Company</h3>
      <p className="text-xs text-muted">
        Company signals from Company scout will appear here once enabled.
      </p>
    </PaperSheet>
  );
}

function Evaluation({ evaluation }: { evaluation: EvaluationView }) {
  return (
    <div className="space-y-3" data-testid="evaluation">
      <PaperSheet className="space-y-2 p-4">
        <p className="text-sm font-medium text-primary">{evaluation.verdict}</p>
        <div className="flex flex-wrap items-center gap-2">
          {evaluation.ranBy ? <Badge>{evaluation.ranBy}</Badge> : null}
          <span className="text-xs text-muted">
            {WHEN.format(new Date(evaluation.createdAt))}
          </span>
        </div>
      </PaperSheet>

      {evaluation.blocks.map((block) => (
        <PaperSheet key={block.block} className="space-y-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-primary">
              Block {block.block}: {block.title}
            </div>
            {block.rating ? (
              <Badge variant={block.block === 'G' ? 'success' : 'neutral'}>{block.rating}</Badge>
            ) : null}
          </div>
          <p className="max-w-[68ch] break-words text-sm leading-relaxed text-secondary">
            {block.summary}
          </p>
          {block.highlights.length > 0 ? (
            <ul className="max-w-[68ch] list-disc space-y-1 pt-1 pl-4 text-xs text-muted">
              {block.highlights.map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          ) : null}
        </PaperSheet>
      ))}

      {evaluation.reportMd ? (
        <PaperSheet className="space-y-2 p-4">
          <h4 className="text-xs font-medium text-muted">Full report</h4>
          <div className="max-w-[68ch]">
            <UntrustedMarkdown source={evaluation.reportMd} />
          </div>
        </PaperSheet>
      ) : null}
    </div>
  );
}

export function DeepAnalysisSection({ job }: { job: JobDetail }) {
  const raw = useRawJobQuery(job.id);
  const evaluate = useEvaluateMutation(job.id);
  const { showToast } = useToast();
  /** `null` follows the newest evaluation. */
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const evaluations = raw.data ? evaluationViews(raw.data.evaluations) : fallbackViews(job.deepEval);
  const shown = evaluations.find((e) => e.id === selectedId) ?? evaluations[0];

  const run = () =>
    evaluate.mutate(undefined, {
      onSuccess: () => {
        setSelectedId(null);
        showToast({ tone: 'success', message: `Deep analysis complete for ${job.company}` });
      },
    });

  return (
    <div className="space-y-4">
      <PaperSheet className="space-y-3 p-4">
        <div>
          <h3 className="text-sm font-medium">Deep analysis</h3>
          <p className="text-xs text-muted">
            Runs on your local model. It can take a few minutes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={evaluate.isPending} onClick={run}>
            <Sparkles className="h-4 w-4" />
            <span>
              {evaluate.isPending
                ? 'Evaluating…'
                : evaluations.length > 0
                  ? 'Run again'
                  : 'Run deep analysis'}
            </span>
          </Button>
        </div>
        {evaluate.isError ? <Notice tone="danger">{describeAiError(evaluate.error)}</Notice> : null}
      </PaperSheet>

      {raw.isError && !raw.data ? (
        <Notice tone="danger">
          Could not load the evaluation history: {errorText(raw.error)}{' '}
          <button type="button" className="hit-target underline" onClick={() => void raw.refetch()}>
            Try again
          </button>
        </Notice>
      ) : null}

      {evaluations.length > 1 ? (
        <PaperSheet className="space-y-2 p-4">
          <h4 className="text-xs font-medium text-muted">
            History ({evaluations.length})
          </h4>
          <ul className="max-h-60 space-y-2 overflow-y-auto">
            {evaluations.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  aria-pressed={e.id === shown?.id}
                  onClick={() => setSelectedId(e.id === evaluations[0]!.id ? null : e.id)}
                  className="tap-control flex min-h-control w-full flex-wrap items-center justify-between gap-x-3 rounded-md border border-transparent bg-raised px-3 py-2 text-left text-sm text-primary aria-pressed:border-accent aria-pressed:bg-accent-soft"
                >
                  <span className="min-w-0 truncate">{WHEN.format(new Date(e.createdAt))}</span>
                  <span className="text-xs text-muted">
                    {e.score}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </PaperSheet>
      ) : null}

      {shown ? (
        <Evaluation evaluation={shown} />
      ) : raw.isLoading ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : (
        <PaperSheet className="p-6 text-center text-sm text-muted">
          No deep analysis yet. Run one to evaluate this role.
        </PaperSheet>
      )}
    </div>
  );
}

export function FitTab({ job }: { job: JobDetail }) {
  const raw = useRawJobQuery(job.id);
  const guardLines = guardFlagLines(raw.data?.job.guard_flags_json);

  return (
    <div className="space-y-4">
      <FitScoreCard job={job} detail={triageDetail(raw.data?.job)} />
      <GuardFlagsNotice lines={guardLines} />
      <CompanyScoutCard />
      <DeepAnalysisSection job={job} />
    </div>
  );
}
