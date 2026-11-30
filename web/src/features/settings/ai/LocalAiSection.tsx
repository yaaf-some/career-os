import { describeAiError } from '@/api/client';
import { useAiStatusQuery } from '@/api/queries';
import { InsetGroup, Notice, Skeleton } from '@/components/ui';
import { AI_STATE_LABEL, aiState, formatDuration } from '@/lib/ai';

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-2.5 text-sm">
      <dt className="text-[var(--wp-secondary)]">{term}</dt>
      <dd className="font-mono-meta min-w-0 break-words text-right text-[var(--wp-ink)]">{value}</dd>
    </div>
  );
}

/** Read-only: the model and its settings come from the server's environment. */
export function LocalAiSection() {
  const query = useAiStatusQuery();
  const status = query.data;

  return (
    <InsetGroup label="Local AI">
      {query.isError && !status ? (
        <div className="px-4 py-3">
          <Notice tone="danger">AI status could not be loaded: {describeAiError(query.error)}</Notice>
        </div>
      ) : !status ? (
        <Skeleton className="m-4 h-24" />
      ) : !status.configured ? (
        <p className="px-4 py-4 text-sm text-[var(--wp-secondary)]">
          AI is off. Set up Ollama and <code className="font-mono-meta">AI_LOCAL_URL</code> on the
          host (README step 3).
        </p>
      ) : (
        <div data-testid="local-ai-section">
          <p className="px-4 pt-4 text-xs text-[var(--wp-muted)]">
            Every AI call runs on your own machine. Change the model in the server&rsquo;s
            environment.
          </p>
          <dl className="py-1.5">
            <Row term="Status" value={AI_STATE_LABEL[aiState(status)]} />
            <Row term="Model" value={status.model} />
            <Row
              term="In memory"
              value={
                !status.modelLoaded
                  ? 'Not loaded'
                  : status.memoryBytes === null
                    ? 'Loaded'
                    : `Loaded · ${(status.memoryBytes / 1e9).toFixed(1)} GB`
              }
            />
            <Row term="Context window" value={`${status.numCtx} tokens`} />
            <Row term="Prompts" value={status.promptVersions.join(', ')} />
            <Row term="Calls in 24 h" value={String(status.last24h.calls)} />
            <Row term="Failed" value={String(status.last24h.failures)} />
            <Row term="Answered from cache" value={String(status.last24h.cacheHits)} />
            <Row term="Put off (model down or busy)" value={String(status.last24h.queued)} />
            <Row term="Median time" value={formatDuration(status.last24h.medianLatencyMs)} />
          </dl>
        </div>
      )}
    </InsetGroup>
  );
}
