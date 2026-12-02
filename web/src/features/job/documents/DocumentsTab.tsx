import { FilePlus2, FileText } from 'lucide-react';
import { useState } from 'react';
import { describeTailorError } from '@/api/client';
import { ApiError } from '@/api/core';
import type { JobDetail } from '@/api/types';
import { Button, Confetti, Notice, PaperSheet, Skeleton, useToast } from '@/components/ui';
import { OneOffInstructions, StandingInstructions } from './InstructionFields';
import { VersionList } from './VersionList';
import { VersionPanel } from './VersionPanel';
import {
  MAX_INSTRUCTION_CHARS,
  charCount,
  useCreateManualVersionMutation,
  useGenerateVersionMutation,
  useTailorVersionsQuery,
} from './api';

function describeGenerateError(err: Error): string {
  if (err instanceof ApiError && err.code === 'NETWORK_ERROR') {
    return 'Lost the connection. If generation started, it continues locally and appears in versions.';
  }
  return describeTailorError(err);
}

export function DocumentsTab({ job }: { job: JobDetail }) {
  const generate = useGenerateVersionMutation(job.id);
  const createManual = useCreateManualVersionMutation(job.id);
  const connectionLost =
    generate.error instanceof ApiError && generate.error.code === 'NETWORK_ERROR';
  const versionsQuery = useTailorVersionsQuery(job.id, connectionLost);
  const generating = generate.isPending || Boolean(versionsQuery.data?.generating);
  const { showToast } = useToast();
  const [instructions, setInstructions] = useState('');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [newId, setNewId] = useState<string | null>(null);

  const versions = versionsQuery.data?.versions ?? [];
  const selected = versions.find((v) => v.id === pickedId) ?? versions[0] ?? null;

  const runTailor = () => {
    generate.mutate(
      { instructions },
      {
        onSuccess: (res) => {
          setPickedId(res.tailor_run_id);
          setNewId(res.tailor_run_id);
          showToast({
            tone: res.grounding_flags.length > 0 ? 'warning' : 'success',
            message:
              res.grounding_flags.length > 0
                ? 'Draft saved with grounding notes to review below.'
                : `Tailored resume & cover letter ready for ${job.company}`,
          });
        },
      },
    );
  };

  const runManual = (seedFromProfile: boolean) => {
    createManual.mutate(
      { seed_from_profile: seedFromProfile },
      {
        onSuccess: (created) => {
          setPickedId(created.id);
          showToast({
            tone: 'success',
            message: seedFromProfile ? 'Created version seeded from profile' : 'Created blank version',
          });
        },
      },
    );
  };

  return (
    <div className="relative space-y-4" data-testid="documents-tab">
      {newId ? <Confetti key={newId} /> : null}

      <PaperSheet className="space-y-4 p-4">
        <div>
          <h3 className="text-sm font-medium">Tailor Resume &amp; Cover Letter</h3>
          <p className="text-xs text-muted">
            Written by your local model from your facts in <code className="font-mono-meta">profile/</code>{' '}
            and project notes, or drafted manually directly in the live editor.
          </p>
        </div>

        <OneOffInstructions value={instructions} onChange={setInstructions} />
        <StandingInstructions />

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="primary"
            className="flex-1"
            disabled={generating || charCount(instructions) > MAX_INSTRUCTION_CHARS}
            onClick={runTailor}
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>
              {generating
                ? 'Generating drafts…'
                : versions.length > 0
                  ? 'Generate new AI version'
                  : 'Tailor with AI'}
            </span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={createManual.isPending}
            onClick={() => runManual(false)}
          >
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            <span>New blank version</span>
          </Button>
          <Button
            type="button"
            variant="tonal"
            disabled={createManual.isPending}
            onClick={() => runManual(true)}
          >
            <span>Draft from profile</span>
          </Button>
        </div>

        <p role="status" className="text-xs text-muted">
          {generating
            ? 'Writing your resume and cover letter locally. This can take a moment.'
            : 'Every version stays editable here with automatic draft saving, revert to AI draft, and PDF print export.'}
        </p>

        {generate.isError ? (
          <p
            role="alert"
            className="break-words rounded-md bg-bad-soft px-3 py-2 text-xs text-bad"
          >
            {describeGenerateError(generate.error)}
          </p>
        ) : null}
        {createManual.isError ? (
          <Notice tone="danger">{describeTailorError(createManual.error)}</Notice>
        ) : null}
      </PaperSheet>

      {versionsQuery.isLoading ? (
        <Skeleton className="h-20 w-full rounded-lg" />
      ) : versionsQuery.isError && !versionsQuery.data ? (
        <PaperSheet className="space-y-2 p-4">
          <Notice tone="warning">Could not load versions: {versionsQuery.error.message}</Notice>
          <Button type="button" size="sm" onClick={() => void versionsQuery.refetch()}>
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
            onSelectVersion={setPickedId}
          />
        </>
      ) : (
        <PaperSheet className="p-4">
          <p className="text-sm text-muted">
            No versions yet. Tailor with local AI or start a blank version to edit and print cleanly.
          </p>
        </PaperSheet>
      )}
    </div>
  );
}
