import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Monogram } from '@/components/ui';

/** The part of a row that opens the job. */
export function RowTitle({
  company,
  role,
  onOpen,
  children,
}: {
  company: string;
  role: string;
  onOpen: () => void;
  /** A badge or score shown at the end. */
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="tap-control flex min-h-11 w-full items-center gap-3 rounded-[10px] text-left hover:bg-[var(--wp-raised)]"
    >
      <Monogram company={company} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[var(--wp-ink)]">{role}</span>
        <span className="block truncate text-xs text-[var(--wp-muted)]">{company}</span>
      </span>
      {children}
      <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--wp-muted)]" />
    </button>
  );
}

export function Rows({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-[var(--wp-hairline)]">{children}</ul>;
}

export function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-xs text-[var(--wp-muted)]">{children}</p>;
}
