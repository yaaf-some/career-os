import { useNavigate } from '@tanstack/react-router';
import { Button, Card } from '@/components/ui';
import { useSetupStatusQuery } from './api';
import { SETUP_DISMISSED_KEY } from './SetupView';

function dismissed(): boolean {
  try {
    return window.localStorage.getItem(SETUP_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The first visit with no account shows a plain offer to set up, not a wall.
 * "Not now" is remembered on this device; Settings → Account still has it.
 */
export function FirstRunOffer() {
  const status = useSetupStatusQuery();
  const navigate = useNavigate();
  if (!status.data || status.data.accountClaimed || dismissed()) return null;
  return (
    <Card
      data-testid="first-run-offer"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4"
    >
      <p className="text-sm text-primary">
        Set up Career OS: a passkey, your mail and alerts. It takes a few minutes.
      </p>
      <Button variant="primary" size="sm" onClick={() => void navigate({ to: '/setup' })}>
        Start setup
      </Button>
    </Card>
  );
}
