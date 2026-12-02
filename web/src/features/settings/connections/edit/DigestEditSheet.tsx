import { useState } from 'react';
import { Input, Notice, Switch, useToast } from '@/components/ui';
import { AppPasswordField, SmtpServerFields } from '@/features/setup/fields';
import {
  CheckFailed,
  useIntegrationsQuery,
  useSaveIntegrationMutation,
  useTestSmtpMutation,
  type GroupView,
  type SettingsBody,
} from '@/features/setup/integrations';
import { Field } from '@/features/setup/StepFrame';
import { localTimeToUtc, utcTimeToLocal } from '@/features/setup/steps/DigestStep';
import { EditForm, EditSheet, EditSheetPending } from './EditSheet';
import { groupOf, plainBody, secretHint, settingIn, sourceLabel, valueOf } from './helpers';
import { useEditRunner } from './useEditRunner';

const isTrue = (v: string) => /^(true|1|yes|on)$/i.test(v.trim());

function DigestForm({ group, onClose }: { group: GroupView | undefined; onClose: () => void }) {
  const test = useTestSmtpMutation();
  const save = useSaveIntegrationMutation();
  const { showToast } = useToast();
  const { run, error, running, busy } = useEditRunner();
  const enabledValue = valueOf(group, 'SMTP_DIGEST_ENABLED');
  // A first-time setup starts with the email on; an existing one keeps its choice.
  const [enabled, setEnabled] = useState(enabledValue ? isTrue(enabledValue) : !group?.configured);
  const [to, setTo] = useState(valueOf(group, 'SMTP_TO'));
  const [time, setTime] = useState(utcTimeToLocal(valueOf(group, 'SMTP_DIGEST_UTC') || '08:00'));
  const [host, setHost] = useState(valueOf(group, 'SMTP_HOST'));
  const [port, setPort] = useState(valueOf(group, 'SMTP_PORT') || '587');
  const [security, setSecurity] = useState<'starttls' | 'smtps'>(
    valueOf(group, 'SMTP_TLS_MODE') === 'smtps' ? 'smtps' : 'starttls',
  );
  const [user, setUser] = useState(valueOf(group, 'SMTP_USER'));
  const [from, setFrom] = useState(valueOf(group, 'SMTP_FROM'));
  // Never filled in: empty means "keep what is saved".
  const [password, setPassword] = useState('');
  const [tested, setTested] = useState(false);

  const body = (): SettingsBody => ({
    settings: plainBody(group, {
      SMTP_HOST: host.trim(),
      SMTP_PORT: port.trim() || '587',
      SMTP_TLS_MODE: security,
      SMTP_USER: user.trim(),
      SMTP_FROM: from.trim() || to.trim(),
      SMTP_TO: to.trim(),
      SMTP_DIGEST_ENABLED: enabled ? 'true' : 'false',
      SMTP_DIGEST_UTC: localTimeToUtc(time),
    }),
    secrets: password ? { SMTP_PASSWORD: password } : {},
  });

  const doTest = async () => {
    setTested(false);
    const result = await run('test', async () => {
      const r = await test.mutateAsync(body());
      if (!r.ok) throw new CheckFailed(r.reason ?? 'The connection did not work.');
      return r;
    });
    if (result) setTested(true);
  };

  const doSave = async () => {
    const saved = await run('save', () => save.mutateAsync({ group: 'smtp', body: body() }));
    if (saved) {
      showToast({ tone: 'success', message: 'Morning email saved' });
      onClose();
    }
  };

  const incomplete = host.trim() === '' || to.trim() === '';
  const label = sourceLabel(group);
  return (
    <EditForm
      busy={busy}
      onCancel={onClose}
      primary={{
        label: running === 'save' ? 'Saving…' : 'Save',
        onClick: () => void doSave(),
        disabled: incomplete,
      }}
      test={{
        label: running === 'test' ? 'Testing…' : 'Test',
        onClick: () => void doTest(),
        disabled: incomplete,
      }}
    >
      {label ? <p className="text-xs text-muted">{label}</p> : null}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-primary">Send the morning email</span>
        <Switch ariaLabel="Send the morning email" checked={enabled} onCheckedChange={setEnabled} />
      </div>
      <Field label="Send to" hint="Goes to this address and nobody else.">
        <Input
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </Field>
      <Field label="Send at" hint="Your local time.">
        <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </Field>
      <SmtpServerFields
        host={host}
        port={port}
        security={security}
        onHost={setHost}
        onPort={setPort}
        onSecurity={setSecurity}
      >
        <Field label="User name">
          <Input
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={user}
            onChange={(e) => setUser(e.target.value)}
          />
        </Field>
        <Field label="From address" hint="Leave empty to use the address above.">
          <Input
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
      </SmtpServerFields>
      <AppPasswordField
        value={password}
        onChange={setPassword}
        placeholder={settingIn(group, 'SMTP_PASSWORD')?.set ? 'Saved' : undefined}
        hint={secretHint(settingIn(group, 'SMTP_PASSWORD'))}
      />
      {tested ? <Notice tone="success">Connected. Nothing was sent.</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </EditForm>
  );
}

/** Settings → Morning email: the daily digest, edited in place. */
export function DigestEditSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const integrations = useIntegrationsQuery();
  return (
    <EditSheet
      open={open}
      onClose={onClose}
      title="Morning email"
      description="One short email a day with replies waiting, today's events and new matches. It goes to you and nobody else."
    >
      {integrations.data ? (
        <DigestForm group={groupOf(integrations.data, 'smtp')} onClose={onClose} />
      ) : (
        <EditSheetPending error={integrations.error} onClose={onClose} />
      )}
    </EditSheet>
  );
}
