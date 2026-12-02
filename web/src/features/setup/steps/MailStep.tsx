import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Button, Input, Notice } from '@/components/ui';
import { useUnlock } from '../unlock';
import {
  CheckFailed,
  describeIntegrationError,
  useDetectMailMutation,
  useSaveIntegrationMutation,
  useTestMailMutation,
  type ProbeReport,
  type SettingsBody,
} from '../integrations';
import { Field, StepFrame } from '../StepFrame';
import type { WizardDraft } from '../draft';

function loginFor(email: string, form: 'address' | 'local-part' | undefined): string {
  if (form === 'local-part') return email.split('@')[0] ?? email;
  return email;
}

/** The other way to write the same login: the full address or just the name. */
function otherLogin(email: string, current: string): string {
  const name = email.split('@')[0] ?? email;
  return current === email ? name : email;
}

/** Step 2: the mailbox. Finds the server from the address, tests it, then saves. */
export function MailStep({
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
  const detect = useDetectMailMutation();
  const test = useTestMailMutation();
  const save = useSaveIntegrationMutation();
  const { withUnlock } = useUnlock();
  const [showServer, setShowServer] = useState(false);
  const [report, setReport] = useState<ProbeReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const detected = draft.detected;
  const found = detected !== null || draft.manual;
  const email = draft.email.trim();

  const find = async () => {
    setError(null);
    try {
      const settings = await detect.mutateAsync(email);
      update({
        detected: settings,
        manual: settings === null,
        ...(settings
          ? {
              imapHost: settings.imapHost,
              imapPort: String(settings.imapPort),
              imapUser: loginFor(email, settings.login),
              smtpUser: loginFor(email, settings.smtpLogin),
              smtpHost: settings.smtpHost,
              smtpPort: String(settings.smtpPort),
              smtpSecurity: settings.smtpSecurity,
            }
          : { imapUser: email, smtpUser: '', imapPort: '993' }),
      });
    } catch (err) {
      setError(describeIntegrationError(err));
    }
  };

  const connect = async () => {
    setBusy(true);
    setError(null);
    setReport(null);
    const bodyFor = (user: string): SettingsBody => ({
      settings: {
        IMAP_HOST: draft.imapHost.trim(),
        IMAP_PORT: draft.imapPort.trim() || '993',
        IMAP_USER: user,
      },
      secrets: draft.appPassword ? { IMAP_PASSWORD: draft.appPassword } : {},
    });
    try {
      await withUnlock(async () => {
        let user = draft.imapUser.trim();
        let result = await test.mutateAsync(bodyFor(user));
        // Some providers (iCloud) take the name or the full address; if the
        // first is refused, try the other once before giving up.
        if (!result.ok && result.failure === 'login' && detected?.alternateLogin) {
          const other = otherLogin(email, user);
          const second = await test.mutateAsync(bodyFor(other));
          if (second.ok) {
            user = other;
            result = second;
            update({ imapUser: other });
          }
        }
        setReport(result);
        if (!result.ok) throw new CheckFailed(result.reason ?? 'The connection did not work.');
        await save.mutateAsync({ group: 'mail', body: bodyFor(user) });
      });
      onNext();
    } catch (err) {
      if ((err as { reason?: string }).reason === 'cancelled') return;
      setError(describeIntegrationError(err));
    } finally {
      setBusy(false);
    }
  };

  const ready =
    draft.imapHost.trim() !== '' && draft.imapUser.trim() !== '' && draft.appPassword !== '';

  return (
    <StepFrame
      title="Connect your mail"
      lead="Career OS reads replies and saves drafts in your own mailbox. It never sends mail to anyone."
      primary={
        found
          ? { label: 'Connect', onClick: () => void connect(), disabled: !ready, busy }
          : {
              label: 'Find settings',
              onClick: () => void find(),
              disabled: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
              busy: detect.isPending,
            }
      }
      onSkip={onSkip}
      onBack={onBack}
    >
      <Field label="Email address" hint="Only the part after the @ is used to look up your server.">
        <Input
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={draft.email}
          onChange={(e) => update({ email: e.target.value, detected: null, manual: false })}
        />
      </Field>

      {found ? (
        <>
          {detected?.provider ? (
            <Notice tone="success">
              Found the settings for {detected.provider}.{' '}
              {detected.note ?? ''}
            </Notice>
          ) : detected ? (
            <Notice tone="success">Found your mail provider&apos;s settings.</Notice>
          ) : (
            <Notice tone="warning">
              Could not find settings for this address. Enter your server below.
            </Notice>
          )}
          <Field
            label="App password"
            hint="Not your normal password. Pasting works; spaces are removed."
          >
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
          {detected?.appPassword ? (
            <a
              href={detected.appPassword.url}
              target="_blank"
              rel="noreferrer noopener"
              className="tap-control inline-flex items-center gap-2 text-xs font-medium text-accent-strong"
            >
              <ExternalLink aria-hidden="true" className="h-4 w-4" />
              <span>{detected.appPassword.steps}</span>
            </a>
          ) : null}
          {showServer || draft.manual ? (
            <div className="space-y-3 rounded-md bg-raised p-3">
              <Field label="Mail server">
                <Input
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={draft.imapHost}
                  onChange={(e) => update({ imapHost: e.target.value })}
                />
              </Field>
              <Field label="Port">
                <Input
                  inputMode="numeric"
                  value={draft.imapPort}
                  onChange={(e) => update({ imapPort: e.target.value })}
                />
              </Field>
              <Field label="User name">
                <Input
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={draft.imapUser}
                  onChange={(e) => update({ imapUser: e.target.value })}
                />
              </Field>
            </div>
          ) : (
            <Button variant="link" size="sm" onClick={() => setShowServer(true)}>
              Edit server details
            </Button>
          )}
        </>
      ) : null}

      {report?.ok ? (
        <Notice tone="success">
          Connected. Drafts go to {report.draftsFolder ?? 'Drafts'}; sent mail is read from{' '}
          {report.sentFolder ?? 'Sent'}.
        </Notice>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </StepFrame>
  );
}
