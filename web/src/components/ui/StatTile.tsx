import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

const DOTS = {
  warn: 'bg-warn',
  saved: 'bg-stage-saved',
} as const;

/**
 * One number with a label. Clickable with `onClick`. Give it a `dot` only when
 * the number really carries that status or stage.
 */
export function StatTile({
  label,
  value,
  dot,
  active = false,
  onClick,
}: {
  label: string;
  value: ReactNode;
  dot?: keyof typeof DOTS;
  active?: boolean;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      aria-pressed={onClick ? active : undefined}
      onClick={onClick}
      className={cn(
        'rounded-lg border bg-raised px-3 py-3 text-left',
        active ? 'border-accent' : 'border-transparent',
        onClick && 'tap-control',
      )}
    >
      <div className="font-mono-meta text-2xl font-medium leading-none text-primary">
        {value}
      </div>
      <div className="mt-2 flex items-center gap-2 text-xs font-medium text-secondary">
        {dot ? (
          <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', DOTS[dot])} />
        ) : null}
        <span>{label}</span>
      </div>
    </Tag>
  );
}
