import { ExternalLink } from 'lucide-react';
import { Badge, Button, Notice, PaperSheet } from '@/components/ui';
import {
  formatWhen,
  useForgetLeftoverMutation,
  versionName,
  type TailorLeftoverDoc,
  type TailorVersion,
} from './api';

export function VersionList({
  versions,
  selectedId,
  onSelect,
}: {
  versions: TailorVersion[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="space-y-2">
      <h3 className="px-1 text-xs font-medium text-muted">
        Versions · every run is kept
      </h3>
      <ul className="space-y-2">
        {versions.map((version) => {
          const selected = version.id === selectedId;
          return (
            <li key={version.id}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(version.id)}
                className={`tap-control flex w-full items-start gap-3 rounded-lg border p-3 text-left ${
                  selected
                    ? 'border-accent bg-accent-soft'
                    : 'border-hairline bg-surface'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`font-mono-meta grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-medium ${
                    selected
                      ? 'bg-accent-strong text-accent-ink'
                      : 'bg-raised text-secondary'
                  }`}
                >
                  v{version.number}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-medium text-primary">
                      {versionName(version)}
                    </span>
                    {version.exported ? null : <Badge variant="warning">No Docs yet</Badge>}
                  </span>
                  <span className="mt-1 block break-words text-xs text-muted">
                    {formatWhen(version.created_at)} · {version.model}
                  </span>
                  {version.instructions ? (
                    <span className="mt-1 block truncate text-xs text-secondary">
                      {version.instructions}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LeftoverDocs({ jobId, docs }: { jobId: string; docs: TailorLeftoverDoc[] }) {
  const forget = useForgetLeftoverMutation(jobId);
  if (docs.length === 0) return null;
  return (
    <PaperSheet className="space-y-3 p-4">
      <h3 className="text-sm font-medium">Docs not in any version</h3>
      <Notice tone="warning">
        Usually left by a run that stopped part way. Open one to check it, delete it in Drive if you
        do not need it, then remove it from this list.
      </Notice>
      <ul className="divide-y divide-hairline">
        {docs.map((doc) => (
          <li
            key={doc.artifact_id}
            className="space-y-2 py-3"
          >
            <a
              href={doc.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-start gap-2 text-sm font-medium text-accent-strong"
            >
              <span className="min-w-0 break-words">{doc.title}</span>
              <ExternalLink className="mt-1 h-4 w-4 shrink-0" />
            </a>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted">{formatWhen(doc.created_at)}</span>
              <Button
                size="sm"
                variant="ghost"
                disabled={forget.isPending}
                onClick={() => forget.mutate(doc.artifact_id)}
              >
                Remove from this list
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {forget.isError ? <Notice tone="danger">Not removed: {forget.error.message}</Notice> : null}
    </PaperSheet>
  );
}
