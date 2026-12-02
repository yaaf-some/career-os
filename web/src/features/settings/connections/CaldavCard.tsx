import { RefreshCw } from 'lucide-react';
import { useCaldavStatusQuery, useSyncCaldavMutation } from '@/api/queries';
import { Badge, Button, InsetGroup, Notice, Skeleton, useToast } from '@/components/ui';
import { describeCaldavError, formatCaldavCounts } from './caldav';

function when(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function CaldavCard() {
  const statusQuery = useCaldavStatusQuery();
  const sync = useSyncCaldavMutation();
  const { showToast } = useToast();
  const data = statusQuery.data;

  const badge = !data ? null : !data.configured ? (
    <Badge variant="warning">Not configured</Badge>
  ) : data.pendingPushCount > 0 ? (
    <Badge variant="warning">Pending sync ({data.pendingPushCount})</Badge>
  ) : (
    <Badge variant="success">Connected</Badge>
  );

  const handleSync = () => {
    sync.reset();
    sync.mutate(undefined, {
      onSuccess: (run) =>
        showToast({
          tone: run.status === 'partial' || run.status === 'failed' ? 'warning' : 'success',
          message: `CalDAV sync ${run.status} · ${formatCaldavCounts(run)}`,
        }),
      onError: (err) =>
        showToast({
          tone: 'danger',
          message: describeCaldavError(err),
        }),
    });
  };

  return (
    <InsetGroup label="Apple Calendar & Reminders (CalDAV)" trailing={badge}>
      <div data-testid="settings-caldav-card" className="divide-y divide-hairline">
        {statusQuery.isError ? (
          <div className="px-4 py-3">
            <Notice tone="danger">
              Could not load CalDAV status: {describeCaldavError(statusQuery.error)}
            </Notice>
          </div>
        ) : statusQuery.isLoading || !data ? (
          <div className="px-4 py-3">
            <Skeleton className="h-16 w-full" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-primary">Calendar and reminders sync</p>
                <p className="text-xs text-muted">
                  {data.configured
                    ? `Syncs every ${data.syncIntervalMinutes} min · ${data.pendingPushCount} pending local changes`
                    : 'Set RADICALE_URL, RADICALE_USERNAME, and RADICALE_PASSWORD in .env and restart.'}
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={!data.configured || sync.isPending}
                onClick={handleSync}
              >
                <RefreshCw
                  aria-hidden="true"
                  className={sync.isPending ? 'h-4 w-4 motion-safe:animate-spin' : 'h-4 w-4'}
                />
                <span>{sync.isPending ? 'Syncing…' : 'Sync now'}</span>
              </Button>
            </div>

            <div className="space-y-2 px-4 py-3">
              {data.lastRun ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-secondary">
                      Last sync {when(data.lastRun.finishedAt ?? data.lastRun.startedAt)}
                    </span>
                    <Badge
                      variant={
                        data.lastRun.status === 'succeeded'
                          ? 'success'
                          : data.lastRun.status === 'failed'
                            ? 'danger'
                            : data.lastRun.status === 'partial'
                              ? 'warning'
                              : 'neutral'
                      }
                    >
                      {data.lastRun.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted">{formatCaldavCounts(data.lastRun)}</p>
                  {data.lastRun.errorMessage ? (
                    <Notice tone="warning">{data.lastRun.errorMessage}</Notice>
                  ) : null}
                </>
              ) : (
                <p className="text-xs text-muted">No CalDAV sync has run yet.</p>
              )}

              {data.problems.length > 0 ? (
                <Notice tone="warning">{data.problems.join(' · ')}</Notice>
              ) : null}
              {sync.isError ? <Notice tone="danger">{describeCaldavError(sync.error)}</Notice> : null}
            </div>

            <div className="px-4 py-3">
              <div className="space-y-1 rounded-md bg-raised px-3 py-2 text-xs text-secondary">
                <p>
                  Apple Calendar (<span className="font-mono-meta">/{data.eventsCollection}/</span>) ·
                  Apple Reminders (<span className="font-mono-meta">/{data.todosCollection}/</span>)
                </p>
                {data.publicUrl ? (
                  <p className="break-all text-muted">Server URL: {data.publicUrl}</p>
                ) : null}
                <p className="text-muted">
                  Add one CalDAV account in macOS or iOS Internet Accounts with Calendars and
                  Reminders enabled.
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </InsetGroup>
  );
}
