import { Badge } from '@/components/ui';
import { formatWhen, versionName, type TailorVersion } from './api';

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
        Versions · every run and manual draft is kept
      </h3>
      <ul className="space-y-2">
        {versions.map((version) => {
          const selected = version.id === selectedId;
          const edited = version.has_resume_edits || version.has_cover_letter_edits;
          const isManual = version.provider === 'manual';
          return (
            <li key={version.id}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(version.id)}
                className={`tap-control flex w-full items-start gap-3 rounded-lg border p-3 text-left ${
                  selected ? 'border-accent bg-accent-soft' : 'border-hairline bg-surface'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`font-mono-meta grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-medium ${
                    selected ? 'bg-accent-strong text-accent-ink' : 'bg-raised text-secondary'
                  }`}
                >
                  v{version.number}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-medium text-primary">
                      {versionName(version)}
                    </span>
                    {isManual ? <Badge variant="neutral">Manual</Badge> : null}
                    {edited ? <Badge variant="success">Edited</Badge> : null}
                    {version.grounding_flags.length > 0 ? (
                      <Badge variant="warning">Flagged</Badge>
                    ) : null}
                  </span>
                  <span className="mt-1 block break-words text-xs text-muted">
                    {formatWhen(version.updated_at ?? version.created_at)} ·{' '}
                    {isManual ? 'Manual draft' : version.model}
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
