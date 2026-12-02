import { Bell } from 'lucide-react';
import { Button, Notice } from '@/components/ui';
import { StepFrame } from '../StepFrame';
import { useAlertsSetup } from '../useAlertsSetup';

/**
 * Step 4: alerts on this phone. Two taps on purpose: making the keys may ask
 * for the passkey first, and iOS only shows its notification prompt for a
 * tap that happens straight away.
 */
export function AlertsStep({
  onNext,
  onSkip,
  onBack,
}: {
  onNext: () => void;
  onSkip: () => void;
  onBack: () => void;
}) {
  const { data, support, hasKeys, subscribed, tested, busy, error, makeKeys, allow, sendTest } =
    useAlertsSetup();

  const primary = !hasKeys
    ? { label: 'Make alert keys', onClick: () => void makeKeys(), disabled: !data }
    : !subscribed
      ? { label: 'Allow alerts here', onClick: () => void allow(), disabled: support !== 'supported' }
      : tested
        ? { label: 'Continue', onClick: onNext }
        : { label: 'Send a test alert', onClick: () => void sendTest() };

  return (
    <StepFrame
      title="Alerts on this phone"
      lead="A quiet nudge when a recruiter replies, an interview is an hour away, or a strong match arrives."
      primary={{ ...primary, busy }}
      onSkip={onSkip}
      onBack={onBack}
    >
      <div className="flex items-start gap-3 rounded-md bg-raised p-3">
        <Bell aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-muted" />
        <p className="text-xs text-muted">
          Alerts carry only a short line, never a job description or an email. You can choose which
          kinds you get in Settings.
        </p>
      </div>
      {support === 'needs-install' ? (
        <Notice tone="warning">
          On iPhone, alerts work from the installed app. Tap Share, then Add to Home Screen, and open
          Career OS from there to finish this step.
        </Notice>
      ) : support === 'unsupported' ? (
        <Notice tone="warning">This browser cannot receive alerts. Use the installed iPhone app.</Notice>
      ) : null}
      {hasKeys && !subscribed && support === 'supported' ? (
        <Notice tone="success">Keys are ready. The next tap asks to allow notifications.</Notice>
      ) : null}
      {subscribed && !tested ? (
        <Notice tone="success">This device is set up. Send a test to see it arrive.</Notice>
      ) : null}
      {tested ? (
        <Notice tone="success">Test sent. It should show up on this device in a moment.</Notice>
      ) : null}
      {subscribed && !tested ? (
        <Button variant="link" size="sm" onClick={onNext}>
          Skip the test
        </Button>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </StepFrame>
  );
}
