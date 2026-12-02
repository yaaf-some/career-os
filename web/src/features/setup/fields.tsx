import type { ComponentProps, ReactNode } from 'react';
import { Input, Notice, SegmentedControl } from '@/components/ui';
import type { PushSupport } from '@/lib/push';
import type { ProbeReport } from './integrations';
import { Field } from './StepFrame';

/** An email field: the right keyboard, no autocorrect. */
export function EmailInput(props: Omit<ComponentProps<typeof Input>, 'type'>) {
  return (
    <Input
      type="email"
      inputMode="email"
      autoComplete="email"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      {...props}
    />
  );
}

/** A login name field (the mail server's or the sending server's). */
export function UserNameField({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <Field label="User name">
      <Input
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/** What a passing mail test found. */
export function MailConnectedNotice({ report }: { report: ProbeReport }) {
  return (
    <Notice tone="success">
      Connected. Drafts go to {report.draftsFolder ?? 'Drafts'}; sent mail is read from{' '}
      {report.sentFolder ?? 'Sent'}.
    </Notice>
  );
}

/** Why alerts cannot be turned on here, if they cannot. */
export function PushSupportNotice({
  support,
  ending = '',
}: {
  support: PushSupport;
  /** Words after "from there", for where this appears (the wizard adds "to finish this step"). */
  ending?: string;
}) {
  if (support === 'needs-install') {
    return (
      <Notice tone="warning">
        On iPhone, alerts work from the installed app. Tap Share, then Add to Home Screen, and open
        Career OS from there{ending}.
      </Notice>
    );
  }
  if (support === 'unsupported') {
    return <Notice tone="warning">This browser cannot receive alerts. Use the installed iPhone app.</Notice>;
  }
  return null;
}

/** The password field for a mail login. Pasting works; spaces are removed. */
export function AppPasswordField({
  value,
  onChange,
  hint = 'Not your normal password. Pasting works; spaces are removed.',
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  hint?: string;
  placeholder?: string;
}) {
  return (
    <Field label="App password" hint={hint}>
      <Input
        type="password"
        autoComplete="current-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\s+/g, ''))}
      />
    </Field>
  );
}

/** Where the mailbox lives: the wizard's "Edit server details" and the Mail sheet. */
export function ImapServerFields({
  host,
  port,
  user,
  onHost,
  onPort,
  onUser,
}: {
  host: string;
  port: string;
  user: string;
  onHost: (next: string) => void;
  onPort: (next: string) => void;
  onUser: (next: string) => void;
}) {
  return (
    <div className="space-y-3 rounded-md bg-raised p-3">
      <Field label="Mail server">
        <Input
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={host}
          onChange={(e) => onHost(e.target.value)}
        />
      </Field>
      <Field label="Port">
        <Input inputMode="numeric" value={port} onChange={(e) => onPort(e.target.value)} />
      </Field>
      <UserNameField value={user} onChange={onUser} />
    </div>
  );
}

/** The outgoing server for the morning email, without the login. */
export function SmtpServerFields({
  host,
  port,
  security,
  onHost,
  onPort,
  onSecurity,
  children,
}: {
  host: string;
  port: string;
  security: 'starttls' | 'smtps';
  onHost: (next: string) => void;
  onPort: (next: string) => void;
  onSecurity: (next: 'starttls' | 'smtps') => void;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-3 rounded-md bg-raised p-3">
      <Field label="Outgoing server">
        <Input
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={host}
          onChange={(e) => onHost(e.target.value)}
        />
      </Field>
      <Field label="Port">
        <Input inputMode="numeric" value={port} onChange={(e) => onPort(e.target.value)} />
      </Field>
      <SegmentedControl
        ariaLabel="Connection security"
        fullWidth
        value={security}
        onValueChange={onSecurity}
        options={[
          { value: 'starttls', label: 'STARTTLS' },
          { value: 'smtps', label: 'SSL' },
        ]}
      />
      {children}
    </div>
  );
}
