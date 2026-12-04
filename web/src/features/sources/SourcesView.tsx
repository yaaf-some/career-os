import { Plus, Radar } from 'lucide-react';
import { useState } from 'react';
import { Button, Empty, Input, Notice, PageHeader, Skeleton } from '@/components/ui';
import { useRunningScans, useScan, useSources, type ScanOutcome, type Source } from './api';
import { plainScanError } from './describe';
import { DiscoveredSection } from './DiscoveredSection';
import { FilteredList } from './FilteredList';
import { SearchPresets } from './SearchPresets';
import { SourceCard } from './SourceCard';
import { DeleteSourceDialog, SourceFormDialog } from './SourceDialogs';

type Dialog = { kind: 'add' } | { kind: 'edit' | 'delete'; source: Source } | null;

export function SourcesView({ onOpenJob }: { onOpenJob?: (jobId: string) => void }) {
  const query = useSources();
  const scanAll = useScan();
  const running = useRunningScans();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [filter, setFilter] = useState('');

  const sources = query.data?.sources ?? [];
  const enabled = sources.filter((s) => s.enabled).length;
  const failing = sources.filter((s) => s.last_error).length;
  const allRunning = running.includes(null);
  const needle = filter.trim().toLowerCase();
  const visible = needle
    ? sources.filter((s) =>
        `${s.company} ${s.provider} ${s.careers_url}`.toLowerCase().includes(needle),
      )
    : sources;
  const close = () => setDialog(null);

  return (
    <div className="mx-auto max-w-[760px] space-y-6" data-testid="sources-view">
      <PageHeader
        title="Sources"
        subtitle={
          query.isSuccess
            ? `${sources.length} job ${sources.length === 1 ? 'board' : 'boards'} · ${enabled} in scans${failing ? ` · ${failing} ${failing === 1 ? 'needs' : 'need'} attention` : ''}`
            : 'The job boards Career OS scans'
        }
        actions={
          <>
            <Button onClick={() => setDialog({ kind: 'add' })}>
              <Plus className="h-4 w-4" />
              <span>Add source</span>
            </Button>
            <Button
              variant="primary"
              disabled={running.length > 0 || enabled === 0}
              onClick={() => scanAll.mutate(null)}
            >
              <Radar className={allRunning ? 'h-4 w-4 motion-safe:animate-spin' : 'h-4 w-4'} />
              <span>{allRunning ? 'Scanning…' : 'Scan all'}</span>
            </Button>
          </>
        }
      />

      {allRunning ? (
        <p role="status" className="text-xs text-muted">
          Scanning every enabled board. This can take a few minutes.
        </p>
      ) : null}
      {scanAll.isError ? (
        <Notice tone="danger">Scan failed. {plainScanError(scanAll.error.message)}</Notice>
      ) : null}
      {scanAll.data ? <ScanSummary outcome={scanAll.data} /> : null}

      {query.isPending ? <Skeleton className="h-40" /> : null}
      {query.isError ? (
        <Notice tone="danger">Couldn&apos;t load your sources. {query.error.message}</Notice>
      ) : null}

      {query.isSuccess && sources.length === 0 ? (
        <Empty
          title="No sources yet"
          description="Add a company's job board and Career OS will scan it for you."
          action={<Button onClick={() => setDialog({ kind: 'add' })}>Add your first source</Button>}
        />
      ) : null}

      {sources.length > 0 ? (
        <section className="space-y-3" aria-label="Job boards">
          {sources.length > 3 ? (
            <Input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Find a board"
              aria-label="Filter boards"
            />
          ) : null}
          <ul className="space-y-3" data-testid="sources-list">
            {visible.map((source) => (
              <SourceCard
                key={source.id}
                source={source}
                scanning={running.includes(source.id) || (allRunning && source.enabled)}
                scanBlocked={allRunning}
                onEdit={() => setDialog({ kind: 'edit', source })}
                onDelete={() => setDialog({ kind: 'delete', source })}
              />
            ))}
          </ul>
          {visible.length === 0 ? (
            <p className="text-center text-xs text-muted">No board matches.</p>
          ) : null}
        </section>
      ) : null}

      {query.isSuccess ? (
        <DiscoveredSection onOpenJob={onOpenJob} />
      ) : null}

      {query.isSuccess ? (
        <FilteredList postings={query.data.filtered_audit} onOpenJob={onOpenJob} />
      ) : null}

      <SearchPresets />

      {dialog?.kind === 'add' ? <SourceFormDialog onClose={close} /> : null}
      {dialog?.kind === 'edit' ? <SourceFormDialog source={dialog.source} onClose={close} /> : null}
      {dialog?.kind === 'delete' ? (
        <DeleteSourceDialog source={dialog.source} onClose={close} />
      ) : null}
    </div>
  );
}

function ScanSummary({ outcome }: { outcome: ScanOutcome }) {
  const failed = outcome.items_errored;
  return (
    <Notice tone={failed > 0 ? 'warning' : 'success'}>
      Scan finished: {outcome.sources_scanned} checked, {outcome.items_ingested} new,{' '}
      {outcome.items_filtered} filtered out
      {failed > 0 ? `, ${failed} with errors (shown on each board)` : ''}.
    </Notice>
  );
}
