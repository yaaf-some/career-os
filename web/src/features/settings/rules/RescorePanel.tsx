/** Rescoring after a rules change, and filling in missing descriptions. */
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { describeAiError } from '@/api/client';
import { useBackfillDescriptionsMutation, useRescoreJobsMutation } from '@/api/queries';
import { Button, Notice, StatTile, Switch, useToast } from '@/components/ui';
import { rulesKeys, useRescoreImpactQuery, useScoreBatchMutation } from './api';

const BATCH = 10;
const jobs = (n: number) => `${n} ${n === 1 ? 'job' : 'jobs'}`;

export function RescorePanel({ unsaved }: { unsaved: boolean }) {
  const qc = useQueryClient();
  const impact = useRescoreImpactQuery().data;
  const rescore = useRescoreJobsMutation();
  const scoreBatch = useScoreBatchMutation();
  const backfill = useBackfillDescriptionsMutation();
  const { showToast } = useToast();
  const [includeSkipped, setIncludeSkipped] = useState(false);
  const recount = () => void qc.invalidateQueries({ queryKey: rulesKeys.impact });
  const affected = impact
    ? impact.awaitingReview + (includeSkipped ? impact.aiSkipped : 0)
    : null;
  const busy = rescore.isPending || scoreBatch.isPending;

  return (
    <div id="rules-rescore" className="divide-y divide-[var(--wp-hairline)]">
      <div className="space-y-3 px-4 py-4">
        <div>
          <h3 className="text-sm font-medium text-[var(--wp-ink)]">Rescore with your rules</h3>
          <p className="mt-0.5 text-xs text-[var(--wp-muted)]">
            Rescoring runs on the local model and can take several minutes. Old scores are cleared, {BATCH} jobs are scored now, and
            the rest wait in the queue for the next batches.
          </p>
        </div>
        {impact ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatTile label="To review" value={impact.awaitingReview} color="var(--hue-1)" />
            <StatTile label="AI skipped" value={impact.aiSkipped} color="var(--wp-warn)" />
            <StatTile label="You skipped" value={impact.userSkipped} color="var(--stage-archived)" />
            <StatTile label="In queue" value={impact.waiting} color="var(--hue-5)" />
          </div>
        ) : null}
        <label className="flex items-center gap-2.5 text-xs text-[var(--wp-secondary)]">
          <Switch
            checked={includeSkipped}
            onCheckedChange={setIncludeSkipped}
            ariaLabel="Include jobs the AI skipped when rescoring"
          />
          <span>Include jobs the AI skipped. Jobs you skipped stay skipped.</span>
        </label>
        {unsaved ? <Notice tone="warning">Save or discard your edits first.</Notice> : null}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={busy || unsaved || affected === 0}
            onClick={() =>
              rescore.mutate(
                { includeSkipped, scoreLimit: BATCH },
                {
                  onSuccess: (res) =>
                    showToast({
                      tone: 'success',
                      message: `Reset ${res.resetCount} · Scored ${res.scored}`,
                    }),
                  onSettled: recount,
                },
              )
            }
          >
            <RefreshCw
              className={rescore.isPending ? 'h-3.5 w-3.5 motion-safe:animate-spin' : 'h-3.5 w-3.5'}
            />
            <span>
              {rescore.isPending
                ? 'Rescoring…'
                : affected === null
                  ? 'Rescore pending jobs'
                  : `Rescore ${jobs(affected)}`}
            </span>
          </Button>
          {impact && impact.waiting > 0 ? (
            <Button size="sm" disabled={busy} onClick={() => scoreBatch.mutate()}>
              {scoreBatch.isPending
                ? 'Scoring…'
                : `Score next ${Math.min(BATCH, impact.waiting)} in queue`}
            </Button>
          ) : null}
        </div>
        {rescore.data ? (
          <p role="status" className="text-xs text-[var(--wp-good)]">
            Reset {rescore.data.resetCount} unapplied jobs · Scored {rescore.data.scored} now. The
            hourly scheduler works through the rest.
          </p>
        ) : null}
        {scoreBatch.data ? (
          <p role="status" className="text-xs text-[var(--wp-good)]">
            Scored {scoreBatch.data.scored} more.
          </p>
        ) : null}
        {rescore.isError ? <Notice tone="danger">{describeAiError(rescore.error)}</Notice> : null}
        {scoreBatch.isError ? (
          <Notice tone="danger">{describeAiError(scoreBatch.error)}</Notice>
        ) : null}
      </div>

      <div className="space-y-2 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-[var(--wp-secondary)]">Fill in jobs that have no description</span>
          <Button
            size="sm"
            disabled={backfill.isPending}
            onClick={() => backfill.mutate(undefined, { onSettled: recount })}
          >
            {backfill.isPending ? 'Fetching…' : 'Fetch missing descriptions'}
          </Button>
        </div>
        {backfill.data ? (
          <p role="status" className="text-xs text-[var(--wp-secondary)]">
            Filled {backfill.data.filled} of {backfill.data.checked}. Already complete:{' '}
            {backfill.data.unchanged}. No longer posted: {backfill.data.gone}. Not available:{' '}
            {backfill.data.unavailable}. Failed: {backfill.data.failed}.
            {backfill.data.aiSkippedWithoutDescription > 0
              ? ` ${backfill.data.aiSkippedWithoutDescription} jobs were skipped by AI before they had a description. Rescore with AI-skipped jobs included to review them.`
              : ''}
          </p>
        ) : null}
        {backfill.isError ? <Notice tone="danger">{backfill.error.message}</Notice> : null}
      </div>
    </div>
  );
}
