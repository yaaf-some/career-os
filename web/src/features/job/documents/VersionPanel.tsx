import { ExternalLink, FileText, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Button, Input, Notice, PaperSheet, SegmentedControl, Skeleton } from '@/components/ui';
import { UntrustedMarkdown } from '@/lib/untrusted/UntrustedMarkdown';
import {
  MAX_LABEL_CHARS,
  formatWhen,
  useRenameVersionMutation,
  useTailorVersionQuery,
  versionName,
  type TailorVersion,
} from './api';

type PreviewDoc = 'resume' | 'cover';

/** Longer previews start folded so the rest of the page stays within reach. */
const FOLD_AFTER_CHARS = 900;

function DocLink({ href, label, tone }: { href: string; label: string; tone: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="tap-control inline-flex min-h-control-sm items-center gap-2 rounded-lg border border-hairline bg-raised px-3 py-2 text-sm font-medium hover:opacity-90"
    >
      <FileText className={`h-4 w-4 shrink-0 ${tone}`} />
      <span className="min-w-0 flex-1">{label}</span>
      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted" />
    </a>
  );
}

function RenameForm({ jobId, version }: { jobId: string; version: TailorVersion }) {
  const rename = useRenameVersionMutation(jobId);
  const [draft, setDraft] = useState<string | null>(null);

  if (draft === null) {
    return (
      <Button size="sm" variant="ghost" onClick={() => setDraft(version.label ?? '')}>
        <Pencil className="h-3.5 w-3.5" />
        <span>{version.label ? 'Rename' : 'Name this version'}</span>
      </Button>
    );
  }
  return (
    <form
      className="w-full space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        rename.mutate({ runId: version.id, label: draft }, { onSuccess: () => setDraft(null) });
      }}
    >
      <Input
        aria-label="Version name"
        autoFocus
        maxLength={MAX_LABEL_CHARS}
        value={draft}
        placeholder={`Version ${version.number}`}
        onChange={(e) => setDraft(e.target.value)}
      />
      {rename.isError ? <Notice tone="danger">Not saved: {rename.error.message}</Notice> : null}
      <div className="flex gap-2">
        <Button size="sm" variant="primary" type="submit" disabled={rename.isPending}>
          {rename.isPending ? 'Saving…' : 'Save name'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Preview({ resume, cover }: { resume: string; cover: string }) {
  const [shown, setShown] = useState<PreviewDoc>('resume');
  const [open, setOpen] = useState(false);
  const text = shown === 'resume' ? resume : cover;
  const folds = text.length > FOLD_AFTER_CHARS;

  return (
    <div className="space-y-3">
      <SegmentedControl
        ariaLabel="Preview"
        fullWidth
        value={shown}
        onValueChange={(next) => {
          setShown(next);
          setOpen(false);
        }}
        options={[
          { value: 'resume', label: 'Resume' },
          { value: 'cover', label: 'Cover letter' },
        ]}
      />
      <Notice tone="warning">
        This is the text Career OS generated. Edits you make in Google Docs are not shown here.
        Check it before you send it.
      </Notice>
      <div
        data-testid="doc-preview"
        className="rounded-lg border border-hairline bg-canvas p-4"
      >
        <div
          className={folds && !open ? 'max-h-80 overflow-hidden' : undefined}
          style={
            folds && !open
              ? { maskImage: 'linear-gradient(to bottom, black 75%, transparent)' }
              : undefined
          }
        >
          <UntrustedMarkdown source={text} />
        </div>
      </div>
      {folds ? (
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show all of it'}
        </Button>
      ) : null}
    </div>
  );
}

/** One version: its Docs, what it was asked to do, the text and the evidence. */
export function VersionPanel({
  jobId,
  version,
  onReuse,
}: {
  jobId: string;
  version: TailorVersion;
  onReuse: (instructions: string) => void;
}) {
  const detail = useTailorVersionQuery(jobId, version.id);

  return (
    <div className="space-y-4" data-testid="version-panel">
      <PaperSheet className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-serif-title break-words text-lg">{versionName(version)}</h3>
            <p className="text-xs text-muted">
              {formatWhen(version.created_at)} · {version.tier} · {version.provider}{' '}
              {version.model}
            </p>
          </div>
          <RenameForm jobId={jobId} version={version} />
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <DocLink
            href={version.resume_doc_url}
            label="Open Tailored Resume Doc"
            tone="text-accent-strong"
          />
          <DocLink
            href={version.cover_letter_doc_url}
            label="Open Tailored Cover Letter Doc"
            tone="text-good"
          />
        </div>

        {version.instructions || version.standing_instructions ? (
          <div className="space-y-2 rounded-lg bg-accent-soft p-3 text-xs">
            {version.instructions ? (
              <div>
                <div className="font-medium text-accent-strong">Asked for this version</div>
                <p className="mt-1 whitespace-pre-wrap break-words">{version.instructions}</p>
              </div>
            ) : null}
            {version.standing_instructions ? (
              <div>
                <div className="font-medium text-accent-strong">
                  Standing instructions at the time
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words">
                  {version.standing_instructions}
                </p>
              </div>
            ) : null}
            {version.instructions ? (
              <Button size="sm" onClick={() => onReuse(version.instructions ?? '')}>
                Reuse these instructions
              </Button>
            ) : null}
          </div>
        ) : null}
      </PaperSheet>

      {detail.data ? (
        <>
          <PaperSheet className="p-4">
            <Preview resume={detail.data.resume_markdown} cover={detail.data.cover_letter_markdown} />
          </PaperSheet>

          <PaperSheet className="space-y-2 p-4">
            <div className="text-xs font-medium text-muted">Grounded Evidence</div>
            <div className="divide-y divide-hairline">
              {detail.data.grounded_bullets.map((b) => (
                <div key={b.id} className="py-3 text-sm">
                  <div className="break-words text-xs text-muted">
                    {b.source_file} → {b.section}
                  </div>
                  <p className="mt-1 break-words font-medium text-primary">{b.text}</p>
                  <p className="mt-1 text-xs text-secondary">{b.relevance_note}</p>
                </div>
              ))}
            </div>
          </PaperSheet>
        </>
      ) : detail.isError ? (
        <PaperSheet className="space-y-2 p-4">
          <p className="text-sm text-bad">
            Could not load this version: {detail.error.message}
          </p>
          <Button size="sm" onClick={() => void detail.refetch()}>
            Try again
          </Button>
        </PaperSheet>
      ) : (
        <Skeleton className="h-48 w-full rounded-lg" />
      )}
    </div>
  );
}
