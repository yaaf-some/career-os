import { useState } from 'react';
import { Input, Notice, Switch } from '@/components/ui';
import { EmailInput, SmtpServerFields, UserNameField } from '@/features/setup/fields';
import { useTestSmtpMutation, type GroupView, type SettingsBody } from '@/features/setup/integrations';
import { Field } from '@/features/setup/StepFrame';
import { DEFAULT_DIGEST_LOCAL, localTimeToUtc, utcTimeToLocal } from '@/features/setup/time';
import { SourceNote } from './EditButton';
import { EditForm, IntegrationSheet, SavedPasswordField } from './EditSheet';
import { plainBody, settingIn, sourceLabel, valueOf } from './helpers';
import { useConnectionEdit } from './useConnectionEdit';

const isTrue = (v: string) => /^(true|1|yes|on)$/i.test(v.trim());

function DigestForm({ group, onClose }: { group: GroupView | undefined; onClose: () => void }) {
  const test = useTestSmtpMutation();
  const enabledValue = valueOf(group, 'SMTP_DIGEST_ENABLED');
  // A first-time setup starts with the email on; an existing one keeps its choice.
  const [enabled, setEnabled] = useState(enabledValue ? isTrue(enabledValue) : !group?.configured);
  const [to, setTo] = useState(valueOf(group, 'SMTP_TO'));
  // Unset defaults to 08:00 in this device's local time zone, matching the setup wizard.
  const savedUtc = valueOf(group, 'SMTP_DIGEST_UTC');
  const [time, setTime] = useState(savedUtc ? utcTimeToLocal(savedUtc) : DEFAULT_DIGEST_LOCAL);
  const [host, setHost] = useState(valueOf(group, 'SMTP_HOST'));
  const [port, setPort] = useState(valueOf(group, 'SMTP_PORT') || '587');
  const [security, setSecurity] = useState<'starttls' | 'smtps'>(
    valueOf(group, 'SMTP_TLS_MODE') === 'smtps' ? 'smtps' : 'starttls',
  );
  const [user, setUser] = useState(valueOf(group, 'SMTP_USER'));
  const [from, setFrom] = useState(valueOf(group, 'SMTP_FROM'));
  // Never filled in: empty means "keep what is saved".
  const [password, setPassword] = useState('');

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
  const { report, error, form } = useConnectionEdit({
    group: 'smtp',
    test,
    body,
    savedMessage: 'Morning email saved',
    incomplete: host.trim() === '' || to.trim() === '',
    onClose,
  });

  return (
    <EditForm {...form}>
      <SourceNote label={sourceLabel(group)} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-primary">Send the morning email</span>
        <Switch ariaLabel="Send the morning email" checked={enabled} onCheckedChange={setEnabled} />
      </div>
      <Field label="Send to" hint="Goes to this address and nobody else.">
        <EmailInput value={to} onChange={(e) => setTo(e.target.value)} />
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
        <UserNameField value={user} onChange={setUser} />
        <Field label="From address" hint="Leave empty to use the address above.">
          {/* A sender address is not the user's contact email, so do not offer the email autofill. */}
          <EmailInput autoComplete="off" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
      </SmtpServerFields>
      <SavedPasswordField
        setting={settingIn(group, 'SMTP_PASSWORD')}
        value={password}
        onChange={setPassword}
      />
      {report ? <Notice tone="success">Connected. Nothing was sent.</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </EditForm>
  );
}

/** Settings → Morning email: the daily digest, edited in place. */
export function DigestEditSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <IntegrationSheet
      open={open}
      onClose={onClose}
      title="Morning email"
      description="One short email a day with replies waiting, today's events and new matches. It goes to you and nobody else."
      group="smtp"
    >
      {(group) => <DigestForm group={group} onClose={onClose} />}
    </IntegrationSheet>
  );
}
