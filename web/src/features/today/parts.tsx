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
      className="tap-control flex min-h-control w-full items-center gap-3 rounded-md text-left hover:bg-raised"
    >
      <Monogram company={company} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-primary">{role}</span>
        <span className="block truncate text-xs text-muted">{company}</span>
      </span>
      {children}
      <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
    </button>
  );
}

export function Rows({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-hairline">{children}</ul>;
}

export function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted">{children}</p>;
}
