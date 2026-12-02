import { useState } from 'react';
import { describeAiError } from '@/api/client';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Input,
  Notice,
} from '@/components/ui';
import { useCreateProjectDocMutation, useDeleteProjectDocMutation } from './api';
import { slugifyProjectTitle } from './format';

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;

export function NewProjectDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (key: string) => void;
}) {
  const createMutation = useCreateProjectDocMutation();
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);

  const reset = () => {
    setTitle('');
    setSlug('');
    setSlugTouched(false);
    createMutation.reset();
  };

  const validSlug = SLUG_RE.test(slug);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validSlug || createMutation.isPending) return;
    createMutation.mutate(
      {
        slug,
        title: title.trim() || undefined,
      },
      {
        onSuccess: (doc) => {
          reset();
          onCreated(doc.key);
          onClose();
        },
      },
    );
  };

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next && !createMutation.isPending) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogTitle className="text-sm font-medium">New project document</DialogTitle>
        <DialogDescription className="mt-1 text-xs text-secondary">
          Creates a Markdown note under <code className="font-mono-meta">profile/projects/</code>{' '}
          used for AI scoring, evaluation, and tailored resumes.
        </DialogDescription>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="space-y-1">
            <label htmlFor="new-project-title" className="text-xs font-medium text-secondary">
              Project title
            </label>
            <Input
              id="new-project-title"
              autoFocus
              value={title}
              placeholder="Telemetry Ingestion Pipeline"
              onChange={(e) => {
                const nextTitle = e.target.value;
                setTitle(nextTitle);
                if (!slugTouched) {
                  setSlug(slugifyProjectTitle(nextTitle));
                }
              }}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="new-project-slug" className="text-xs font-medium text-secondary">
              File slug
            </label>
            <Input
              id="new-project-slug"
              value={slug}
              placeholder="telemetry-pipeline"
              className="font-mono-meta"
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
            />
            <p className="font-mono-meta text-xs text-muted">
              profile/projects/{slug || '<slug>'}.md
            </p>
          </div>
          {createMutation.isError ? (
            <Notice tone="danger">{describeAiError(createMutation.error)}</Notice>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={createMutation.isPending}
              onClick={() => {
                reset();
                onClose();
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!validSlug || createMutation.isPending}
            >
              {createMutation.isPending ? 'Creating…' : 'Create project doc'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </DialogRoot>
  );
}

export function DeleteProjectDialog({
  slug,
  title,
  onClose,
  onDeleted,
}: {
  slug: string | null;
  title: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const deleteMutation = useDeleteProjectDocMutation();

  return (
    <DialogRoot
      open={slug !== null}
      onOpenChange={(next) => {
        if (!next && !deleteMutation.isPending) onClose();
      }}
    >
      <DialogContent>
        <DialogTitle className="text-sm font-medium">Delete project document?</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-secondary">
          Removes <code className="font-mono-meta">profile/projects/{slug}.md</code> ({title}) and
          its cached digest from disk and SQLite. This cannot be undone.
        </DialogDescription>
        {deleteMutation.isError ? (
          <div className="mt-3">
            <Notice tone="danger">{describeAiError(deleteMutation.error)}</Notice>
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={deleteMutation.isPending}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={deleteMutation.isPending || !slug}
            onClick={() => {
              if (!slug) return;
              deleteMutation.mutate(slug, {
                onSuccess: () => {
                  onDeleted();
                  onClose();
                },
              });
            }}
          >
            {deleteMutation.isPending ? 'Deleting…' : 'Delete file'}
          </Button>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}
