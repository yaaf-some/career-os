import { Copy, FileDown, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { describeAiError } from '@/api/client';
import {
  Badge,
  Button,
  Notice,
  PaperSheet,
  RichTextEditor,
  Select,
  usePrintDocument,
  useToast,
  type BadgeVariant,
} from '@/components/ui';
import {
  DocConflictError,
  useDigestProjectDocMutation,
  useDismissLegacyDocMutation,
  useSaveProfileDocMutation,
  type DocConflictPayload,
  type EditableStatus,
  type ProfileDocItem,
} from './api';
import { formatWhen } from './format';

export function docLabel(doc: Pick<ProfileDocItem, 'key' | 'title' | 'filename'>): string {
  switch (doc.key) {
    case 'identity':
      return 'Identity';
    case 'experience':
      return 'Experience';
    case 'psych-and-vibe':
      return 'Communication & Style';
    default:
      return doc.title || doc.filename.replace(/\.md$/, '');
  }
}

export function statusLabel(status: string): string {
  if (status === 'tbd') return 'TBD';
  if (status === 'unspecified') return 'No status';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function statusVariant(status: string): BadgeVariant {
  if (status === 'verified') return 'success';
  if (status === 'draft') return 'warning';
  if (status === 'tbd') return 'danger';
  return 'neutral';
}

const STATUS_OPTIONS: { value: EditableStatus; label: string }[] = [
  { value: 'verified', label: 'Verified' },
  { value: 'draft', label: 'Draft' },
  { value: 'tbd', label: 'TBD (leave out)' },
];

export function DocumentCard({
  doc,
  onDeleteProject,
}: {
  doc: ProfileDocItem;
  onDeleteProject?: (slug: string, title: string) => void;
}) {
  const saveMutation = useSaveProfileDocMutation();
  const digestMutation = useDigestProjectDocMutation();
  const dismissLegacyMutation = useDismissLegacyDocMutation();
  const { printDocument, printPortal } = usePrintDocument();
  const { showToast } = useToast();

  const [draftBody, setDraftBody] = useState(doc.body_markdown);
  const [draftStatus, setDraftStatus] = useState(doc.status);
  const [baseHash, setBaseHash] = useState(doc.content_sha256);
  const [conflict, setConflict] = useState<DocConflictPayload | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Sync state when switching documents cleanly or after server save succeeds.
  useEffect(() => {
    setDraftBody(doc.body_markdown);
    setDraftStatus(doc.status);
    setBaseHash(doc.content_sha256);
    setConflict(null);
    setReloadNonce((n) => n + 1);
  }, [doc.key, doc.content_sha256, doc.body_markdown, doc.status]);

  const label = docLabel(doc);
  const dirty = draftBody !== doc.body_markdown || draftStatus !== doc.status;
  const writable = doc.docs_writable && doc.editable;

  const handleSave = (overrideHash?: string) => {
    if (!writable || saveMutation.isPending) return;
    const expectedHash = overrideHash ?? (baseHash || undefined);
    saveMutation.mutate(
      {
        key: doc.key,
        body_markdown: draftBody,
        status: draftStatus === 'unspecified' ? undefined : draftStatus,
        expected_hash: expectedHash,
      },
      {
        onSuccess: (updated) => {
          setConflict(null);
          setBaseHash(updated.content_sha256);
          setDraftBody(updated.body_markdown);
          setDraftStatus(updated.status);
          showToast({ tone: 'success', message: `${label} saved to disk` });
        },
        onError: (err) => {
          if (err instanceof DocConflictError) {
            setConflict(err.conflict);
          }
        },
      },
    );
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(draftBody);
      showToast({ tone: 'success', message: `${label} Markdown copied` });
    } catch {
      showToast({ tone: 'danger', message: 'Clipboard access was blocked by the browser.' });
    }
  };

  const handleReloadDisk = () => {
    if (!conflict) return;
    setDraftBody(conflict.body_markdown);
    setBaseHash(conflict.current_hash);
    setConflict(null);
    setReloadNonce((n) => n + 1);
    showToast({ message: `Reloaded ${doc.path} from disk` });
  };

  const handleUseLegacyDraft = () => {
    if (!doc.legacy_sqlite_override) return;
    setDraftBody(doc.legacy_sqlite_override.markdown);
    setReloadNonce((n) => n + 1);
    showToast({
      message: writable
        ? 'Loaded SQLite draft into editor — review and Save to write to disk'
        : 'Loaded SQLite draft into editor preview',
    });
  };

  const selectValue: EditableStatus | 'unspecified' =
    draftStatus === 'verified' || draftStatus === 'draft' || draftStatus === 'tbd'
      ? draftStatus
      : 'unspecified';

  const statusOptions =
    selectValue === 'unspecified'
      ? [{ value: 'unspecified', label: 'No status' }, ...STATUS_OPTIONS]
      : STATUS_OPTIONS;

  const saveError =
    saveMutation.error && !(saveMutation.error instanceof DocConflictError)
      ? saveMutation.error
      : null;

  return (
    <PaperSheet
      className="space-y-4 p-4"
      data-testid={`profile-doc-${doc.key}`}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          if (dirty && writable) {
            handleSave();
          }
        }
      }}
    >
      {printPortal}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-medium text-primary">{label}</h3>
            <Badge variant={statusVariant(draftStatus)}>{statusLabel(draftStatus)}</Badge>
            {doc.tbd_count > 0 ? (
              <Badge variant="warning">
                {doc.tbd_count} {doc.tbd_count === 1 ? 'TBD item' : 'TBD items'}
              </Badge>
            ) : null}
            {!doc.exists_on_disk ? <Badge variant="neutral">Not created yet</Badge> : null}
            {dirty ? (
              <Badge variant="warning">Unsaved changes</Badge>
            ) : saveMutation.isPending ? (
              <Badge variant="neutral">Saving…</Badge>
            ) : doc.exists_on_disk ? (
              <Badge variant="success">Saved</Badge>
            ) : null}
          </div>
          <p className="font-mono-meta text-xs break-all text-muted">
            {doc.path}
            {doc.updated_at ? ` · Updated ${formatWhen(doc.updated_at)}` : ''}
          </p>
          {doc.never_in_resumes ? (
            <p className="text-xs text-muted">
              Used for evaluation fit and cover letter tone; never copied into resumes.
            </p>
          ) : null}
          {draftStatus === 'tbd' ? (
            <p className="text-xs text-warn">
              Marked TBD: excluded from scoring, evaluations, and tailoring until status changes.
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {writable ? (
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={!dirty || saveMutation.isPending}
              onClick={() => handleSave()}
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>{saveMutation.isPending ? 'Saving…' : 'Save'}</span>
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
            onClick={() => printDocument(label, draftBody)}
          >
            <FileDown className="h-4 w-4" aria-hidden="true" />
            <span>Print / Save PDF</span>
          </Button>
          {doc.slug ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!doc.exists_on_disk || digestMutation.isPending}
              onClick={() =>
                doc.slug &&
                digestMutation.mutate(doc.slug, {
                  onSuccess: () =>
                    showToast({ tone: 'success', message: `Refreshed digest for ${label}` }),
                })
              }
            >
              <RefreshCw
                className={digestMutation.isPending ? 'h-4 w-4 motion-safe:animate-spin' : 'h-4 w-4'}
                aria-hidden="true"
              />
              <span>Refresh digest</span>
            </Button>
          ) : null}
          {doc.slug && onDeleteProject ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!doc.docs_writable || !doc.exists_on_disk}
              onClick={() => doc.slug && onDeleteProject(doc.slug, label)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Delete</span>
            </Button>
          ) : null}
        </div>
      </div>

      {!doc.docs_writable ? (
        <Notice tone="warning">
          <div className="space-y-1" data-testid="docs-readonly-banner">
            <p className="font-medium">Read-only profile directory on disk</p>
            <p className="text-xs">
              {doc.docs_writable_reason ??
                'Ensure the host profile directory is mounted writable (not :ro) and writable by UID 65532.'}
            </p>
          </div>
        </Notice>
      ) : null}

      {doc.legacy_sqlite_override ? (
        <Notice tone="warning">
          <div className="space-y-2" data-testid="legacy-sqlite-banner">
            <p className="text-xs">
              A pre-migration SQLite draft from{' '}
              <span className="font-mono-meta">profile_docs</span> differs from this disk file (last
              updated {formatWhen(doc.legacy_sqlite_override.synced_at)}).
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="tonal" onClick={handleUseLegacyDraft}>
                Copy SQLite draft to file
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={dismissLegacyMutation.isPending}
                onClick={() =>
                  dismissLegacyMutation.mutate(doc.key, {
                    onSuccess: () =>
                      showToast({ message: `Dismissed legacy SQLite draft for ${label}` }),
                  })
                }
              >
                {dismissLegacyMutation.isPending ? 'Discarding…' : 'Discard SQLite draft'}
              </Button>
            </div>
          </div>
        </Notice>
      ) : null}

      {conflict ? (
        <Notice tone="danger">
          <div className="space-y-2" data-testid="doc-conflict-banner">
            <p className="font-medium">
              {conflict.error}{' '}
              {conflict.updated_at ? `(${formatWhen(conflict.updated_at)})` : ''}
            </p>
            <p className="text-xs">
              Another tool or tab modified <span className="font-mono-meta">{doc.path}</span> since
              you loaded it. Choose whether to reload the disk version or overwrite it with your
              current edits.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="tonal" onClick={handleReloadDisk}>
                Reload disk
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={saveMutation.isPending}
                onClick={() => handleSave(conflict.current_hash)}
              >
                Overwrite disk
              </Button>
            </div>
          </div>
        </Notice>
      ) : null}

      {saveError ? <Notice tone="danger">{describeAiError(saveError)}</Notice> : null}
      {digestMutation.isError ? (
        <Notice tone="danger">{describeAiError(digestMutation.error)}</Notice>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <div className="w-48">
          <Select
            ariaLabel={`${label} status`}
            value={selectValue}
            onValueChange={(next) => {
              if (next) setDraftStatus(next);
            }}
            disabled={!writable}
            options={statusOptions}
          />
        </div>
        {doc.frontmatter_yaml ? (
          <span className="font-mono-meta text-xs text-muted">
            Frontmatter YAML preserved automatically on save
          </span>
        ) : null}
      </div>

      <RichTextEditor
        key={`${doc.key}-${reloadNonce}`}
        value={draftBody}
        onChange={setDraftBody}
        readOnly={!writable || saveMutation.isPending}
        ariaLabel={label}
        placeholder={`Write ${label} notes in Markdown or rich text…`}
      />
    </PaperSheet>
  );
}
