import type { ComponentType } from 'react';
import { AlertsCard } from './AlertsCard';
import { CaldavCard } from './CaldavCard';
import { GoogleCard } from './GoogleCard';
import { MailCard } from './MailCard';
import { OutsideWritesCard } from './OutsideWritesCard';
import { AccountCard } from '@/features/setup/AccountCard';

export { GoogleCallbackNotice } from './GoogleCallbackNotice';

export interface ConnectionCardEntry {
  id: string;
  Component: ComponentType;
}

/** Apple Mail and the alerts that grow out of it sit together. */
function MailAlertsCards() {
  return (
    <div className="space-y-6">
      <MailCard />
      <AlertsCard />
    </div>
  );
}

/** Registry of Settings connection cards; add or remove a card in one line. */
export const CONNECTION_CARDS: readonly ConnectionCardEntry[] = [
  { id: 'settings-account', Component: AccountCard },
  { id: 'settings-caldav', Component: CaldavCard },
  { id: 'settings-mail-alerts', Component: MailAlertsCards },
  { id: 'settings-google', Component: GoogleCard },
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
