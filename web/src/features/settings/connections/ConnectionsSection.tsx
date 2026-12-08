import type { ComponentType } from 'react';
import { AiServerCard } from './AiServerCard';
import { AnthropicCard } from './AnthropicCard';
import { AlertsCard } from './AlertsCard';
import { CaldavCard } from './CaldavCard';
import { MailCard } from './MailCard';
import { AccountCard } from '@/features/setup/AccountCard';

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
  { id: 'settings-ai-server', Component: AiServerCard },
  { id: 'settings-ai-anthropic', Component: AnthropicCard },
  { id: 'settings-mail-alerts', Component: MailAlertsCards },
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
