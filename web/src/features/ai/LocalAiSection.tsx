import { describeAiError } from '@/api/client';
import { useAiStatusQuery } from '@/api/queries';
import { InsetGroup, Notice, Skeleton } from '@/components/ui';
import { AI_STATE_LABEL, aiState, formatDuration } from '@/lib/ai';

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-row text-sm">
      <dt className="text-secondary">{term}</dt>
      <dd className="font-mono-meta min-w-0 break-words text-right text-primary">{value}</dd>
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
        <p className="px-4 py-4 text-sm text-secondary">
          AI is off. Save a local model server in Settings, or set{' '}
          <code className="font-mono-meta">AI_LOCAL_URL</code> on the host.
        </p>
      ) : (
        <div data-testid="local-ai-section">
          <p className="px-4 pt-4 text-xs text-muted">
            Every AI call runs on your own machine. Change the server and model under Settings.
          </p>
          <dl className="py-2">
            <Row term="Status" value={AI_STATE_LABEL[aiState(status)]} />
            <Row term="Server" value={status.server ?? '—'} />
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
