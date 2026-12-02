import type { ComponentType } from 'react';
import { CaldavCard } from './CaldavCard';
import { DriveFoldersCard } from './DriveFoldersCard';
import { GoogleCard } from './GoogleCard';
import { OutsideWritesCard } from './OutsideWritesCard';

export { GoogleCallbackNotice } from './GoogleCallbackNotice';

export interface ConnectionCardEntry {
  id: string;
  Component: ComponentType;
}

/** Registry of Settings connection cards; add or remove a card in one line. */
export const CONNECTION_CARDS: readonly ConnectionCardEntry[] = [
  { id: 'settings-caldav', Component: CaldavCard },
  { id: 'settings-google', Component: GoogleCard },
  { id: 'settings-drive-folders', Component: DriveFoldersCard },
  { id: 'settings-outside-writes', Component: OutsideWritesCard },
];

export function ConnectionsSection() {
  return (
    <>
      {CONNECTION_CARDS.map(({ id, Component }) => (
        <div key={id} id={id} className="scroll-mt-4">
          <Component />
        </div>
      ))}
    </>
  );
}
