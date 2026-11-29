import { useState } from 'react';
import { InsetGroup, SegmentedControl, useToast } from '@/components/ui';
import { useTheme, type ThemePreference } from '@/lib/theme';
import { DENSITIES, readDensity, saveDensity, type Density } from './prefs';

const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

export function AppearanceSection() {
  const { preference, setPreference } = useTheme();
  const { showToast } = useToast();
  const [density, setDensity] = useState<Density>(readDensity);

  return (
    <InsetGroup label="Appearance" trailing="This device">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div>
          <div className="text-sm font-medium text-primary">Theme</div>
          <div className="text-xs text-muted">
            Warm Paper light or Monochrome dark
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

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div>
          <div className="text-sm font-medium text-primary">Density</div>
          <div className="text-xs text-muted">Compact fits more on each screen</div>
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
