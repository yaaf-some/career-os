import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { cn } from '@/lib/cn';
import type { SegmentedOption } from './SegmentedControl';

/**
 * One colour from a few presets, as a radio group of round swatches. Each
 * swatch carries `data-accent-swatch`, which index.css maps to that preset's
 * `--accent`, so it shows its own colour whatever the page's accent is.
 */
export function SwatchPicker<T extends string>({
  value,
  onValueChange,
  options,
  ariaLabel,
  className,
}: {
  value: T;
  onValueChange: (next: T) => void;
  options: readonly SegmentedOption<T>[];
  ariaLabel: string;
  className?: string;
}) {
  return (
    <RadioGroup
      aria-label={ariaLabel}
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className={cn('inline-flex items-center gap-2', className)}
    >
      {options.map((opt) => (
        <Radio.Root
          key={opt.value}
          value={opt.value}
          nativeButton
          render={<button type="button" />}
          aria-label={opt.label}
          data-accent-swatch={opt.value}
          className="tap-control hit-target grid size-8 place-items-center rounded-full border-2 border-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-[checked]:border-primary"
        >
          <span aria-hidden="true" className="size-6 rounded-full bg-accent" />
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
