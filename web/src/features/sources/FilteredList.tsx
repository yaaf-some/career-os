import { ChevronDown, ChevronRight, ExternalLink, Plus } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Input, PaperSheet, useToast } from '@/components/ui';
import { useAddFiltered, type FilteredPosting } from './api';
import { filterReason, timeAgo, webLink } from './describe';

const PAGE = 10;

/** Postings the filters rejected. Their text is board data: shown as text only. */
export function FilteredList({
  postings,
  onOpenJob,
}: {
  postings: FilteredPosting[];
  onOpenJob?: (jobId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);
  const needle = search.trim().toLowerCase();
  const matches = needle
    ? postings.filter((p) =>
        `${p.title} ${p.company} ${p.location ?? ''} ${filterReason(p.reason_code)}`
          .toLowerCase()
          .includes(needle),
      )
    : postings;

  return (
    <PaperSheet className="overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--wp-raised)]"
      >
        <span className="flex items-center gap-2">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <span>
            <span className="block text-sm font-semibold">Filtered out by scans</span>
            <span className="block text-xs text-[var(--wp-muted)]">
              See why, and keep the ones the filters got wrong
            </span>
          </span>
        </span>
        <Badge variant="warning">{postings.length}</Badge>
      </button>

      {open ? (
        <div className="border-t border-[var(--wp-hairline)]">
          {postings.length === 0 ? (
            <p className="px-4 py-4 text-xs text-[var(--wp-muted)]">
              Nothing has been filtered out yet.
            </p>
          ) : (
            <>
              <div className="px-4 pt-3">
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setShown(PAGE);
                  }}
                  placeholder="Search title, company or reason"
                  aria-label="Search filtered postings"
                />
              </div>
              <ul className="divide-y divide-[var(--wp-hairline)]">
                {matches.slice(0, shown).map((posting) => (
                  <FilteredItem key={posting.id} posting={posting} onOpenJob={onOpenJob} />
                ))}
              </ul>
              {matches.length === 0 ? (
                <p className="px-4 py-4 text-xs text-[var(--wp-muted)]">Nothing matches.</p>
              ) : null}
              {matches.length > shown ? (
                <div className="border-t border-[var(--wp-hairline)] px-4 py-3">
                  <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + PAGE)}>
                    Show more ({matches.length - shown} left)
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </PaperSheet>
  );
}

function FilteredItem({
  posting,
  onOpenJob,
}: {
  posting: FilteredPosting;
  onOpenJob?: (jobId: string) => void;
}) {
  const add = useAddFiltered();
  const { showToast } = useToast();
  const link = webLink(posting.url);
  const jobId = posting.job_id ?? add.data?.job_id;

  return (
    <li className="space-y-1.5 px-4 py-3" data-testid="filtered-posting">
      <div className="break-words text-sm font-medium">{posting.title}</div>
      <div className="break-words text-xs text-[var(--wp-muted)]">
        {[posting.company, posting.location, timeAgo(posting.created_at)]
          .filter(Boolean)
          .join(' · ')}
      </div>
      <div className="text-xs">
        <Badge variant="warning">{filterReason(posting.reason_code)}</Badge>
        {posting.reason_detail ? (
          <p className="mt-1 break-words text-[var(--wp-secondary)]">{posting.reason_detail}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {jobId ? (
          <>
            <Badge variant="success">In your jobs</Badge>
            {onOpenJob ? (
              <Button size="sm" variant="ghost" onClick={() => onOpenJob(jobId)}>
                Open job
              </Button>
            ) : null}
          </>
        ) : link ? (
          <Button
            size="sm"
            disabled={add.isPending}
            aria-label={`Add ${posting.title} anyway`}
            onClick={() =>
              add.mutate(posting.id, {
                onSuccess: (res) =>
                  showToast({
                    tone: 'success',
                    message: res.created ? 'Added to your jobs' : 'Already in your jobs',
                  }),
                onError: (error) => showToast({ tone: 'danger', message: error.message }),
              })
            }
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{add.isPending ? 'Adding…' : 'Add anyway'}</span>
          </Button>
        ) : null}
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="tap-control inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2 text-xs font-medium text-[var(--wp-accent)]"
          >
            <span>View posting</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ) : null}
      </div>
    </li>
  );
}
