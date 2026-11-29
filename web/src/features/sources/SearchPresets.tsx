import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Input,
  Notice,
  PaperSheet,
  Skeleton,
  Textarea,
  useToast,
} from '@/components/ui';
import { usePresetMutations, useSearchPresets, type SearchPreset } from './api';
import { searchLinks, starterSearches } from './describe';

type Editing = SearchPreset | 'new' | null;

export function SearchPresets() {
  const query = useSearchPresets();
  const { addMany, remove } = usePresetMutations();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<SearchPreset | null>(null);
  const presets = query.data?.presets ?? [];

  return (
    <section className="space-y-2" aria-labelledby="saved-searches-title">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="saved-searches-title" className="font-serif-title text-xl">
            Saved searches
          </h2>
          <p className="text-xs text-[var(--wp-muted)]">
            Open a search on another site. Scans don&apos;t use these.
          </p>
        </div>
        <Button size="sm" onClick={() => setEditing('new')}>
          <Plus className="h-3.5 w-3.5" />
          <span>New search</span>
        </Button>
      </div>

      {query.isPending ? <Skeleton className="h-20" /> : null}
      {query.isError ? <Notice tone="danger">{query.error.message}</Notice> : null}
      {query.isSuccess && presets.length === 0 ? (
        <PaperSheet className="space-y-2 p-4 text-sm text-[var(--wp-secondary)]">
          <p>No saved searches yet.</p>
          <Button
            size="sm"
            disabled={addMany.isPending}
            onClick={() =>
              addMany.mutate(starterSearches(), {
                onError: (error) => showToast({ tone: 'danger', message: error.message }),
              })
            }
          >
            Add starter searches
          </Button>
        </PaperSheet>
      ) : null}

      {presets.length > 0 ? (
        <ul className="space-y-2">
          {presets.map((preset) => (
            <li key={preset.id}>
              <PaperSheet className="space-y-2 p-4">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words text-sm font-semibold">{preset.label}</h3>
                    <p className="font-mono-meta line-clamp-2 break-all text-xs text-[var(--wp-muted)]">
                      {preset.query}
                    </p>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Edit search ${preset.label}`}
                    onClick={() => setEditing(preset)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Delete search ${preset.label}`}
                    onClick={() => setDeleting(preset)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {searchLinks(preset.query).map((link) => (
                    <a
                      key={link.label}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Search ${link.label} for ${preset.label}`}
                      className="tap-control inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--wp-accent-soft)] px-3 text-xs font-medium text-[var(--wp-accent)]"
                    >
                      <span>{link.label}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ))}
                </div>
              </PaperSheet>
            </li>
          ))}
        </ul>
      ) : null}

      {editing ? (
        <PresetDialog
          preset={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {deleting ? (
        <DialogRoot open onOpenChange={(open) => !open && setDeleting(null)}>
          <DialogContent className="p-5">
            <DialogTitle className="font-serif-title text-2xl">Delete this search?</DialogTitle>
            <DialogDescription className="mt-2 break-words text-sm text-[var(--wp-secondary)]">
              “{deleting.label}” is removed. Your jobs and sources aren&apos;t affected.
            </DialogDescription>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(deleting.id, {
                    onSuccess: () => setDeleting(null),
                    onError: (error) => showToast({ tone: 'danger', message: error.message }),
                  })
                }
              >
                Delete search
              </Button>
            </div>
          </DialogContent>
        </DialogRoot>
      ) : null}
    </section>
  );
}

function PresetDialog({ preset, onClose }: { preset?: SearchPreset; onClose: () => void }) {
  const { save } = usePresetMutations();
  const [label, setLabel] = useState(preset?.label ?? '');
  const [query, setQuery] = useState(preset?.query ?? '');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // A search is one line, however it was typed or pasted.
    save.mutate(
      { id: preset?.id, label: label.trim(), query: query.replace(/\s+/g, ' ').trim() },
      { onSuccess: onClose },
    );
  };

  return (
    <DialogRoot open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto p-5">
        <DialogTitle className="font-serif-title text-2xl">
          {preset ? 'Edit search' : 'New search'}
        </DialogTitle>
        <DialogDescription className="mt-1 text-xs text-[var(--wp-muted)]">
          Words as you would type them into a search box. Quotes and OR work on most sites.
        </DialogDescription>
        <form onSubmit={submit} className="mt-4 space-y-3">
          <label className="block space-y-1 text-xs text-[var(--wp-secondary)]">
            <span>Name</span>
            <Input required maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label className="block space-y-1 text-xs text-[var(--wp-secondary)]">
            <span>Search</span>
            <Textarea
              required
              rows={3}
              maxLength={500}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={'"platform engineer" hiring remote'}
            />
          </label>
          {save.error ? <Notice tone="danger">{save.error.message}</Notice> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={save.isPending}>
              Save search
            </Button>
          </div>
        </form>
      </DialogContent>
    </DialogRoot>
  );
}
