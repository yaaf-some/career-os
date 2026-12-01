import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/** Floating Tier 3 frosted pill (owns `.glass` inside `components/ui/`). */
export function GlassPill({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('glass inline-flex items-center rounded-full', className)}
      {...props}
    />
  );
}

/** Floating action bar (`glass` on mobile chrome; neutral card surface inline). */
export function FloatingBar({
  glass = true,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { glass?: boolean }) {
  return (
    <div
      className={cn(glass ? 'glass rounded-xl' : 'paper-sheet rounded-lg', className)}
      {...props}
    />
  );
}
