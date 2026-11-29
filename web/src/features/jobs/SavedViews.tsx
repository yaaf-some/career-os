import { Bookmark } from 'lucide-react';
import { useState } from 'react';
import { Button, Input, Sheet, SheetClose, SheetTitle, useToast } from '@/components/ui';
import { tint } from '@/lib/stages';
import { ConfirmDialog } from './ConfirmDialog';
import { useSavedViewMutation, useSavedViewsQuery, type SavedView } from './api';
import { searchKey, type JobsSearch } from './filters';

function ViewRow({ view, current }: { view: SavedView; current: JobsSearch }) {
  const change = useSavedViewMutation();
  const { showToast } = useToast();
  const [name, setName] = useState(view.name);
  const [confirming, setConfirming] = useState(false);
  const renamed = name.trim() !== '' && name.trim() !== view.name;

  return (
    <li className="space-y-2 py-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (renamed) {
            change.mutate(
              { type: 'update', id: view.id, name: name.trim() },
              { onSuccess: () => showToast({ tone: 'success', message: 'View renamed' }) },
            );
          }
        }}
      >
        <Input
          aria-label={`Name of saved view ${view.name}`}
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" disabled={!renamed || change.isPending}>
          Rename
        </Button>
      </form>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={change.isPending || searchKey(view.query) === searchKey(current)}
          onClick={() =>
            change.mutate(
              { type: 'update', id: view.id, query: current },
              {
                onSuccess: () =>
                  showToast({ tone: 'success', message: `Updated "${view.name}"` }),
              },
            )
          }
        >
          Use current filters
        </Button>
        {confirming ? (
          <>
            <Button
              size="sm"
              variant="danger"
              disabled={change.isPending}
              onClick={() => change.mutate({ type: 'delete', id: view.id })}
            >
              Really delete
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Keep
            </Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
            Delete
          </Button>
        )}
      </div>
      {change.isError ? (
        <p role="alert" className="text-xs text-[var(--wp-bad)]">
          {change.error.message}
        </p>
      ) : null}
    </li>
  );
}

export function SavedViews({
  search,
  onApply,
}: {
  search: JobsSearch;
  onApply: (next: JobsSearch) => void;
}) {
  const viewsQuery = useSavedViewsQuery();
  const create = useSavedViewMutation();
  const [naming, setNaming] = useState(false);
  const [managing, setManaging] = useState(false);
  const [name, setName] = useState('');
  const views = viewsQuery.data ?? [];
  const current = searchKey(search);
  const isDefault = current === searchKey({});
  const alreadySaved = views.some((v) => searchKey(v.query) === current);

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Saved views">
      {views.map((view) => {
        const active = searchKey(view.query) === current;
        return (
          <button
            key={view.id}
            type="button"
            aria-pressed={active}
            onClick={() => onApply(active ? {} : view.query)}
            className="tap-control max-w-full truncate rounded-full border px-3 py-1.5 text-xs font-medium text-[var(--wp-ink)]"
            style={{
              borderColor: active ? 'var(--wp-accent)' : 'var(--wp-hairline)',
              backgroundColor: tint('var(--wp-accent)', active ? 18 : 6),
            }}
          >
            {view.name}
          </button>
        );
      })}
      {!isDefault && !alreadySaved ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            create.reset();
            setName('');
            setNaming(true);
          }}
        >
          <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
          Save view
        </Button>
      ) : null}
      {views.length ? (
        <Button size="sm" variant="ghost" onClick={() => setManaging(true)}>
          Edit views
        </Button>
      ) : null}
      {viewsQuery.isError ? (
        <span role="alert" className="text-xs text-[var(--wp-bad)]">
          Saved views could not load.
        </span>
      ) : null}

      <ConfirmDialog
        open={naming}
        title="Save this view"
        description="Keeps the current search, filters, sort and layout."
        confirmLabel="Save"
        confirmDisabled={!name.trim() || create.isPending}
        onCancel={() => setNaming(false)}
        onConfirm={() =>
          create.mutate(
            { type: 'create', name: name.trim(), query: search },
            { onSuccess: () => setNaming(false) },
          )
        }
      >
        <Input
          autoFocus
          aria-label="View name"
          placeholder="Remote, strong fit"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {create.isError ? (
          <p role="alert" className="text-xs text-[var(--wp-bad)]">
            {create.error.message}
          </p>
        ) : null}
      </ConfirmDialog>

      <Sheet
        open={managing && views.length > 0}
        onOpenChange={setManaging}
        ariaLabel="Edit saved views"
        maxWidthClass="md:max-w-md"
      >
        <div className="min-h-0 overflow-y-auto p-5">
          <div className="flex items-center justify-between gap-3">
            <SheetTitle className="font-serif-title text-xl">Saved views</SheetTitle>
            <SheetClose className="tap-control rounded-[10px] bg-[var(--wp-raised)] px-3 py-1.5 text-xs font-medium">
              Done
            </SheetClose>
          </div>
          <ul className="mt-2 divide-y divide-[var(--wp-hairline)]">
            {views.map((view) => (
              <ViewRow key={`${view.id}:${view.name}`} view={view} current={search} />
            ))}
          </ul>
        </div>
      </Sheet>
    </div>
  );
}
