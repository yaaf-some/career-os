import { ConfirmDialog } from '@/features/jobs/ConfirmDialog';
import { FileText } from 'lucide-react';
import { useRef, useState } from 'react';
import { newIdempotencyKey } from '@/api/core';
import { describeTailorError } from '@/api/client';
import { ApiError } from '@/api/core';
import type { JobDetail } from '@/api/types';
import {
  Button,
  Confetti,
  Notice,
  PaperSheet,
  SegmentedControl,
  Skeleton,
  useToast,
} from '@/components/ui';
import { useDriveFoldersQuery } from '@/features/settings/connections/outsideWrites';
import { OneOffInstructions, StandingInstructions } from './InstructionFields';
import { LeftoverDocs, VersionList } from './VersionList';
import { VersionPanel } from './VersionPanel';
import {
  MAX_INSTRUCTION_CHARS,
  TAILOR_TIERS,
  charCount,
  useGenerateVersionMutation,
  useTailorVersionsQuery,
  type TailorTier,
} from './api';

function describeGenerateError(err: Error): string {
  if (err instanceof ApiError) {
    // The server's message already names any Doc it left in Drive.
    if (err.code === 'TAILOR_INCOMPLETE') return err.message;
    if (err.code === 'NETWORK_ERROR') {
      return 'Lost the connection. If generation had started, it carries on and the new version appears here. Check the versions before trying again.';
    }
  }
  return describeTailorError(err);
}

export function DocumentsTab({ job }: { job: JobDetail }) {
  const generate = useGenerateVersionMutation(job.id);
  const connectionLost =
    generate.error instanceof ApiError && generate.error.code === 'NETWORK_ERROR';
  const versionsQuery = useTailorVersionsQuery(job.id, connectionLost);
  const generating = generate.isPending || Boolean(versionsQuery.data?.generating);
  const { showToast } = useToast();
  const [tier, setTier] = useState<TailorTier>('deep');
  const [instructions, setInstructions] = useState('');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [newId, setNewId] = useState<string | null>(null);

  const versions = versionsQuery.data?.versions ?? [];
  const selected = versions.find((v) => v.id === pickedId) ?? versions[0] ?? null;
  const hasDocs = versionsQuery.data
    ? versions.length > 0
    : Boolean(job.tailor.resumeDocUrl || job.tailor.coverLetterDocUrl);

  const [confirming, setConfirming] = useState(false);
  // JOB-16: one key per confirm dialog, so a double-fired confirm makes nothing new.
  const confirmKey = useRef('');
  const askToConfirm = () => {
    confirmKey.current = newIdempotencyKey();
    setConfirming(true);
  };

  // EVO-2: the dialog names the folder the Docs go to.
  const folders = useDriveFoldersQuery();
  const folderName = folders.data?.output_folder_name;
  const where = folderName ? `your output folder “${folderName}”` : 'your output folder';

  // JOB-15: new Docs are created only after you confirm.
  const run = () => {
    setConfirming(false);
    generate.mutate(
      { tier, instructions, idempotencyKey: confirmKey.current },
      {
        onSuccess: (res) => {
          setPickedId(res.tailor_run_id);
          setNewId(res.tailor_run_id);
          showToast({
            tone: 'success',
            message: `Tailored Google Docs ready for ${job.company}`,
          });
        },
      },
    );
  };

  return (
    <div className="relative space-y-4" data-testid="documents-tab">
      <ConfirmDialog
        open={confirming}
        title="Create 2 new Google Docs?"
        description={`This writes a resume and a cover letter for ${job.company} as 2 new Docs in ${where} (set in Settings → Connections; Docs never go to the top of My Drive). Your existing Docs are not changed.`}
        confirmLabel="Create Docs"
        onConfirm={run}
        onCancel={() => setConfirming(false)}
      />
      {newId ? <Confetti key={newId} /> : null}

      <PaperSheet className="space-y-4 p-4">
        <div>
          <h3 className="text-sm font-medium">Tailor Resume &amp; Cover Letter</h3>
          <p className="text-xs text-[var(--wp-muted)]">
            Strictly grounded in <code className="font-mono-meta">profile/</code> &amp; synced
            project docs.
          </p>
        </div>

        <OneOffInstructions value={instructions} onChange={setInstructions} />
        <StandingInstructions />

        <div className="space-y-1.5">
          <div className="text-xs font-medium">AI tier</div>
          <SegmentedControl
            ariaLabel="AI tier"
            fullWidth
            value={tier}
            onValueChange={setTier}
            options={TAILOR_TIERS}
          />
          <p className="text-xs text-[var(--wp-muted)]">
            Deep writes the most carefully and uses the most quota.
          </p>
        </div>

        <Button
          variant="primary"
          className="w-full"
          disabled={generating || charCount(instructions) > MAX_INSTRUCTION_CHARS}
          onClick={askToConfirm}
        >
          <FileText className="h-4 w-4" />
          <span>
            {generating
              ? 'Generating Docs…'
              : hasDocs
                ? 'Regenerate Docs'
                : 'Tailor to Google Docs'}
          </span>
        </Button>
        <p role="status" className="text-xs text-[var(--wp-muted)]">
          {generating
            ? 'Writing your resume and cover letter. This can take a few minutes.'
            : 'Each run creates two new Google Docs. Earlier Docs are never changed.'}
        </p>

        {generate.isError ? (
          <p
            role="alert"
            className="break-words rounded-[10px] bg-[var(--wp-bad-soft)] px-3 py-2 text-xs text-[var(--wp-bad)]"
          >
            {describeGenerateError(generate.error)}
          </p>
        ) : null}
      </PaperSheet>

      {versionsQuery.isLoading ? (
        <Skeleton className="h-20 w-full rounded-[16px]" />
      ) : versionsQuery.isError && !versionsQuery.data ? (
        <PaperSheet className="space-y-2 p-4">
          <Notice tone="warning">Could not load versions: {versionsQuery.error.message}</Notice>
          <Button size="sm" onClick={() => void versionsQuery.refetch()}>
            Try again
          </Button>
        </PaperSheet>
      ) : selected ? (
        <>
          <VersionList versions={versions} selectedId={selected.id} onSelect={setPickedId} />
          <VersionPanel
            key={selected.id}
            jobId={job.id}
            version={selected}
            onReuse={(text) => {
              setInstructions(text);
              showToast({ message: 'Instructions copied to the box above' });
            }}
          />
        </>
      ) : (
        <PaperSheet className="p-4">
          <p className="text-sm text-[var(--wp-muted)]">
            Not yet tailored. Your drafts will appear here to preview, with the evidence from your
            profile behind them.
          </p>
        </PaperSheet>
      )}

      <LeftoverDocs jobId={job.id} docs={versionsQuery.data?.leftovers ?? []} />
    </div>
  );
}
