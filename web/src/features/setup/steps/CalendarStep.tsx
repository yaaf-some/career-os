import { CalendarDays, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button, ButtonLink, Notice } from '@/components/ui';
import { isStandalone } from '@/lib/push';
import { useIntegrationsQuery } from '../integrations';
import { StepFrame } from '../StepFrame';

export const CALDAV_PROFILE_PATH = '/api/integrations/caldav/profile.mobileconfig';
/** Run once on the Mac that hosts the app; it makes the calendar login and hands it to the app. */
export const CALDAV_INIT_COMMAND = 'scripts/rustical-init.sh';
/** Makes the calendar reachable over https on the tailnet; Apple Calendar needs https. */
export const TAILSCALE_COMMAND = 'tailscale serve --bg --https=5232 http://127.0.0.1:5232';

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-2 rounded-md bg-raised p-3">
        <code className="min-w-0 flex-1 break-words font-mono text-xs text-primary">{command}</code>
        <Button variant="ghost" size="sm" aria-label={`Copy ${command}`} onClick={() => void copy()}>
          <Copy aria-hidden="true" className="h-4 w-4" />
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {failed ? <p className="text-xs text-muted">Could not copy. Select the command and copy it by hand.</p> : null}
    </div>
  );
}

/**
 * Step 5: interviews and follow-ups in Apple Calendar and Reminders. The
 * calendar server is made on the Mac (a phone cannot start containers), so
 * this step shows the commands and then the profile for the phone.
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
  const configured = groups.data?.find((g) => g.name === 'caldav')?.configured ?? false;

  return (
    <StepFrame
      title="Calendar and reminders"
      lead="Interviews and follow-ups show up in Apple Calendar and Reminders on your phone."
      primary={
        configured
          ? { label: 'Continue', onClick: onNext }
          : { label: 'Check again', onClick: () => void groups.refetch(), busy: groups.isFetching }
      }
      onSkip={onSkip}
      onBack={onBack}
    >
      <div className="flex items-start gap-3 rounded-md bg-raised p-3">
        <CalendarDays aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-muted" />
        <p className="text-xs text-muted">
          Your calendar server runs next to the app. Setting it up needs one command on the Mac, because
          a phone cannot start it. The login never leaves your machines.
        </p>
      </div>

      {!configured ? (
        <div className="space-y-2">
          <p className="text-sm text-primary">1. On your Mac, in the Career OS folder, run:</p>
          <CopyCommand command={CALDAV_INIT_COMMAND} />
          <p className="text-xs text-muted">It makes the login and gives it to the app. Then tap Check again.</p>
        </div>
      ) : (
        <>
          <Notice tone="success">The calendar server is set up.</Notice>
          <div className="space-y-2">
            <p className="text-sm text-primary">
              1. Once, on your Mac, so your phone can reach the calendar over https:
            </p>
            <CopyCommand command={TAILSCALE_COMMAND} />
          </div>
          <div className="space-y-2">
            <p className="text-sm text-primary">2. Add the calendar to this phone:</p>
            <ButtonLink variant="secondary" href={CALDAV_PROFILE_PATH}>
              Download calendar profile
            </ButtonLink>
            {isStandalone() ? (
              <p className="text-xs text-muted">
                iOS installs profiles from Safari, not from the home screen app. If nothing happens, open this
                page in Safari and tap the button there.
              </p>
            ) : null}
            <p className="text-xs text-muted">
              Then open Settings, find Profile Downloaded, and tap Install.
            </p>
          </div>
        </>
      )}
    </StepFrame>
  );
}
