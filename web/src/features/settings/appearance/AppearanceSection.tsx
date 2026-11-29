import { Check } from 'lucide-react';
import { useState } from 'react';
import { InsetGroup, SegmentedControl, useToast } from '@/components/ui';
import { useTheme, type ThemePreference } from '@/lib/theme';
import {
  ACCENTS,
  DENSITIES,
  readAccent,
  readDensity,
  saveAccent,
  saveDensity,
  type Accent,
  type Density,
} from './prefs';

const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

export function AppearanceSection() {
  const { preference, setPreference } = useTheme();
  const { showToast } = useToast();
  const [accent, setAccent] = useState<Accent>(readAccent);
  const [density, setDensity] = useState<Density>(readDensity);

  return (
    <InsetGroup label="Appearance" trailing="This device">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div>
          <div className="text-sm font-medium text-[var(--wp-ink)]">Theme</div>
          <div className="text-xs text-[var(--wp-muted)]">
            Warm Paper light or Warm Charcoal dark
          </div>
        </div>
        <SegmentedControl
          ariaLabel="Appearance theme"
          value={preference}
          onValueChange={(next) => {
            setPreference(next);
            showToast({ message: `Theme set to ${next}` });
          }}
          options={THEME_OPTIONS}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div>
          <div className="text-sm font-medium text-[var(--wp-ink)]">Accent color</div>
          <div className="text-xs text-[var(--wp-muted)]">
            {ACCENTS.find((a) => a.value === accent)?.label}
          </div>
        </div>
        <div role="radiogroup" aria-label="Accent color" className="flex gap-1">
          {ACCENTS.map((option) => {
            const selected = option.value === accent;
            return (
              <label
                key={option.value}
                title={option.label}
                className="relative flex h-11 w-11 cursor-pointer items-center justify-center"
              >
                <input
                  type="radio"
                  name="accent-color"
                  className="peer sr-only"
                  aria-label={option.label}
                  checked={selected}
                  onChange={() => {
                    setAccent(option.value);
                    saveAccent(option.value);
                  }}
                />
                <span
                  data-accent-swatch={option.value}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--wp-accent)] text-[var(--wp-accent-ink)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--wp-ink)]"
                >
                  {selected ? <Check className="h-4 w-4" /> : null}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div>
          <div className="text-sm font-medium text-[var(--wp-ink)]">Density</div>
          <div className="text-xs text-[var(--wp-muted)]">Compact fits more on each screen</div>
        </div>
        <SegmentedControl
          ariaLabel="Layout density"
          value={density}
          onValueChange={(next) => {
            setDensity(next);
            saveDensity(next);
          }}
          options={DENSITIES}
        />
      </div>
    </InsetGroup>
  );
}
