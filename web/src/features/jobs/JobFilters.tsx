import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Input,
  Select,
  Sheet,
  SheetClose,
  SheetTitle,
  Switch,
} from '@/components/ui';
import { STAGES, stageStyle, tint } from '@/lib/stages';
import {
  SHEET_FILTERS,
  SORTS,
  SORT_LABELS,
  WORKPLACES,
  WORKPLACE_LABELS,
  parseJobsSearch,
  sourceLabel,
  type JobSort,
  type JobsSearch,
} from './filters';

export type SearchPatch = (patch: Record<string, unknown>, options?: { replace?: boolean }) => void;

/**
 * A text field backed by the URL. It keeps its own copy while typing, so the
 * cursor does not jump, and follows the URL when that changes elsewhere.
 */
function useUrlText(value: string, commit: (next: string) => void) {
  const [draft, setDraft] = useState(value);
  const sent = useRef(value);
  useEffect(() => {
    if (value !== sent.current) {
      sent.current = value;
      setDraft(value);
    }
  }, [value]);
  return {
    value: draft,
    onChange: (e: { target: { value: string } }) => {
      const next = e.target.value;
      setDraft(next);
      sent.current = next;
      commit(next);
    },
  };
}

/** 0 to 100 or empty: exactly what the URL gives back, so typing is never rewritten. */
const SCORE_TEXT = /^(|0|[1-9]\d?|100)$/;

function scoreField(field: ReturnType<typeof useUrlText>) {
  return {
    value: field.value,
    inputMode: 'numeric' as const,
    onChange: (e: { target: { value: string } }) => {
      if (SCORE_TEXT.test(e.target.value)) field.onChange(e);
    },
  };
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium text-[var(--wp-secondary)]">{label}</div>
      {children}
    </div>
  );
}

function FilterFields({
  search,
  patch,
  sources,
  tags,
  board,
}: {
  search: JobsSearch;
  patch: SearchPatch;
  sources: string[];
  tags: string[];
  board: boolean;
}) {
  const typed = (key: string) => (next: string) => patch({ [key]: next }, { replace: true });
  const min = useUrlText(search.min?.toString() ?? '', typed('min'));
  const max = useUrlText(search.max?.toString() ?? '', typed('max'));
  const loc = useUrlText(search.loc ?? '', typed('loc'));
  const chosen = search.tags ?? [];
  const allTags = [...new Set([...tags, ...chosen])].sort((a, b) => a.localeCompare(b));
  const allSources = [...new Set([...sources, ...(search.source ? [search.source] : [])])];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Application stage">
          <Select
            ariaLabel="Filter by stage"
            className="w-full"
            value={search.stage ?? 'any'}
            onValueChange={(v) => patch({ stage: v })}
            options={[
              { value: 'any', label: 'Any stage' },
              ...STAGES.map((s) => ({ value: s.id as string, label: s.label })),
            ]}
          />
        </Field>
        <Field label="Source">
          <Select
            ariaLabel="Filter by source"
            className="w-full"
            value={search.source ?? ''}
            onValueChange={(v) => patch({ source: v })}
            options={[
              { value: '', label: 'Any source' },
              ...allSources.map((s) => ({ value: s, label: sourceLabel(s) })),
            ]}
          />
        </Field>
        <Field label="Fit score">
          <div className="flex items-center gap-2">
            <Input aria-label="Lowest fit score" placeholder="From" {...scoreField(min)} />
            <Input aria-label="Highest fit score" placeholder="To" {...scoreField(max)} />
          </div>
        </Field>
        <Field label="Workplace">
          <Select
            ariaLabel="Filter by workplace"
            className="w-full"
            value={search.remote ?? 'any'}
            onValueChange={(v) => patch({ remote: v })}
            options={[
              { value: 'any', label: 'Any workplace' },
              ...WORKPLACES.map((w) => ({ value: w as string, label: WORKPLACE_LABELS[w] })),
            ]}
          />
        </Field>
      </div>
      <Field label="Location contains">
        <Input aria-label="Filter by location" placeholder="City or region" maxLength={200} {...loc} />
      </Field>
      {allTags.length ? (
        <Field label="Tags (jobs with all of them)">
          <div className="flex flex-wrap gap-1.5">
            {allTags.map((tag) => {
              const on = chosen.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    patch({ tags: on ? chosen.filter((t) => t !== tag) : [...chosen, tag] })
                  }
                  className="tap-control rounded-full border px-3 py-1.5 text-xs font-medium"
                  style={{
                    borderColor: on ? 'var(--wp-accent)' : 'var(--wp-hairline)',
                    backgroundColor: on ? tint('var(--wp-accent)', 18) : 'transparent',
                  }}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </Field>
      ) : null}
      {board ? null : (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>Show archived jobs only</span>
          <Switch
            ariaLabel="Show archived jobs only"
            checked={Boolean(search.archived)}
            onCheckedChange={(on) => patch({ archived: on ? true : undefined })}
          />
        </div>
      )}
    </div>
  );
}

function chipLabel(key: (typeof SHEET_FILTERS)[number], search: JobsSearch): string {
  switch (key) {
    case 'stage':
      return `Stage: ${stageStyle(search.stage!).label}`;
    case 'source':
      return `Source: ${sourceLabel(search.source!)}`;
    case 'min':
      return `Score ${search.min}+`;
    case 'max':
      return `Score up to ${search.max}`;
    case 'remote':
      return `Workplace: ${WORKPLACE_LABELS[search.remote!]}`;
    case 'loc':
      return `Location: ${search.loc}`;
    case 'tags':
      return `Tags: ${search.tags!.join(', ')}`;
    case 'archived':
      return 'Archived';
  }
}

export function JobFilters({
  search,
  onChange,
  sources,
  tags,
}: {
  search: JobsSearch;
  onChange: (next: JobsSearch, options?: { replace?: boolean }) => void;
  sources: string[];
  tags: string[];
}) {
  const [open, setOpen] = useState(false);
  const board = search.view === 'pipeline';
  const patch: SearchPatch = (change, options) =>
    onChange(
      parseJobsSearch({
        ...search,
        ...Object.fromEntries(
          // "any" is a select's way of saying the filter is off.
          Object.entries(change).map(([k, v]) => [k, v === 'any' ? undefined : v]),
        ),
      }),
      options,
    );
  const query = useUrlText(search.q ?? '', (q) => patch({ q }, { replace: true }));
  const active = SHEET_FILTERS.filter(
    (key) => search[key] !== undefined && !(board && key === 'archived'),
  );
  const clearAll = () =>
    patch(Object.fromEntries(SHEET_FILTERS.map((key) => [key, undefined])));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative block min-w-0 basis-full sm:basis-0 sm:flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[var(--wp-muted)]" />
          <Input
            type="search"
            aria-label="Search jobs"
            placeholder="Search title, company, location or tag"
            maxLength={200}
            {...query}
            style={{ paddingLeft: 38 }}
          />
        </label>
        <Button onClick={() => setOpen(true)}>
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          Filters{active.length ? ` (${active.length})` : ''}
        </Button>
        {board ? null : (
          <Select<JobSort>
            ariaLabel="Sort jobs"
            className="h-10"
            value={search.sort ?? 'score'}
            onValueChange={(sort) => patch({ sort })}
            options={SORTS.map((s) => ({ value: s, label: SORT_LABELS[s] }))}
          />
        )}
      </div>

      {active.length ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Active filters">
          {active.map((key) => (
            <button
              key={key}
              type="button"
              aria-label={`Remove filter ${chipLabel(key, search)}`}
              onClick={() => patch({ [key]: undefined })}
              className="tap-control inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--wp-raised)] px-2.5 py-1.5 text-xs font-medium"
            >
              <span className="truncate">{chipLabel(key, search)}</span>
              <X className="h-3 w-3 shrink-0" aria-hidden="true" />
            </button>
          ))}
          <Button size="sm" variant="ghost" onClick={clearAll}>
            Clear filters
          </Button>
        </div>
      ) : null}

      <Sheet open={open} onOpenChange={setOpen} ariaLabel="Job filters" maxWidthClass="md:max-w-md">
        <div className="min-h-0 space-y-4 overflow-y-auto p-5">
          <div className="flex items-center justify-between gap-3">
            <SheetTitle className="font-serif-title text-xl">Filters</SheetTitle>
            <SheetClose className="tap-control rounded-[10px] bg-[var(--wp-raised)] px-3 py-1.5 text-xs font-medium">
              Done
            </SheetClose>
          </div>
          <FilterFields
            search={search}
            patch={patch}
            sources={sources}
            tags={tags}
            board={board}
          />
          {active.length ? (
            <Button variant="ghost" size="sm" onClick={clearAll}>
              Reset all filters
            </Button>
          ) : null}
        </div>
      </Sheet>
    </div>
  );
}
