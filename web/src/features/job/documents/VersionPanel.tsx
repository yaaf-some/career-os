import { Copy, Files, FileDown, Pencil, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { describeAiError } from '@/api/client';
import {
  Badge,
  Button,
  Input,
  Notice,
  PaperSheet,
  RichTextEditor,
  SegmentedControl,
  Skeleton,
  SourceLine,
  usePrintDocument,
  useToast,
} from '@/components/ui';
import { ConfirmDialog } from '@/features/jobs/ConfirmDialog';
import { ReviewCard } from './ReviewCard';
import {
  MAX_LABEL_CHARS,
  formatWhen,
  useCreateManualVersionMutation,
  useDeleteVersionMutation,
  useRenameVersionMutation,
  useTailorVersionQuery,
  useUpdateTailorVersionMutation,
  versionName,
  type TailorVersion,
  type TailorVersionDetail,
} from './api';

type ActiveDocTab = 'resume' | 'cover';

const AUTO_SAVE_DELAY_MS = 900;

function RenameForm({ jobId, version }: { jobId: string; version: TailorVersion }) {
  const rename = useRenameVersionMutation(jobId);
  const [draft, setDraft] = useState<string | null>(null);

  if (draft === null) {
    return (
      <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(version.label ?? '')}>
        <Pencil className="h-4 w-4" aria-hidden="true" />
        <span>{version.label ? 'Rename' : 'Name version'}</span>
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
        <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function LiveDocEditorCard({
  jobId,
  detail,
}: {
  jobId: string;
  detail: TailorVersionDetail;
}) {
  const update = useUpdateTailorVersionMutation(jobId);
  const { printDocument, printPortal } = usePrintDocument();
  const { showToast } = useToast();

  const [tab, setTab] = useState<ActiveDocTab>('resume');
  const [resumeDraft, setResumeDraft] = useState(detail.resume_markdown);
  const [coverDraft, setCoverDraft] = useState(detail.cover_letter_markdown);
  const [editorResetNonce, setEditorResetNonce] = useState(0);
  const debounceRef = useRef<number | null>(null);

  // Sync only when switching versions cleanly; avoid disrupting cursor while auto-saving.
  useEffect(() => {
    setResumeDraft(detail.resume_markdown);
    setCoverDraft(detail.cover_letter_markdown);
    setEditorResetNonce((n) => n + 1);
  }, [detail.id]);

  const resumeDirty = resumeDraft !== detail.resume_markdown;
  const coverDirty = coverDraft !== detail.cover_letter_markdown;
  const dirty = resumeDirty || coverDirty;

  const activeDraft = tab === 'resume' ? resumeDraft : coverDraft;
  const activeTitle = tab === 'resume' ? detail.resume_title : detail.cover_letter_title;
  const activeEdited = tab === 'resume' ? detail.has_resume_edits : detail.has_cover_letter_edits;
  const isManual = detail.provider === 'manual';

  const flushSave = (nextResume = resumeDraft, nextCover = coverDraft) => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const payload: Parameters<typeof update.mutate>[0] = { runId: detail.id };
    let changed = false;
    if (nextResume !== detail.resume_markdown) {
      payload.edited_resume_md = nextResume;
      changed = true;
    }
    if (nextCover !== detail.cover_letter_markdown) {
      payload.edited_cover_letter_md = nextCover;
      changed = true;
    }
    if (!changed) return;
    update.mutate(payload);
  };

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, []);

  const scheduleAutoSave = (nextResume: string, nextCover: string) => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      const payload: Parameters<typeof update.mutate>[0] = { runId: detail.id };
      let changed = false;
      if (nextResume !== detail.resume_markdown) {
        payload.edited_resume_md = nextResume;
        changed = true;
      }
      if (nextCover !== detail.cover_letter_markdown) {
        payload.edited_cover_letter_md = nextCover;
        changed = true;
      }
      if (changed) update.mutate(payload);
    }, AUTO_SAVE_DELAY_MS);
  };

  const handleDocChange = (nextMd: string) => {
    if (tab === 'resume') {
      setResumeDraft(nextMd);
      scheduleAutoSave(nextMd, coverDraft);
    } else {
      setCoverDraft(nextMd);
      scheduleAutoSave(resumeDraft, nextMd);
    }
  };

  const handleRevert = () => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const revertPayload =
      tab === 'resume'
        ? { runId: detail.id, revert_resume: true }
        : { runId: detail.id, revert_cover_letter: true };
    update.mutate(revertPayload, {
      onSuccess: (updated) => {
        if (tab === 'resume') {
          setResumeDraft(updated.resume_markdown);
        } else {
          setCoverDraft(updated.cover_letter_markdown);
        }
        setEditorResetNonce((n) => n + 1);
        showToast({
          tone: 'success',
          message: `Reverted ${tab === 'resume' ? 'resume' : 'cover letter'} to original AI draft`,
        });
      },
    });
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(activeDraft);
      showToast({
        tone: 'success',
        message: `${tab === 'resume' ? 'Resume' : 'Cover letter'} Markdown copied`,
      });
    } catch {
      showToast({ tone: 'danger', message: 'Clipboard access was blocked by the browser.' });
    }
  };

  return (
    <PaperSheet
      className="space-y-4 p-4"
      data-testid="doc-preview"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          flushSave();
        }
      }}
    >
      {printPortal}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          ariaLabel="Document type"
          value={tab}
          onValueChange={(next) => setTab(next)}
          options={[
            { value: 'resume', label: 'Resume' },
            { value: 'cover', label: 'Cover letter' },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          {!isManual ? (
            <Badge variant={activeEdited || dirty ? 'success' : 'neutral'}>
              {activeEdited || dirty ? 'Edited' : 'AI draft'}
            </Badge>
          ) : (
            <Badge variant="neutral">Manual draft</Badge>
          )}
          {update.isPending ? (
            <Badge variant="neutral">Saving…</Badge>
          ) : dirty ? (
            <Badge variant="warning">Unsaved</Badge>
          ) : (
            <Badge variant="success">Saved</Badge>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs font-medium text-secondary">
          {activeTitle}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {dirty ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={update.isPending}
              onClick={() => flushSave()}
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>Save</span>
            </Button>
          ) : null}
          {!isManual && (activeEdited || dirty) ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={update.isPending}
              onClick={handleRevert}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Revert to AI draft</span>
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="tonal" onClick={() => void handleCopyMarkdown()}>
            <Copy className="h-4 w-4" aria-hidden="true" />
            <span>Copy Markdown</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="tonal"
            onClick={() => printDocument(activeTitle, activeDraft)}
          >
            <FileDown className="h-4 w-4" aria-hidden="true" />
            <span>Print / Save PDF</span>
          </Button>
        </div>
      </div>

      {update.isError ? (
        <Notice tone="danger">Could not save changes: {describeAiError(update.error)}</Notice>
      ) : null}

      <RichTextEditor
        key={`${detail.id}-${tab}-${editorResetNonce}`}
        value={activeDraft}
        onChange={handleDocChange}
        ariaLabel={tab === 'resume' ? 'Tailored resume' : 'Tailored cover letter'}
        placeholder={`Write ${tab === 'resume' ? 'resume' : 'cover letter'} in Markdown or rich text…`}
      />
    </PaperSheet>
  );
}

/** Selected version metadata, live editor, print export, grounding warnings, and cited evidence. */
export function VersionPanel({
  jobId,
  version,
  onReuse,
  onSelectVersion,
}: {
  jobId: string;
  version: TailorVersion;
  onReuse: (instructions: string) => void;
  onSelectVersion: (id: string | null) => void;
}) {
  const detail = useTailorVersionQuery(jobId, version.id);
  const duplicate = useCreateManualVersionMutation(jobId);
  const remove = useDeleteVersionMutation(jobId);
  const { showToast } = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isManual = version.provider === 'manual';

  return (
    <div className="space-y-4" data-testid="version-panel">
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${versionName(version)}?`}
        description="Removes this resume and cover letter version permanently from Career OS."
        confirmLabel={remove.isPending ? 'Deleting…' : 'Delete version'}
        onConfirm={() => {
          remove.mutate(version.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              onSelectVersion(null);
              showToast({ message: `Deleted ${versionName(version)}` });
            },
          });
        }}
        onCancel={() => setConfirmDelete(false)}
      />

      <PaperSheet className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="break-words text-sm font-medium">{versionName(version)}</h3>
            <p className="text-xs text-muted">
              {formatWhen(version.updated_at ?? version.created_at)} ·{' '}
              {isManual ? 'Manual version' : `${version.provider} ${version.model}`}
              {version.prompt_version ? ` · ${version.prompt_version}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <RenameForm jobId={jobId} version={version} />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={duplicate.isPending}
              onClick={() =>
                duplicate.mutate(
                  {
                    source_run_id: version.id,
                    label: `${versionName(version)} copy`,
                  },
                  {
                    onSuccess: (created) => {
                      onSelectVersion(created.id);
                      showToast({ tone: 'success', message: 'Created editable duplicate version' });
                    },
                  },
                )
              }
            >
              <Files className="h-4 w-4" aria-hidden="true" />
              <span>Duplicate</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={remove.isPending}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Delete</span>
            </Button>
          </div>
        </div>

        {version.instructions || version.standing_instructions ? (
          <div className="space-y-2 rounded-lg bg-raised p-3 text-xs">
            {version.instructions ? (
              <div>
                <div className="font-medium text-secondary">Asked for this version</div>
                <p className="mt-1 whitespace-pre-wrap break-words">{version.instructions}</p>
              </div>
            ) : null}
            {version.standing_instructions ? (
              <div>
                <div className="font-medium text-secondary">Standing instructions at the time</div>
                <p className="mt-1 whitespace-pre-wrap break-words">
                  {version.standing_instructions}
                </p>
              </div>
            ) : null}
            {version.instructions ? (
              <Button type="button" size="sm" onClick={() => onReuse(version.instructions ?? '')}>
                Reuse these instructions
              </Button>
            ) : null}
          </div>
        ) : null}
      </PaperSheet>

      <ReviewCard version={version} />

      {detail.data ? (
        <>
          <LiveDocEditorCard jobId={jobId} detail={detail.data} />

          {detail.data.grounded_bullets.length > 0 ? (
            <PaperSheet className="space-y-2 p-4">
              <div className="text-xs font-medium text-muted">Facts cited</div>
              <div className="divide-y divide-hairline">
                {detail.data.grounded_bullets.map((b) => (
                  <div key={b.id} className="py-3 text-sm">
                    <SourceLine source={`${b.source_file} → ${b.section}`} />
                    <p className="mt-1 break-words font-medium text-primary">{b.text}</p>
                    {b.relevance_note ? (
                      <p className="mt-1 text-xs text-secondary">{b.relevance_note}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </PaperSheet>
          ) : null}
        </>
      ) : detail.isError ? (
        <PaperSheet className="space-y-2 p-4">
          <p className="text-sm text-bad">Could not load this version: {detail.error.message}</p>
          <Button type="button" size="sm" onClick={() => void detail.refetch()}>
            Try again
          </Button>
        </PaperSheet>
      ) : (
        <Skeleton className="h-48 w-full rounded-lg" />
      )}
    </div>
  );
}
