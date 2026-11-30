import { Button as BaseButton } from '@base-ui/react/button';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'tonal' | 'ghost' | 'link' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'icon';

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary:
    'bg-accent-strong text-accent-ink border border-transparent hover:opacity-92',
  secondary:
    'bg-surface text-primary border border-hairline hover:bg-raised',
  // A filled, borderless control: use it inside a sheet.
  tonal:
    'bg-raised text-primary border border-transparent hover:text-accent-strong',
  ghost:
    'bg-transparent text-secondary border border-transparent hover:bg-raised hover:text-primary',
  link:
    'bg-transparent text-accent-strong border border-transparent hover:bg-raised',
  danger:
    'bg-bad-soft text-bad border border-transparent hover:opacity-90',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  // min-height, not height: text can grow (OS text scale, WCAG text spacing).
  // Compact density shrinks these through --control-min-h(-sm).
  sm: 'min-h-control-sm px-3 py-1 text-xs gap-2 rounded-md',
  md: 'min-h-control px-4 py-2 text-sm gap-2 rounded-md',
  icon: 'min-h-control-sm min-w-control-sm p-0 rounded-md',
};

/** The one button look, for elements that can't be `Button` or `ButtonLink`. */
export function buttonClass(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
  className?: string,
): string {
  return cn(
    'tap-control inline-flex items-center justify-center font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-45 data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
    BUTTON_STYLES[variant],
    BUTTON_SIZES[size],
    className,
  );
}

export function Button({
  variant,
  size,
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <BaseButton type={type} className={buttonClass(variant, size, className)} {...props} />
  );
}

/** A real link that looks like a button. Callers set `href`, `target` and `rel`. */
export function ButtonLink({
  variant,
  size,
  className,
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <a className={buttonClass(variant, size, className)} {...props}>
      {children}
    </a>
  );
}
