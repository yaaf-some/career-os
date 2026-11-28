import { ExternalLink, FolderSync } from 'lucide-react';
import { describeGoogleError } from '@/api/client';
import { useSyncProjectDocsMutation } from '@/api/queries';
import type { ProfileStatusResponse } from '@/api/types';
import { Badge, Button, PaperSheet, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';

/** Reports the owner writes in the read-only Drive projects folder. */
export function ProjectReports({
  profileStatus,
  googleConnected,
}: {
  profileStatus: ProfileStatusResponse | undefined;
  googleConnected: boolean;
}) {
  const syncDocsMutation = useSyncProjectDocsMutation();
  const { showToast } = useToast();

  return (
    <PaperSheet className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--wp-secondary)]">
          Synced Google Drive Project Docs ({profileStatus?.projectDocs.length ?? 0})
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={
            !googleConnected ||
            !profileStatus?.driveProjectsFolderConfigured ||
            syncDocsMutation.isPending
          }
          onClick={() =>
            syncDocsMutation.mutate(undefined, {
              onSuccess: (res) =>
                showToast({
                  tone: 'success',
                  message: `Synced ${res.docsSynced} · Digested ${res.docsDigested}`,
                }),
            })
          }
        >
          <FolderSync
            className={cn('h-3.5 w-3.5', syncDocsMutation.isPending && 'animate-spin')}
          />
          <span>{syncDocsMutation.isPending ? 'Syncing Docs…' : 'Sync Project Docs'}</span>
        </Button>
      </div>

      {profileStatus && profileStatus.projectDocs.length > 0 ? (
        <ul className="space-y-1.5 text-xs">
          {profileStatus.projectDocs.map((doc) => (
            <li
              key={doc.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--wp-hairline)] px-3 py-2"
            >
              <div className="min-w-0">
                {doc.driveUrl ? (
                  <a
                    href={doc.driveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex max-w-full items-center gap-1 font-medium hover:text-[var(--wp-accent)]"
                  >
                    <span className="truncate">{doc.title}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  <span className="font-medium break-words">{doc.title}</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={doc.digested ? 'success' : 'neutral'}>
                  {doc.digested ? 'Digested' : 'Raw cached'}
                </Badge>
                {doc.modifiedTime ? (
                  <span className="font-mono-meta text-[var(--wp-muted)]">
                    {new Date(doc.modifiedTime).toLocaleDateString()}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[var(--wp-muted)]">
          No Google Docs synced yet. Add Docs to your Project Reports folder and click Sync Project
          Docs.
        </p>
      )}
      <p className="text-xs text-[var(--wp-muted)]">
        The folder is only read. A Doc you take out of it is dropped here at the next sync.
      </p>

      {syncDocsMutation.data ? (
        <p className="text-xs text-[var(--wp-good)]">
          Synced {syncDocsMutation.data.docsSynced} · Digested{' '}
          {syncDocsMutation.data.docsDigested} · Unchanged{' '}
          {syncDocsMutation.data.skippedUnchanged}
        </p>
      ) : null}
      {syncDocsMutation.isError ? (
        <p role="alert" className="text-xs text-[var(--wp-bad)]">
          {describeGoogleError(syncDocsMutation.error)}
        </p>
      ) : null}
    </PaperSheet>
  );
}
