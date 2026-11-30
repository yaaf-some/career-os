import { cn } from '@/lib/cn';

/**
 * One muted mono line saying where a fact came from, using data already on
 * screen. It renders nothing without a real source.
 */
export function SourceLine({
  source,
  detail,
  className,
}: {
  source: string | null | undefined;
  detail?: string | null;
  className?: string;
}) {
  if (!source) return null;
  return (
    <p className={cn('font-mono-meta break-words text-xs text-muted', className)}>
      {detail ? `${source} · ${detail}` : source}
    </p>
  );
}
