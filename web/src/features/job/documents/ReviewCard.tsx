import { useRef, useState } from 'react';
import { describeTailorError } from '@/api/client';
import { newIdempotencyKey } from '@/api/core';
import { Button, Notice, PaperSheet, useToast } from '@/components/ui';
import { useDriveFoldersQuery } from '@/features/settings/connections/outsideWrites';
import { ConfirmDialog } from '@/features/jobs/ConfirmDialog';
import { useExportVersionMutation, type GroundingFlag, type TailorVersion } from './api';

const DOC_NAMES: Record<string, string> = { resume: 'Resume', cover_letter: 'Cover letter' };

const claims = (count: number) => (count === 1 ? '1 claim' : `${count} claims`);

function FlagList({ flags, className }: { flags: GroundingFlag[]; className?: string }) {
  return (
    <ul className={`space-y-2 ${className ?? ''}`} data-testid="grounding-flags">
      {flags.map((flag, i) => (
        <li
          key={i}
          className="rounded-[12px] border border-[var(--wp-hairline)] p-3 text-left text-xs"
        >
          <div className="break-words font-medium text-[var(--wp-ink)]">
            {DOC_NAMES[flag.doc] ?? flag.doc}: {flag.reason}
          </div>
          <p className="mt-1 break-words text-[var(--wp-secondary)]">{flag.item}</p>
        </li>
      ))}
    </ul>
  );
}

/** What the fact check flagged, and the way to export a held version anyway. */
export function ReviewCard({ jobId, version }: { jobId: string; version: TailorVersion }) {
  const exporter = useExportVersionMutation(jobId);
  const folderName = useDriveFoldersQuery().data?.output_folder_name;
  const { showToast } = useToast();
  const [confirming, setConfirming] = useState(false);
  // JOB-16: one key per confirm dialog, so a double-fired confirm makes nothing new.
  const confirmKey = useRef('');
  const flags = version.grounding_flags;

  if (flags.length === 0) return null;

  const run = () => {
    setConfirming(false);
    exporter.mutate(
      { runId: version.id, idempotencyKey: confirmKey.current },
      { onSuccess: () => showToast({ tone: 'success', message: 'Google Docs created' }) },
    );
  };

  return (
    <PaperSheet className="space-y-3 p-4">
      <h3 className="text-sm font-medium">
        {version.exported ? 'Exported with flagged claims' : 'Held back for review'}
      </h3>
      <p className="text-xs text-[var(--wp-muted)]">
        The fact check could not trace {claims(flags.length)} to the facts cited.
        {version.exported
          ? ' Fix them in Google Docs before you send anything.'
          : ' No Google Docs were created. Run it again, or export and fix the claims yourself.'}
      </p>
      <FlagList flags={flags} />
      {version.exported ? null : (
        <Button
          className="min-h-11 w-full"
          disabled={exporter.isPending}
          onClick={() => {
            confirmKey.current = newIdempotencyKey();
            setConfirming(true);
          }}
        >
          {exporter.isPending ? 'Creating Docs…' : 'Export anyway'}
        </Button>
      )}
      {exporter.isError ? (
        <Notice tone="danger">{describeTailorError(exporter.error)}</Notice>
      ) : null}
      <ConfirmDialog
        open={confirming}
        title={`Export with ${claims(flags.length)} unchecked?`}
        description={`This creates 2 new Google Docs in ${
          folderName ? `your output folder “${folderName}”` : 'your output folder'
        }, including the text below that your profile facts do not support.`}
        confirmLabel="Export anyway"
        onConfirm={run}
        onCancel={() => setConfirming(false)}
      >
        <FlagList flags={flags} className="max-h-60 overflow-y-auto overscroll-contain" />
      </ConfirmDialog>
    </PaperSheet>
  );
}
