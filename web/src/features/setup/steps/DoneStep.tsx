import { Check, Minus } from 'lucide-react';
import { Notice } from '@/components/ui';
import { useAlertsStatusQuery } from '@/features/settings/connections/alerts';
import { describeSetupError, useCompleteSetupMutation, useSetupStatusQuery } from '../api';
import { settingOf, useIntegrationsQuery } from '../integrations';
import { StepFrame } from '../StepFrame';
import { useUnlock } from '../unlock';

function Row({ done, label }: { done: boolean; label: string }) {
  return (
    <li className="flex items-center gap-3 px-4 py-row">
      {done ? (
        <Check aria-hidden="true" className="h-4 w-4 text-good" />
      ) : (
        <Minus aria-hidden="true" className="h-4 w-4 text-muted" />
      )}
      <span className="text-sm text-primary">{label}</span>
      <span className="ml-auto text-xs text-muted">{done ? 'On' : 'Skipped'}</span>
    </li>
  );
}

/** The last step: what is on, then home. Anything skipped lives in Settings. */
export function DoneStep({ onFinish, onBack }: { onFinish: () => void; onBack: () => void }) {
  const status = useSetupStatusQuery();
  const groups = useIntegrationsQuery();
  const alerts = useAlertsStatusQuery();
  const complete = useCompleteSetupMutation();
  const { withUnlock } = useUnlock();

  const mail = groups.data?.find((g) => g.name === 'mail')?.configured ?? false;
  const digest = settingOf(groups.data, 'smtp', 'SMTP_DIGEST_ENABLED')?.value === 'true';
  const calendar = groups.data?.find((g) => g.name === 'caldav')?.configured ?? false;
  const devices = (alerts.data?.subscriptionCount ?? 0) > 0;

  const finish = () => {
    // Marking setup complete needs the unlock. If it is not available, still go home.
    withUnlock(() => complete.mutateAsync()).then(onFinish, (err) => {
      if ((err as { reason?: string }).reason === 'cancelled') onFinish();
    });
  };

  return (
    <StepFrame
      title="You are set"
      lead="Anything you skipped is in Settings whenever you want it."
      primary={{ label: 'Open Today', onClick: finish, busy: complete.isPending }}
      onBack={onBack}
    >
      <ul className="paper-sheet divide-y divide-hairline overflow-hidden rounded-lg">
        <Row done={(status.data?.passkeyCount ?? 0) > 0} label="Passkey" />
        <Row done={mail} label="Mail" />
        <Row done={digest} label="Morning email" />
        <Row done={devices} label="Alerts on this device" />
        <Row done={calendar} label="Calendar and reminders" />
      </ul>
      {complete.isError ? <Notice tone="danger">{describeSetupError(complete.error)}</Notice> : null}
    </StepFrame>
  );
}
