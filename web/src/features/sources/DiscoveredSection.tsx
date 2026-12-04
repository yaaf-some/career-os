import { Check, ExternalLink, X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { Badge, Button, InsetGroup, Notice, useToast } from '@/components/ui';
import { safeHttpUrl } from '@/lib/untrusted/safeHttpUrl';
import {
  useDecideSuggestionMutation,
  useDiscoveryQuery,
  type DiscoveryRunRecord,
  type SuggestionKind,
  type SuggestionView,
} from './discovery';

const KIND_LABEL: Record<SuggestionKind, string> = {
  board: 'Board',
  job: 'Job',
  query: 'Query',
};

function hostOf(rawUrl: string | null | undefined): string | null {
  const safe = safeHttpUrl(rawUrl);
  if (!safe) return null;
  try {
    return new URL(safe).host;
  } catch {
    return null;
  }
}

function parseGuardFlags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
    if (parsed && typeof parsed === 'object') {
      return Object.keys(parsed as Record<string, unknown>);
    }
  } catch {
    // ignore malformed flags
  }
  return [];
}

function formatRunSummary(run: DiscoveryRunRecord): string {
  let suggestions = 0;
  let rows = 0;
  for (const c of Object.values(run.counts)) {
    suggestions += c.suggestions ?? 0;
    rows += c.rows ?? 0;
  }
  const when = new Date(run.ended_at ?? run.started_at);
  const stamp = Number.isNaN(when.getTime()) ? run.started_at : when.toLocaleString();
  const stop = run.stop_reason ? ` · ${run.stop_reason}` : '';
  return `Last run ${run.status} (${stamp}) · ${rows} scanned · ${suggestions} suggested${stop}`;
}

export function DiscoveredSection({ onOpenJob }: { onOpenJob?: (jobId: string) => void }) {
  const query = useDiscoveryQuery();
  const decide = useDecideSuggestionMutation();
  const { showToast } = useToast();
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [batchBusy, setBatchBusy] = useState(false);

  if (query.isPending || query.isError || !query.data) return null;

  const suggestions = query.data.suggestions ?? [];
  const last_run = query.data.last_run ?? null;
  const sources = query.data.sources ?? [];
  if (suggestions.length === 0 && !last_run && sources.length === 0) return null;

  const selectedIds = suggestions.map((s) => s.id).filter((id) => selected[id]);

  const toggle = (id: string) =>
    setSelected((prev) => ({ ...prev, [id]: !prev[id] }));

  const decideOne = (id: string, decision: 'approve' | 'reject') => {
    decide.mutate(
      { id, decision },
      {
        onSuccess: () => {
          setSelected((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          showToast({
            tone: decision === 'approve' ? 'success' : 'neutral',
            message: decision === 'approve' ? 'Suggestion approved' : 'Suggestion rejected',
          });
        },
        onError: (err) => {
          showToast({
            tone: 'danger',
            message: err instanceof Error ? err.message : 'Decision failed',
          });
        },
      },
    );
  };

  const decideBatch = async (decision: 'approve' | 'reject') => {
    if (selectedIds.length === 0) return;
    setBatchBusy(true);
    let ok = 0;
    let failed = 0;
    try {
      for (const id of selectedIds) {
        try {
          await decide.mutateAsync({ id, decision });
          ok += 1;
        } catch {
          failed += 1;
        }
      }
      setSelected({});
      showToast({
        tone: failed > 0 ? 'warning' : 'success',
        message: `${decision === 'approve' ? 'Approved' : 'Rejected'} ${ok}${failed > 0 ? ` · ${failed} failed` : ''}`,
      });
    } finally {
      setBatchBusy(false);
    }
  };

  const trailing =
    suggestions.length > 0 ? (
      <Badge variant="neutral">{suggestions.length} waiting</Badge>
    ) : undefined;

  return (
    <section aria-label="Discovered" data-testid="discovered-section" className="space-y-3">
      <InsetGroup label="Discovered" trailing={trailing}>
        <div className="divide-y divide-hairline">
          {last_run || sources.length > 0 ? (
            <div className="space-y-2 px-4 py-3">
              {last_run ? (
                <p className="text-xs text-muted" data-testid="discovery-last-run">
                  {formatRunSummary(last_run)}
                </p>
              ) : null}
              {sources.length > 0 ? (
                <div className="flex flex-wrap gap-2" data-testid="discovery-source-states">
                  {sources.map((src) => (
                    <Badge
                      key={src.source}
                      variant={
                        src.off_reason || src.last_error || src.backoff_until
                          ? 'warning'
                          : 'neutral'
                      }
                    >
                      {src.source}
                      {src.off_reason
                        ? ` · off (${src.off_reason})`
                        : src.backoff_until
                          ? ' · backed off'
                          : src.last_error
                            ? ` · ${src.last_error}`
                            : ' · ok'}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {selectedIds.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-raised px-4 py-2">
              <span className="text-xs font-medium text-primary">
                {selectedIds.length} selected
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={batchBusy || decide.isPending}
                  onClick={() => void decideBatch('approve')}
                >
                  Approve selected
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={batchBusy || decide.isPending}
                  onClick={() => void decideBatch('reject')}
                >
                  Reject selected
                </Button>
              </div>
            </div>
          ) : null}

          {suggestions.length === 0 ? (
            <div className="px-4 py-3">
              <p className="text-xs text-muted">
                No discovered boards, jobs, or queries waiting for review.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-hairline" aria-label="Discovered suggestions">
              {suggestions.map((item) => (
                <SuggestionRow
                  key={item.id}
                  item={item}
                  checked={Boolean(selected[item.id])}
                  disabled={batchBusy || decide.isPending}
                  onToggle={() => toggle(item.id)}
                  onApprove={() => decideOne(item.id, 'approve')}
                  onReject={() => decideOne(item.id, 'reject')}
                  onOpenJob={onOpenJob}
                />
              ))}
            </ul>
          )}
        </div>
      </InsetGroup>
    </section>
  );
}

function SuggestionRow({
  item,
  checked,
  disabled,
  onToggle,
  onApprove,
  onReject,
  onOpenJob,
}: {
  item: SuggestionView;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  onApprove: () => void;
  onReject: () => void;
  onOpenJob?: (jobId: string) => void;
}) {
  const linkUrl =
    item.kind === 'board'
      ? safeHttpUrl(item.board?.careers_url)
      : item.kind === 'job'
        ? safeHttpUrl(item.job?.url)
        : null;
  const host = hostOf(
    item.kind === 'board' ? item.board?.careers_url : item.kind === 'job' ? item.job?.url : null,
  );
  const creditUrl = safeHttpUrl(item.credit?.url);
  const flags = parseGuardFlags(item.job?.guard_flags_json);

  const title =
    item.kind === 'board' && item.board
      ? `${item.board.company} (${item.board.provider})`
      : item.kind === 'job' && item.job
        ? `${item.job.title} — ${item.job.company}`
        : item.kind === 'query' && item.query
          ? item.query.text
          : item.id;

  const meta =
    item.kind === 'board' && item.board
      ? `${item.board.matches} of ${item.board.postings} postings matched`
      : item.kind === 'job' && item.job
        ? [item.job.location, item.job.workplace_type].filter(Boolean).join(' · ')
        : item.kind === 'query' && item.query
          ? `Search query for ${item.query.source}`
          : '';

  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A') return;
    if (disabled) return;
    if (e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      onApprove();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      onReject();
    }
  };

  return (
    <li
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-testid={`discovery-row-${item.id}`}
      className="flex flex-col gap-2 px-4 py-3 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <input
            type="checkbox"
            checked={checked}
            onChange={onToggle}
            aria-label={`Select ${title}`}
            className="mt-1 h-4 w-4 rounded-sm border border-control"
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="neutral">{KIND_LABEL[item.kind]}</Badge>
              {linkUrl ? (
                <a
                  href={linkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-w-0 items-center gap-1 text-sm font-medium text-primary hover:underline"
                >
                  <span className="truncate">{title}</span>
                  <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
                </a>
              ) : (
                <span className="text-sm font-medium text-primary">{title}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>{item.source}</span>
              {host ? <span className="font-mono-meta">{host}</span> : null}
              {meta ? <span>{meta}</span> : null}
              {item.credit ? (
                creditUrl ? (
                  <a
                    href={creditUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent-strong hover:underline"
                  >
                    {item.credit.label}
                  </a>
                ) : (
                  <span>{item.credit.label}</span>
                )
              ) : null}
            </div>

            {item.reason ? <p className="text-xs text-secondary">{item.reason}</p> : null}

            {item.quotes.length > 0 ? (
              <ul className="space-y-1 rounded-md bg-raised px-3 py-2 text-xs text-secondary">
                {item.quotes.map((q, idx) => (
                  <li key={`${q.field}-${idx}`}>
                    <span className="font-medium text-primary">{q.field}:</span> “{q.quote}”
                  </li>
                ))}
              </ul>
            ) : null}

            {flags.length > 0 ? (
              <Notice tone="warning">Flagged by posting guard: {flags.join(', ')}</Notice>
            ) : null}

            {item.possible_duplicate_job_id ? (
              <div className="flex items-center gap-2 text-xs text-warn">
                <span>Possible duplicate of a saved job.</span>
                {onOpenJob ? (
                  <button
                    type="button"
                    className="font-medium text-accent-strong hover:underline"
                    onClick={() => onOpenJob(item.possible_duplicate_job_id!)}
                  >
                    View job
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={disabled}
            aria-label={`Approve ${title}`}
            onClick={onApprove}
          >
            <Check aria-hidden="true" className="h-4 w-4" />
            <span>Approve</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            aria-label={`Reject ${title}`}
            onClick={onReject}
          >
            <X aria-hidden="true" className="h-4 w-4" />
            <span>Reject</span>
          </Button>
        </div>
      </div>
    </li>
  );
}
