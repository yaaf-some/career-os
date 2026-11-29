import { ExternalLink, Pencil, Radar, Trash2 } from 'lucide-react';
import { Badge, Button, Monogram, Notice, PaperSheet, Switch, useToast } from '@/components/ui';
import { useScan, useUpdateSource, type Source } from './api';
import {
  canUseAshbyEmbed,
  countsLine,
  plainScanError,
  providerLabel,
  timeAgo,
  webLink,
} from './describe';

const LINK_CLASS =
  'tap-control inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-xs font-medium text-[var(--wp-accent)] hover:bg-[var(--wp-accent-soft)]';

export function SourceCard({
  source,
  scanning,
  scanBlocked,
  onEdit,
  onDelete,
}: {
  source: Source;
  scanning: boolean;
  /** Another scan is already covering this source. */
  scanBlocked: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const update = useUpdateSource();
  const scan = useScan();
  const { showToast } = useToast();
  const board = webLink(source.board_url);
  const embedHint =
    !source.ashby_embed &&
    canUseAshbyEmbed(source.provider, source.careers_url) &&
    /HTTP 404/.test(source.last_error ?? '');

  return (
    <li>
      <PaperSheet className="space-y-3 p-4">
        <div className="flex items-start gap-3">
          <Monogram company={source.company} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="min-w-0 break-words text-sm font-semibold">{source.company}</h3>
              <Badge variant="brand">{providerLabel(source.provider)}</Badge>
              {source.ashby_embed ? <Badge>Embedded board</Badge> : null}
              {!source.enabled ? <Badge variant="warning">Paused</Badge> : null}
            </div>
            <div className="mt-0.5 truncate text-xs text-[var(--wp-muted)]">
              {source.careers_url}
            </div>
          </div>
          <Switch
            checked={source.enabled}
            disabled={update.isPending}
            ariaLabel={`Include ${source.company} in scans`}
            onCheckedChange={(enabled) =>
              update.mutate(
                { id: source.id, patch: { enabled } },
                {
                  onSuccess: () =>
                    showToast({
                      message: `${source.company} ${enabled ? 'is back in scans' : 'paused'}`,
                    }),
                  onError: (error) => showToast({ tone: 'danger', message: error.message }),
                },
              )
            }
          />
        </div>

        <div className="text-xs text-[var(--wp-secondary)]">
          <div>
            {source.last_scanned_at ? (
              <span title={new Date(source.last_scanned_at).toLocaleString()}>
                Last scan {timeAgo(source.last_scanned_at)}
              </span>
            ) : (
              'Not scanned yet'
            )}
            {` · ${source.matched_count} saved ${source.matched_count === 1 ? 'job' : 'jobs'}`}
          </div>
          {source.last_result ? (
            <div className="font-mono-meta mt-0.5 text-[var(--wp-muted)]">
              {countsLine(source.last_result)}
            </div>
          ) : null}
        </div>

        {source.last_error && !scanning ? (
          <Notice tone="danger">
            <p className="font-medium">{plainScanError(source.last_error)}</p>
            {embedHint ? (
              <p className="mt-1">
                If the company still lists jobs on its site, turn on “Read the embedded board” in
                Edit.
              </p>
            ) : null}
            <details className="mt-1">
              <summary className="cursor-pointer">Technical details</summary>
              <p className="mt-1 break-all">{source.last_error}</p>
            </details>
          </Notice>
        ) : null}

        {source.notes ? (
          <p className="whitespace-pre-wrap break-words text-xs text-[var(--wp-muted)]">
            {source.notes}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            disabled={scanning || scanBlocked}
            aria-label={`Scan ${source.company} now`}
            onClick={() =>
              scan.mutate(source.id, {
                onSuccess: (outcome) => {
                  const result = outcome.results[0];
                  if (!result || result.error) {
                    showToast({ tone: 'danger', message: `${source.company}: scan failed` });
                  } else {
                    showToast({
                      tone: 'success',
                      message: `${source.company}: ${countsLine(result.counts)}`,
                    });
                  }
                },
                onError: (error) =>
                  showToast({ tone: 'danger', message: plainScanError(error.message) }),
              })
            }
          >
            <Radar className={scanning ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
            <span>{scanning ? 'Scanning…' : 'Scan now'}</span>
          </Button>
          {board ? (
            <a href={board} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
              <span>Job board</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : null}
          <div className="ml-auto flex items-center">
            <Button size="sm" variant="ghost" aria-label={`Edit ${source.company}`} onClick={onEdit}>
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Delete ${source.company}`}
              onClick={onDelete}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        {scanning ? (
          <p role="status" className="text-xs text-[var(--wp-muted)]">
            Reading the board. Large boards can take a minute.
          </p>
        ) : null}
      </PaperSheet>
    </li>
  );
}
