import { useEffect, useState, type FormEvent } from 'react';
import { formatMatchScore } from '@/api/jobs';
import { useQuickAddJobMutation } from '@/api/queries';
import { describeAiError } from '@/api/client';
import {
  Button,
  Input,
  Notice,
  Sheet,
  SheetClose,
  SheetDescription,
  SheetTitle,
  Textarea,
  useToast,
} from '@/components/ui';

/** The server's limit, counted in characters rather than UTF-16 units. */
const MAX_DESCRIPTION = 20_000;

export function QuickAddDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (jobId: string) => void;
}) {
  const quickAddMutation = useQuickAddJobMutation();
  const { showToast } = useToast();

  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const length = [...description.trim()].length;
  const tooLong = length > MAX_DESCRIPTION;
  const duplicate = quickAddMutation.data?.duplicate ? quickAddMutation.data : null;

  useEffect(() => {
    if (!open) {
      setUrl('');
      setTitle('');
      setCompany('');
      setLocation('');
      setDescription('');
      quickAddMutation.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed || tooLong) return;
    quickAddMutation.mutate(
      {
        url: trimmed,
        title: title.trim() || undefined,
        company: company.trim() || undefined,
        location: location.trim() || undefined,
        description: description.trim() || undefined,
      },
      {
        onSuccess: (created) => {
          // Stay open and say so, rather than looking like something was added.
          if (created.duplicate) return;
          onOpenChange(false);
          showToast({
            tone: 'success',
            message: `Added ${created.title} (${formatMatchScore(created.matchScore)})`,
          });
          onCreated?.(created.id);
        },
      },
    );
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      ariaLabel="Add job posting"
      maxWidthClass="md:max-w-md"
    >
      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <SheetTitle className="font-serif-title text-xl text-[var(--wp-ink)]">
              Add job posting
            </SheetTitle>
            <SheetDescription className="mt-1 text-xs text-[var(--wp-muted)]">
              Paste a posting URL. Add the description if the page cannot be read automatically.
            </SheetDescription>
          </div>
          <SheetClose className="tap-control rounded-[10px] bg-[var(--wp-raised)] px-3 py-1.5 text-xs font-medium text-[var(--wp-secondary)] hover:text-[var(--wp-ink)]">
            Cancel
          </SheetClose>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3" data-testid="quick-add-form">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[var(--wp-secondary)]">Posting URL</span>
            <Input
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (duplicate) quickAddMutation.reset();
              }}
              placeholder="https://boards.greenhouse.io/company/jobs/123"
              aria-label="Job posting URL"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--wp-secondary)]">Role title (optional)</span>
              <Input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Platform Engineer"
                aria-label="Role title"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--wp-secondary)]">Company (optional)</span>
              <Input
                type="text"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="Acme Cloud"
                aria-label="Company name"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[var(--wp-secondary)]">Location (optional)</span>
            <Input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Remote"
              aria-label="Job location"
            />
          </label>

          <label className="block space-y-1">
            <span className="flex justify-between gap-2 text-xs font-medium text-[var(--wp-secondary)]">
              <span>Description (optional)</span>
              {length ? (
                <span className={tooLong ? 'text-[var(--wp-bad)]' : 'text-[var(--wp-muted)]'}>
                  {length.toLocaleString('en-US')} / {MAX_DESCRIPTION.toLocaleString('en-US')}
                </span>
              ) : null}
            </span>
            <Textarea
              rows={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Paste the posting text"
              aria-label="Pasted description"
              aria-invalid={tooLong}
            />
          </label>
          {tooLong ? (
            <p role="alert" className="text-xs text-[var(--wp-bad)]">
              Shorten the description to {MAX_DESCRIPTION.toLocaleString('en-US')} characters.
            </p>
          ) : null}

          {duplicate ? (
            <Notice tone="warning">
              <p className="font-semibold">
                You already have this job: {duplicate.title} at {duplicate.company}.
              </p>
              <p className="mt-1">
                Nothing new was added.{' '}
                {duplicate.archivedAt ? 'It is archived; you can restore it on its page. ' : ''}
                {duplicate.descriptionResult === 'saved'
                  ? 'It had no description, so yours was saved.'
                  : duplicate.descriptionResult === 'kept_existing'
                    ? 'It already has a description, so yours was not saved. You can replace it on its page.'
                    : ''}
              </p>
              <Button
                size="sm"
                className="mt-2"
                onClick={() => {
                  onOpenChange(false);
                  onCreated?.(duplicate.id);
                }}
              >
                Open job
              </Button>
            </Notice>
          ) : null}

          {quickAddMutation.isError ? (
            <p role="alert" className="text-xs text-[var(--wp-bad)]">
              {describeAiError(quickAddMutation.error)}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-3 pt-2">
            {import.meta.env.VITE_DEMO_MODE === 'true' ? (
              <button
                type="button"
                onClick={() => setUrl('https://boards.greenhouse.io/example-cloud/jobs/101')}
                className="text-xs text-[var(--wp-muted)] underline hover:text-[var(--wp-ink)]"
              >
                Try sample link
              </button>
            ) : (
              <span />
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={quickAddMutation.isPending || !url.trim() || tooLong || Boolean(duplicate)}
            >
              {quickAddMutation.isPending ? 'Adding…' : 'Add to queue'}
            </Button>
          </div>
        </form>
      </div>
    </Sheet>
  );
}
