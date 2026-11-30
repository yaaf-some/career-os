import { Select as BaseSelect } from '@base-ui/react/select';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

export function Select<T extends string>({
  value,
  onValueChange,
  options,
  ariaLabel,
  placeholder = 'Select…',
  disabled = false,
  size = 'md',
  className,
}: {
  value: T;
  onValueChange: (next: T) => void;
  options: readonly SelectOption<T>[];
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  /** `md` lines up with inputs, `sm` with small buttons. */
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <BaseSelect.Root
      // Without `items`, the trigger shows the raw value instead of its label.
      items={options as SelectOption<T>[]}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next != null) onValueChange(next as T);
      }}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        className={cn(
          'tap-control inline-flex items-center justify-between gap-2 rounded-md border border-hairline bg-surface px-3 text-xs font-medium text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50',
          size === 'sm' ? 'min-h-control-sm' : 'min-h-control',
          className,
        )}
      >
        <BaseSelect.Value placeholder={placeholder} />
        <BaseSelect.Icon className="text-muted">
          <ChevronDown className="h-3.5 w-3.5" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={6} align="start" className="z-50">
          <BaseSelect.Popup className="paper-floating min-w-[160px] rounded-lg p-1 text-xs outline-none">
            <BaseSelect.List className="space-y-1">
              {options.map((opt) => (
                <BaseSelect.Item
                  key={opt.value}
                  value={opt.value}
                  className="flex min-h-control-sm cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-primary outline-none select-none data-[highlighted]:bg-raised data-[selected]:font-medium"
                >
                  <BaseSelect.ItemText>{opt.label}</BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className="text-accent-strong">
                    <Check className="h-3.5 w-3.5" />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
