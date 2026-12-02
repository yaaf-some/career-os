import { useState } from 'react';
import { Input, Notice, SegmentedControl } from '@/components/ui';
import { useUnlock } from '../unlock';
import {
  CheckFailed,
  describeIntegrationError,
  useSaveIntegrationMutation,
  useTestSmtpMutation,
  type SettingsBody,
} from '../integrations';
import type { WizardDraft } from '../draft';
import { Field, StepFrame } from '../StepFrame';

/** "08:00" in this device's time zone as the server's `HH:MM` in UTC. */
export function localTimeToUtc(local: string, now: Date = new Date()): string {
  const [h, m] = local.split(':').map((n) => Number.parseInt(n, 10));
  const at = new Date(now);
  at.setHours(Number.isFinite(h) ? (h as number) : 8, Number.isFinite(m) ? (m as number) : 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
}

/** Step 3: one email a day, to you only. Reuses the mail login when it is the same provider. */
export function DigestStep({
  draft,
  update,
  onNext,
  onSkip,
  onBack,
}: {
  draft: WizardDraft;
  update: (patch: Partial<WizardDraft>) => void;
  onNext: () => void;
  onSkip: () => void;
  onBack: () => void;
}) {
  const test = useTestSmtpMutation();
  const save = useSaveIntegrationMutation();
  const { withUnlock } = useUnlock();
  const [time, setTime] = useState('08:00');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const address = draft.email.trim();
  const ready =
    draft.smtpHost.trim() !== '' && address !== '' && draft.imapUser.trim() !== '' && draft.appPassword !== '';

  const turnOn = async () => {
    setBusy(true);
    setError(null);
    const body: SettingsBody = {
      settings: {
        SMTP_HOST: draft.smtpHost.trim(),
        SMTP_PORT: draft.smtpPort.trim() || '587',
        SMTP_TLS_MODE: draft.smtpSecurity,
        SMTP_USER: (draft.smtpUser || draft.imapUser).trim(),
        SMTP_FROM: address,
        SMTP_TO: address,
        SMTP_DIGEST_ENABLED: 'true',
        SMTP_DIGEST_UTC: localTimeToUtc(time),
      },
      secrets: { SMTP_PASSWORD: draft.appPassword },
    };
    try {
      await withUnlock(async () => {
        const result = await test.mutateAsync(body);
        if (!result.ok) throw new CheckFailed(result.reason ?? 'The connection did not work.');
        await save.mutateAsync({ group: 'smtp', body });
      });
      setDone(true);
      onNext();
    } catch (err) {
      if ((err as { reason?: string }).reason === 'cancelled') return;
      setError(describeIntegrationError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <StepFrame
      title="A morning email"
      lead={`One short email a day to ${address || 'you'}, with replies waiting, today's events and new matches. It goes to you and nobody else.`}
      primary={{ label: 'Turn on', onClick: () => void turnOn(), disabled: !ready, busy }}
      onSkip={onSkip}
      onBack={onBack}
    >
      {!draft.appPassword ? (
        <Notice tone="warning">
          Connect your mail first, or enter the password again. The same app password usually works.
        </Notice>
      ) : null}
      <Field label="Send at" hint="Your local time.">
        <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </Field>
      <div className="space-y-3 rounded-md bg-raised p-3">
        <Field label="Outgoing server">
          <Input
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={draft.smtpHost}
            onChange={(e) => update({ smtpHost: e.target.value })}
          />
        </Field>
        <Field label="Port">
          <Input
            inputMode="numeric"
            value={draft.smtpPort}
            onChange={(e) => update({ smtpPort: e.target.value })}
          />
        </Field>
        <SegmentedControl
          ariaLabel="Connection security"
          fullWidth
          value={draft.smtpSecurity}
          onValueChange={(smtpSecurity) => update({ smtpSecurity })}
          options={[
            { value: 'starttls', label: 'STARTTLS' },
            { value: 'smtps', label: 'SSL' },
          ]}
        />
        {!draft.appPassword ? (
          <Field label="App password">
            <Input
              type="password"
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={draft.appPassword}
              onChange={(e) => update({ appPassword: e.target.value.replace(/\s+/g, '') })}
            />
          </Field>
        ) : null}
      </div>
      {done ? <Notice tone="success">The morning email is on.</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </StepFrame>
  );
}
