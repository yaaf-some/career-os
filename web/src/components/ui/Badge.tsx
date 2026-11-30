import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type BadgeVariant = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';

const BADGE_STYLES: Record<BadgeVariant, string> = {
  neutral: 'border-hairline bg-raised text-secondary',
  brand: 'border-transparent bg-accent-soft text-accent-strong',
  success: 'border-transparent bg-good-soft text-good',
  warning: 'border-transparent bg-warn-soft text-warn',
  danger: 'border-transparent bg-bad-soft text-bad',
};

export function Badge({
  variant = 'neutral',
  className,
  children,
}: {
  variant?: BadgeVariant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex min-h-6 items-center gap-1 rounded-full border px-2 text-xs font-medium',
        BADGE_STYLES[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
