import { useState } from 'react';
import { InsetGroup, SegmentedControl } from '@/components/ui';
import { useTheme, type ThemePreference } from '@/lib/theme';
import { AccentPicker } from './AccentPicker';
import { DENSITIES, readDensity, saveDensity, type Density } from './prefs';

const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

export function AppearanceSection() {
  const { preference, setPreference } = useTheme();
  const [density, setDensity] = useState<Density>(readDensity);

  return (
    <InsetGroup label="Appearance" trailing="This device">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div>
          <div className="text-sm font-medium text-primary">Theme</div>
          <div className="text-xs text-muted">
            Light, dark, or follow the system
          </div>
        </div>
        <SegmentedControl
          ariaLabel="Appearance theme"
          value={preference}
          onValueChange={setPreference}
          options={THEME_OPTIONS}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div>
          <div className="text-sm font-medium text-primary">Accent</div>
          <div className="text-xs text-muted">Tints the frame, the current tab and the main button</div>
        </div>
        <AccentPicker />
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
