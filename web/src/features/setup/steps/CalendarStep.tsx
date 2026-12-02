import { CalendarDays, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button, ButtonLink, Notice } from '@/components/ui';
import { isStandalone } from '@/lib/push';
import {
  describeIntegrationError,
  useIntegrationsQuery,
  useProvisionCaldavMutation,
  type CaldavProvisioned,
} from '../integrations';
import { StepFrame } from '../StepFrame';
import { useUnlock } from '../unlock';

export const CALDAV_PROFILE_PATH = '/api/integrations/caldav/profile.mobileconfig';

/**
 * Step 5: interviews and follow-ups in Apple Calendar and Reminders. The app
 * makes the calendar login itself; the one thing it cannot do is publish the
 * calendar over https, which needs a single command on the Mac.
 */
export function CalendarStep({
  onNext,
  onSkip,
  onBack,
}: {
  onNext: () => void;
  onSkip: () => void;
  onBack: () => void;
}) {
  const groups = useIntegrationsQuery();
  const provision = useProvisionCaldavMutation();
  const { withUnlock } = useUnlock();
  const [made, setMade] = useState<CaldavProvisioned | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const already = groups.data?.find((g) => g.name === 'caldav')?.configured ?? false;
  const done = made !== null || already;

  const make = async () => {
    setError(null);
    try {
      setMade(await withUnlock(() => provision.mutateAsync()));
    } catch (err) {
      if ((err as { reason?: string }).reason !== 'cancelled') setError(describeIntegrationError(err));
    }
  };

  const copy = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.tailscaleCommand);
      setCopied(true);
    } catch {
      setError('Could not copy. Select the command and copy it by hand.');
    }
  };

  return (
    <StepFrame
      title="Calendar and reminders"
      lead="Interviews and follow-ups show up in Apple Calendar and Reminders on your phone."
      primary={
        done
          ? { label: 'Continue', onClick: onNext }
          : { label: 'Make calendar login', onClick: () => void make(), busy: provision.isPending, disabled: !groups.data }
      }
      onSkip={onSkip}
      onBack={onBack}
    >
      <div className="flex items-start gap-3 rounded-md bg-raised p-3">
        <CalendarDays aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-muted" />
        <p className="text-xs text-muted">
          This makes a private login for your own calendar server. The password stays on your Mac and
          is only used by the profile below.
        </p>
      </div>

      {made ? (
        <>
          <Notice tone="success">Calendar login made and checked.</Notice>
          <div className="space-y-2">
            <p className="text-sm text-primary">
              1. On your Mac, run this once so your phone can reach the calendar over https:
            </p>
            <div className="flex items-start gap-2 rounded-md bg-raised p-3">
              <code className="min-w-0 flex-1 break-words font-mono text-xs text-primary">
                {made.tailscaleCommand}
              </code>
              <Button variant="ghost" size="sm" aria-label="Copy command" onClick={() => void copy()}>
                <Copy aria-hidden="true" className="h-4 w-4" />
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </div>
        </>
      ) : already ? (
        <Notice tone="success">
          A calendar login is already set. You can add it to this phone again below.
        </Notice>
      ) : null}
      {done ? (
        <div className="space-y-2">
          <p className="text-sm text-primary">{made ? '2. ' : ''}Add the calendar to this phone:</p>
          <ButtonLink variant="secondary" href={CALDAV_PROFILE_PATH}>
            Download calendar profile
          </ButtonLink>
          {isStandalone() ? (
            <p className="text-xs text-muted">
              iOS installs profiles from Safari, not from the home screen app. If nothing happens,
              open this page in Safari and tap the button there.
            </p>
          ) : null}
          <p className="text-xs text-muted">
            Then open Settings, find Profile Downloaded, and tap Install.
          </p>
        </div>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </StepFrame>
  );
}
