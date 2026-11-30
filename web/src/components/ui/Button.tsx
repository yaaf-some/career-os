import { Button as BaseButton } from '@base-ui/react/button';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'icon';

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary:
    'bg-accent-strong text-accent-ink border border-transparent hover:opacity-92',
  secondary:
    'bg-surface text-primary border border-hairline hover:bg-raised',
  ghost:
    'bg-transparent text-secondary border border-transparent hover:bg-raised hover:text-primary',
  danger:
    'bg-bad-soft text-bad border border-transparent hover:opacity-90',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  // min-height, not height: text can grow (OS text scale, WCAG text spacing).
  // Compact density shrinks these through --control-min-h(-sm).
  sm: 'min-h-control-sm px-3 py-1 text-xs gap-2 rounded-md',
  md: 'min-h-control px-4 py-2 text-sm gap-2 rounded-lg',
  icon: 'min-h-control-sm min-w-control-sm p-0 rounded-md',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <BaseButton
      type={type}
      className={cn(
        'tap-control inline-flex items-center justify-center font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-45 data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        BUTTON_STYLES[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    />
  );
}
