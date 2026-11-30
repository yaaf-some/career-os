import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { cn } from '@/lib/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

/** One choice from a few. A radio group: Tab enters it, arrow keys move the choice. */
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
    <RadioGroup
      aria-label={ariaLabel}
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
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
      {options.map((opt) => (
        <Radio.Root
          key={opt.value}
          value={opt.value}
          nativeButton
          render={<button type="button" />}
          // The chosen segment has an accent edge (3:1), not only a faint fill.
          className="tap-control min-h-control-sm rounded-sm border border-transparent px-3 py-1 font-medium text-muted hover:text-primary focus-visible:outline-2 focus-visible:outline-accent data-[checked]:border-accent data-[checked]:bg-surface data-[checked]:text-primary"
        >
          {opt.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
