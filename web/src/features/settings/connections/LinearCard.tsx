import { useRouter } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { MouseEvent } from 'react';
import { describeAiError } from '@/api/client';
import { useLinearStatusQuery } from '@/api/queries';
import { Badge, InsetGroup, Notice, Skeleton } from '@/components/ui';

export function LinearCard() {
  const linearQuery = useLinearStatusQuery();
  // A real link that navigates in place when there is a router.
  const router = useRouter({ warn: false });
  const openJob = (e: MouseEvent, jobId: string) => {
    if (!router || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void router.navigate({ to: '/jobs/$jobId', params: { jobId } });
  };

  return (
    <InsetGroup
      label={linearQuery.data?.teamKey ? `Linear ${linearQuery.data.teamKey}` : 'Linear'}
      trailing={
        linearQuery.data ? (linearQuery.data.configured ? 'Configured' : 'Not configured') : undefined
      }
    >
      <div data-testid="linear-card" className="divide-y divide-[var(--wp-hairline)]">
        {linearQuery.isError ? (
          <div className="px-4 py-3">
            <Notice tone="danger">
              Linear status could not be loaded: {describeAiError(linearQuery.error)}
            </Notice>
          </div>
        ) : linearQuery.isLoading || !linearQuery.data ? (
          <div className="px-4 py-3">
            <Skeleton className="h-8 w-full" />
          </div>
        ) : linearQuery.data.issues.length === 0 ? (
          <div className="px-4 py-3 text-xs text-[var(--wp-muted)]">
            {linearQuery.data.configured
              ? 'No Linear issues yet. One is created when an application is marked applied.'
              : 'Set LINEAR_API_KEY and LINEAR_TEAM_ID in .env to create an issue per application.'}
          </div>
        ) : (
          linearQuery.data.issues.map((issue) => (
            <a
              key={issue.key}
              href={`/jobs/${encodeURIComponent(issue.jobId)}`}
              onClick={(e) => openJob(e, issue.jobId)}
              className="tap-control flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-[var(--wp-raised)]/45"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-[var(--wp-ink)]">{issue.title}</div>
                <div className="text-xs text-[var(--wp-muted)]">{issue.company}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Badge variant="neutral">
                  <span className="font-mono-meta">{issue.key}</span>
                </Badge>
                <ChevronRight className="h-4 w-4 text-[var(--wp-muted)]" />
              </div>
            </a>
          ))
        )}
      </div>
    </InsetGroup>
  );
}
