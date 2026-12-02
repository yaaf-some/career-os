import { RefreshCw } from 'lucide-react';
import { Badge, Button, InsetGroup, Notice, Skeleton, useToast } from '@/components/ui';
import { useIntegrationsQuery } from '@/features/setup/integrations';
import { EditButton, SourceNote } from './edit/EditButton';
import { groupOf, sourceLabel } from './edit/helpers';
import { describeMailError, useMailStatusQuery, useSyncMailMutation } from './mail';

function when(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function MailCard() {
  const statusQuery = useMailStatusQuery();
  const sync = useSyncMailMutation();
  const integrations = useIntegrationsQuery();
  const { showToast } = useToast();
  const data = statusQuery.data;

  const badge = !data ? null : !data.configured ? (
    <Badge variant="warning">Not configured</Badge>
  ) : (
    <Badge variant="success">Connected</Badge>
  );

  const handleSync = () => {
    sync.reset();
    sync.mutate(undefined, {
      onSuccess: (run) =>
        showToast({
          tone: run.status === 'failed' ? 'warning' : 'success',
          message: `Mail sync ${run.status} · ${run.items_fetched} threads`,
        }),
      onError: (err) => showToast({ tone: 'danger', message: describeMailError(err) }),
    });
  };

  return (
    <InsetGroup label="Apple Mail (IMAP)" trailing={badge}>
      <div data-testid="settings-mail-card" className="divide-y divide-hairline">
        {statusQuery.isError ? (
          <div className="px-4 py-3">
            <Notice tone="danger">
              Could not load mail status: {describeMailError(statusQuery.error)}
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
                <p className="text-sm font-medium text-primary">Reply sync and drafts</p>
                <p className="text-xs text-muted">
                  {data.configured
                    ? `Reads ${data.inboxMailbox} on ${data.host ?? 'your mail server'} every ${data.syncIntervalHours} h. Drafts go to ${data.draftsMailbox ?? 'Drafts'}; you send them.`
                    : 'Not set up yet. Connect your mailbox with an app-specific password.'}
                </p>
                <SourceNote label={sourceLabel(groupOf(integrations.data, 'mail'))} />
              </div>
              <div className="flex flex-wrap gap-2">
                <EditButton target="mail" configured={data.configured} />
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
                  <span>{sync.isPending ? 'Syncing…' : 'Sync mail now'}</span>
                </Button>
              </div>
            </div>

            <div className="space-y-2 px-4 py-3">
              {data.lastRun ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-secondary">
                      Last sync {when(data.lastRun.finished_at ?? data.lastRun.started_at)}
                    </span>
                    <Badge
                      variant={
                        data.lastRun.status === 'succeeded'
                          ? 'success'
                          : data.lastRun.status === 'failed'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      {data.lastRun.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted">{data.lastRun.items_fetched} threads read</p>
                  {data.lastRun.error_message ? (
                    <Notice tone="warning">{data.lastRun.error_message}</Notice>
                  ) : null}
                </>
              ) : (
                <p className="text-xs text-muted">No mail sync has run yet.</p>
              )}
              {data.problems.length > 0 ? (
                <Notice tone="warning">{data.problems.join(' · ')}</Notice>
              ) : null}
              {sync.isError ? <Notice tone="danger">{describeMailError(sync.error)}</Notice> : null}
            </div>

            <div className="px-4 py-3">
              <div className="rounded-md bg-raised px-3 py-2 text-xs text-muted">
                Career OS reads message headers and a short snippet, never marks anything read, and
                never sends mail to anyone.
              </div>
            </div>
          </>
        )}
      </div>
    </InsetGroup>
  );
}
