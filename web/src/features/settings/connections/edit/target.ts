import { createContext, useContext } from 'react';

/** Which Settings row has its edit sheet open: `/settings?edit=mail|digest|alerts`. */
export type EditTarget = 'mail' | 'digest' | 'alerts';

const TARGETS: readonly EditTarget[] = ['mail', 'digest', 'alerts'];

/** Anything else in the address (a typo, an old link) means no sheet. */
export function toEditTarget(value: unknown): EditTarget | undefined {
  return TARGETS.find((t) => t === value);
}

interface SettingsEditApi {
  open: (target: EditTarget) => void;
}

/** Settings provides this; a card rendered on its own has no sheet to open and shows no button. */
export const SettingsEditContext = createContext<SettingsEditApi | null>(null);

export function useSettingsEdit(): SettingsEditApi | null {
  return useContext(SettingsEditContext);
}
