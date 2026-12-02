import { Plus, RefreshCw } from 'lucide-react';
import { describeAiError } from '@/api/client';
import type { ProfileStatusResponse } from '@/api/types';
import { Badge, Button, PaperSheet, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useDigestProjectDocMutation } from './api';

/** Summary list of local Markdown project write-ups and their AI digest state. */
export function ProjectReports({
  profileStatus,
  onSelectKey,
  onNewProject,
}: {
  profileStatus: ProfileStatusResponse | undefined;
  onSelectKey: (key: string) => void;
  onNewProject: () => void;
}) {
  const digestMutation = useDigestProjectDocMutation();
  const { showToast } = useToast();
  const projectDocs = profileStatus?.projectDocs ?? [];

  return (
    <PaperSheet className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-secondary">
          Project documents ({projectDocs.length})
        </span>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!profileStatus?.docs_writable}
          onClick={onNewProject}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New project doc</span>
        </Button>
      </div>

      {projectDocs.length > 0 ? (
        <ul className="divide-y divide-hairline text-xs">
          {projectDocs.map((doc) => (
            <li
              key={doc.slug}
              className="flex flex-wrap items-center justify-between gap-2 py-row"
            >
              <button
                type="button"
                onClick={() => onSelectKey(`project:${doc.slug}`)}
                className="tap-control min-w-0 text-left font-medium text-primary hover:text-accent-strong"
              >
                <span className="break-words">{doc.title}</span>
                <span className="font-mono-meta block text-xs text-muted">{doc.path}</span>
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {doc.wip ? <Badge variant="warning">WIP</Badge> : null}
                <Badge variant={doc.digested ? 'success' : 'neutral'}>
                  {doc.digested ? 'Digested' : 'Raw prose'}
                </Badge>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Refresh digest for ${doc.title}`}
                  disabled={digestMutation.isPending}
                  onClick={() =>
                    digestMutation.mutate(doc.slug, {
                      onSuccess: () =>
                        showToast({
                          tone: 'success',
                          message: `Updated local digest for ${doc.title}`,
                        }),
                    })
                  }
                >
                  <RefreshCw
                    className={cn(
                      'h-4 w-4',
                      digestMutation.isPending && 'motion-safe:animate-spin',
                    )}
                    aria-hidden="true"
                  />
                  <span>Re-digest</span>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">
          No project write-ups yet under <code className="font-mono-meta">profile/projects/</code>.
        </p>
      )}

      {digestMutation.isError ? (
        <p role="alert" className="text-xs text-bad">
          {describeAiError(digestMutation.error)}
        </p>
      ) : null}
    </PaperSheet>
  );
}
