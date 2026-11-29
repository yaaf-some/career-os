import { Badge, InsetGroup, Notice, Skeleton } from '@/components/ui';
import { errorText } from '@/features/job/activity/api';
import { KIND_LABELS, useOutsideWritesQuery } from './outsideWrites';

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function safeLink(url: string | null): string | null {
  return url && /^https:\/\//.test(url) ? url : null;
}

/** JOB-15: what the app wrote to Google and Linear for you, and today's limits. */
export function OutsideWritesCard() {
  const query = useOutsideWritesQuery();
  return (
    <InsetGroup label="Writes to Google and Linear">
      <div data-testid="outside-writes-card" className="space-y-3 px-4 py-3">
        {query.isError ? (
          <Notice tone="danger">The list could not be loaded: {errorText(query.error)}</Notice>
        ) : query.isLoading || !query.data ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            <ul aria-label="Today's limits" className="grid grid-cols-2 gap-2">
              {query.data.usage.map((u) => (
                <li key={u.kind} className="rounded-[10px] bg-[var(--wp-raised)] px-3 py-2">
                  <div className="text-xs text-[var(--wp-muted)]">{KIND_LABELS[u.kind]}</div>
                  <div className="text-sm font-medium">
                    {u.limit === 0 ? 'Turned off' : `${u.used} of ${u.limit} today`}
                  </div>
                </li>
              ))}
            </ul>
            {query.data.writes.length === 0 ? (
              <p className="text-xs text-[var(--wp-muted)]">Nothing written yet.</p>
            ) : (
              <ul aria-label="Recent writes" className="divide-y divide-[var(--wp-hairline)]">
                {query.data.writes.map((w) => {
                  const link = safeLink(w.target_url);
                  return (
                    <li key={w.id} className="flex items-start justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <div className="break-words text-sm">
                          {link ? (
                            <a className="underline" href={link} target="_blank" rel="noopener noreferrer">
                              {w.title}
                            </a>
                          ) : (
                            w.title
                          )}
                        </div>
                        <div className="text-xs text-[var(--wp-muted)]">
                          {KIND_LABELS[w.kind]} · {when(w.created_at)}
                          {w.error ? ` · ${w.error}` : ''}
                        </div>
                      </div>
                      <Badge>{w.status === 'done' ? 'Done' : w.status === 'failed' ? 'Failed' : 'Running'}</Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </InsetGroup>
  );
}
