import { cn } from '@/lib/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  ariaLabel,
  fullWidth = false,
  className,
}: {
  value: T;
  onValueChange: (next: T) => void;
  options: readonly SegmentedOption<T>[];
  ariaLabel?: string;
  fullWidth?: boolean;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        'rounded-md border border-hairline bg-canvas p-1 text-xs',
        fullWidth ? 'grid' : 'inline-flex items-center',
        className,
      )}
      style={
        fullWidth
          ? { gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))` }
          : undefined
      }
    >
      {options.map((opt) => {
        const selected = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              'tap-control min-h-control-sm rounded-md px-3 py-1 font-medium focus-visible:outline-2 focus-visible:outline-accent',
              selected
                ? 'bg-surface text-primary'
                : 'text-muted hover:text-primary',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
