import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function PaperSheet({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'paper-sheet rounded-lg text-primary',
        className,
      )}
      {...props}
    />
  );
}

export function InsetGroup({
  label,
  trailing,
  className,
  children,
}: {
  label?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn('space-y-2', className)}>
      {label || trailing ? (
        <div className="flex items-center justify-between px-1 text-xs font-medium text-muted">
          <div>{label}</div>
          {trailing ? <div className="font-mono-meta">{trailing}</div> : null}
        </div>
      ) : null}
      <div className="paper-sheet divide-y divide-hairline overflow-hidden rounded-lg">
        {children}
      </div>
    </section>
  );
}
