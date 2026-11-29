import { useState, type FormEvent } from 'react';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Input,
  Notice,
  Select,
  Switch,
  Textarea,
  useToast,
} from '@/components/ui';
import { useCreateSource, useDeleteSource, useUpdateSource, type Source } from './api';
import { canUseAshbyEmbed, isAshbyAddress, PROVIDERS } from './describe';

const DIALOG_CLASS = 'max-h-[85dvh] overflow-y-auto p-5';

const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong';

/** Add a source, or edit one when `source` is given. Mount it only while open. */
export function SourceFormDialog({ source, onClose }: { source?: Source; onClose: () => void }) {
  const create = useCreateSource();
  const update = useUpdateSource();
  const { showToast } = useToast();
  const [company, setCompany] = useState(source?.company ?? '');
  const [provider, setProvider] = useState(source?.provider ?? 'auto');
  const [url, setUrl] = useState(source?.careers_url ?? '');
  const [notes, setNotes] = useState(source?.notes ?? '');
  const [embed, setEmbed] = useState(source?.ashby_embed ?? false);
  const [boardName, setBoardName] = useState(source?.board_id ?? '');

  const embedAllowed = canUseAshbyEmbed(provider, url);
  const needsBoardName = embedAllowed && embed && !isAshbyAddress(url);
  const options = PROVIDERS.some((p) => p.value === provider)
    ? PROVIDERS
    : [...PROVIDERS, { value: provider, label: provider }];
  const saving = create.isPending || update.isPending;
  const error = create.error ?? update.error;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const input = {
      company: company.trim(),
      provider,
      careers_url: url.trim(),
      notes: notes.trim(),
      ashby_embed: embedAllowed && embed,
      ...(needsBoardName ? { board_id: boardName.trim() } : {}),
    };
    const done = (saved: Source) => {
      showToast({ tone: 'success', message: `${source ? 'Saved' : 'Added'} ${saved.company}` });
      onClose();
    };
    if (source) update.mutate({ id: source.id, patch: input }, { onSuccess: done });
    else create.mutate(input, { onSuccess: done });
  };

  const title = source ? `Edit ${source.company}` : 'Add a source';
  return (
    <DialogRoot open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={DIALOG_CLASS}>
        <DialogTitle className="font-serif-title text-2xl">{title}</DialogTitle>
        <DialogDescription className="mt-1 text-xs text-[var(--wp-muted)]">
          A company&apos;s job board. Scans keep only the postings that pass your search rules.
        </DialogDescription>
        <form onSubmit={submit} className="mt-4 space-y-3">
          <label className="block space-y-1 text-xs text-[var(--wp-secondary)]">
            <span>Company</span>
            <Input required value={company} onChange={(e) => setCompany(e.target.value)} />
          </label>
          <label className="block space-y-1 text-xs text-[var(--wp-secondary)]">
            <span>Job board address</span>
            <Input
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://jobs.lever.co/example"
            />
          </label>
          <div className="space-y-1 text-xs text-[var(--wp-secondary)]">
            <div>Provider</div>
            <Select
              ariaLabel="Provider"
              value={provider}
              onValueChange={setProvider}
              options={options}
              className="h-10 w-full"
            />
          </div>
          {embedAllowed ? (
            <div className="space-y-2 rounded-[12px] bg-[var(--wp-raised)] p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium">Read the embedded board</span>
                <Switch checked={embed} onCheckedChange={setEmbed} ariaLabel="Read the embedded board" />
              </div>
              <p className="text-xs text-[var(--wp-muted)]">
                Off by default. For a company that turned off Ashby&apos;s job feed while its board
                is still public. Posting dates and descriptions may be missing.
              </p>
              {needsBoardName ? (
                <label className="block space-y-1 text-xs text-[var(--wp-secondary)]">
                  <span>Ashby board name (the part after jobs.ashbyhq.com/)</span>
                  <Input
                    required
                    value={boardName}
                    onChange={(e) => setBoardName(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                  />
                </label>
              ) : null}
            </div>
          ) : null}
          <label className="block space-y-1 text-xs text-[var(--wp-secondary)]">
            <span>Notes</span>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          {error ? <Notice tone="danger">{message(error)}</Notice> : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : source ? 'Save changes' : 'Add source'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </DialogRoot>
  );
}

export function DeleteSourceDialog({ source, onClose }: { source: Source; onClose: () => void }) {
  const remove = useDeleteSource();
  const { showToast } = useToast();
  const jobs = source.matched_count;
  return (
    <DialogRoot open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={DIALOG_CLASS}>
        <DialogTitle className="font-serif-title text-2xl">Delete {source.company}?</DialogTitle>
        <DialogDescription className="mt-2 text-sm text-[var(--wp-secondary)]">
          {jobs === 0
            ? 'No saved jobs are linked to this source. '
            : `${jobs === 1 ? 'Its 1 saved job stays' : `Its ${jobs} saved jobs stay`} in your jobs, with scores, stages and notes. ${jobs === 1 ? 'It' : 'They'} will no longer be linked to a source. `}
          Career OS stops scanning this board. To stop only for now, pause it instead.
        </DialogDescription>
        {remove.error ? (
          <div className="mt-3">
            <Notice tone="danger">{message(remove.error)}</Notice>
          </div>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(source.id, {
                onSuccess: (res) => {
                  showToast({
                    message: `Deleted ${source.company}. Jobs kept: ${res.jobs_kept}.`,
                  });
                  onClose();
                },
              })
            }
          >
            Delete source
          </Button>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}
