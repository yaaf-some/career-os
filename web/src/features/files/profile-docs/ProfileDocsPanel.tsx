import { FileUp, RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import { describeGoogleError } from '@/api/client';
import { useGoogleAuthStatusQuery, useProfileStatusQuery } from '@/api/queries';
import { Badge, Button, Meter, Notice, PaperSheet, Skeleton, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  useMoveDocsMutation,
  useProfileDocsQuery,
  useSyncDocsMutation,
  type MoveResult,
  type ProfileDocItem,
} from './api';
import { MoveDialog, UnlinkDialog } from './dialogs';
import { docLabel, DocumentCard } from './DocumentCard';
import { describeSync } from './format';
import { ProjectReports } from './ProjectReports';
import { RulesCard } from './RulesCard';

const OUTCOMES: Record<MoveResult['outcome'], { tone: 'success' | 'warning' | 'danger'; text: string }> =
  {
    created: { tone: 'success', text: 'Google Doc created and linked.' },
    already_linked: { tone: 'success', text: 'Already linked, so nothing new was created.' },
    skipped: { tone: 'warning', text: 'Skipped.' },
    failed: { tone: 'danger', text: 'Could not create the Doc. The file is still in use.' },
    created_not_linked: { tone: 'danger', text: 'Created but not linked.' },
    not_attempted: { tone: 'warning', text: 'Not attempted after the error above.' },
  };

function MoveResults({
  results,
  documents,
  onDismiss,
}: {
  results: MoveResult[];
  documents: ProfileDocItem[];
  onDismiss: () => void;
}) {
  return (
    <div className="space-y-1.5" data-testid="move-results">
      {results.map((r) => {
        const doc = documents.find((d) => d.key === r.key);
        const outcome = OUTCOMES[r.outcome];
        return (
          <Notice key={r.key} tone={outcome.tone}>
            <span className="font-semibold">{docLabel(doc ?? { key: r.key, name: r.key })}: </span>
            {outcome.text}
            {r.message ? <span className="mt-1 block break-words">{r.message}</span> : null}
            {r.driveUrl ? (
              <a
                href={r.driveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 block font-medium underline"
              >
                Open the Doc
              </a>
            ) : null}
          </Notice>
        );
      })}
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        <X className="h-3.5 w-3.5" />
        Dismiss
      </Button>
    </div>
  );
}

export function ProfileDocsPanel() {
  const profileStatus = useProfileStatusQuery().data;
  const googleConnected = Boolean(useGoogleAuthStatusQuery().data?.connected);
  const docsQuery = useProfileDocsQuery();
  const move = useMoveDocsMutation();
  const syncAll = useSyncDocsMutation();
  const { showToast } = useToast();
  const [moveKeys, setMoveKeys] = useState<string[]>([]);
  const [unlinkKey, setUnlinkKey] = useState<string | null>(null);

  const data = docsQuery.data;
  const documents = data?.documents ?? [];
  const linked = documents.filter((d) => d.source === 'google_doc').length;
  const movable = documents.filter((d) => d.moveTitle);
  const unlinking = documents.find((d) => d.key === unlinkKey && d.source === 'google_doc');

  return (
    <section className="space-y-3" data-testid="profile-status-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs font-medium text-[var(--wp-muted)]">
        <span>Candidate profile &amp; project docs</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={profileStatus?.loaded ? 'success' : 'warning'}>
            {profileStatus?.loaded ? 'Profile Loaded' : 'Fallback Summary'}
          </Badge>
          <Badge variant={profileStatus?.driveProjectsFolderConfigured ? 'success' : 'neutral'}>
            {profileStatus?.driveProjectsFolderConfigured
              ? 'Drive Folder Configured'
              : 'Drive Folder Unset'}
          </Badge>
        </div>
      </div>

      {docsQuery.isError ? (
        <Notice tone="danger">
          Your profile documents could not be loaded: {describeGoogleError(docsQuery.error)}
        </Notice>
      ) : null}
      {docsQuery.isLoading ? (
        <>
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-40 w-full" />
        </>
      ) : null}

      {documents.length > 0 ? (
        <PaperSheet className="space-y-3 bg-[var(--wp-accent-soft)] px-4 py-4">
          <div>
            <p className="font-serif-title text-xl leading-snug">
              {linked} of {documents.length} in Google Docs
            </p>
            <Meter
              value={linked}
              max={documents.length}
              label="Moved to Google Docs"
              className="mt-2"
            />
          </div>
          <p className="text-xs text-[var(--wp-secondary)]">
            Edit linked documents in Google Docs, then sync. Career OS keeps the last copy it could
            read, and never changes the files on your Mac.
          </p>
          <div className="flex flex-wrap gap-2">
            {linked > 0 ? (
              <Button
                size="sm"
                disabled={!googleConnected || syncAll.isPending}
                onClick={() =>
                  syncAll.mutate(
                    {},
                    {
                      onSuccess: (res) =>
                        showToast({
                          tone: res.failed ? 'danger' : 'success',
                          message: describeSync(res),
                        }),
                    },
                  )
                }
              >
                <RefreshCw className={cn('h-3.5 w-3.5', syncAll.isPending && 'animate-spin')} />
                Sync now
              </Button>
            ) : null}
            {movable.length > 0 ? (
              <Button
                size="sm"
                variant="primary"
                disabled={!googleConnected}
                onClick={() => setMoveKeys(movable.map((d) => d.key))}
              >
                <FileUp className="h-3.5 w-3.5" />
                Move all to Google Docs
              </Button>
            ) : null}
          </div>
          {!googleConnected ? (
            <Notice tone="warning">
              <a href="/settings" className="font-medium underline">
                Connect Google in Settings
              </a>{' '}
              to move or sync documents.
            </Notice>
          ) : null}
          {syncAll.error ? (
            <Notice tone="danger">{describeGoogleError(syncAll.error)}</Notice>
          ) : null}
        </PaperSheet>
      ) : data ? (
        <Notice tone="warning">No profile documents were found on your Mac.</Notice>
      ) : null}

      {move.error ? <Notice tone="danger">{describeGoogleError(move.error)}</Notice> : null}
      {move.data ? (
        <MoveResults results={move.data.results} documents={documents} onDismiss={move.reset} />
      ) : null}

      {documents.map((doc) => (
        <DocumentCard
          key={doc.key}
          doc={doc}
          googleConnected={googleConnected}
          onMove={() => setMoveKeys([doc.key])}
          onUnlink={() => setUnlinkKey(doc.key)}
        />
      ))}

      {data && data.warnings.length > 0 ? (
        <Notice tone="warning">
          <ul className="space-y-1">
            {data.warnings.map((w) => (
              <li key={w} className="break-words">
                {w}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}

      <RulesCard rules={data?.rules ?? []} />
      <ProjectReports profileStatus={profileStatus} googleConnected={googleConnected} />

      {data ? (
        <MoveDialog
          docs={movable.filter((d) => moveKeys.includes(d.key))}
          destination={data.destination}
          busy={move.isPending}
          onCancel={() => setMoveKeys([])}
          onConfirm={() =>
            // Exactly the documents the dialog listed.
            move.mutate(
              movable.filter((d) => moveKeys.includes(d.key)).map((d) => d.key),
              { onSettled: () => setMoveKeys([]) },
            )
          }
        />
      ) : null}
      {unlinking ? <UnlinkDialog doc={unlinking} onClose={() => setUnlinkKey(null)} /> : null}
    </section>
  );
}
