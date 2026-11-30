import { useState } from 'react';
import { SwatchPicker } from '@/components/ui';
import { ACCENTS, readAccent, saveAccent, type Accent } from './prefs';

/** The workspace accent (EVO-22), stored per device. */
export function AccentPicker() {
  const [accent, setAccent] = useState<Accent>(readAccent);
  return (
    <SwatchPicker
      ariaLabel="Accent colour"
      value={accent}
      onValueChange={(next) => {
        setAccent(next);
        saveAccent(next);
      }}
      options={ACCENTS}
    />
  );
}
