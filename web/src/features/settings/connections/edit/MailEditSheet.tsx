import { useState } from 'react';
import { Notice, useToast } from '@/components/ui';
import { AppPasswordField, ImapServerFields } from '@/features/setup/fields';
import {
  CheckFailed,
  useIntegrationsQuery,
  useSaveIntegrationMutation,
  useTestMailMutation,
  type GroupView,
  type ProbeReport,
  type SettingsBody,
} from '@/features/setup/integrations';
import { EditForm, EditSheet, EditSheetPending } from './EditSheet';
import { groupOf, plainBody, secretHint, settingIn, sourceLabel, valueOf } from './helpers';
import { useEditRunner } from './useEditRunner';

function MailForm({ group, onClose }: { group: GroupView | undefined; onClose: () => void }) {
  const test = useTestMailMutation();
  const save = useSaveIntegrationMutation();
  const { showToast } = useToast();
  const { run, error, running, busy } = useEditRunner();
  const [host, setHost] = useState(valueOf(group, 'IMAP_HOST'));
  const [port, setPort] = useState(valueOf(group, 'IMAP_PORT') || '993');
  const [user, setUser] = useState(valueOf(group, 'IMAP_USER'));
  // Never filled in: empty means "keep what is saved".
  const [password, setPassword] = useState('');
  const [report, setReport] = useState<ProbeReport | null>(null);

  const body = (): SettingsBody => ({
    settings: plainBody(group, {
      IMAP_HOST: host.trim(),
      IMAP_PORT: port.trim() || '993',
      IMAP_USER: user.trim(),
    }),
    secrets: password ? { IMAP_PASSWORD: password } : {},
  });

  const doTest = async () => {
    setReport(null);
    const result = await run('test', async () => {
      const r = await test.mutateAsync(body());
      if (!r.ok) throw new CheckFailed(r.reason ?? 'The connection did not work.');
      return r;
    });
    if (result) setReport(result);
  };

  const doSave = async () => {
    const saved = await run('save', () => save.mutateAsync({ group: 'mail', body: body() }));
    if (saved) {
      showToast({ tone: 'success', message: 'Mail settings saved' });
      onClose();
    }
  };

  const label = sourceLabel(group);
  return (
    <EditForm
      busy={busy || save.isPending}
      onCancel={onClose}
      primary={{
        label: running === 'save' ? 'Saving…' : 'Save',
        onClick: () => void doSave(),
        disabled: host.trim() === '' || user.trim() === '',
      }}
      test={{
        label: running === 'test' ? 'Testing…' : 'Test',
        onClick: () => void doTest(),
        disabled: host.trim() === '' || user.trim() === '',
      }}
    >
      {label ? <p className="text-xs text-muted">{label}</p> : null}
      <ImapServerFields
        host={host}
        port={port}
        user={user}
        onHost={setHost}
        onPort={setPort}
        onUser={setUser}
      />
      <AppPasswordField
        value={password}
        onChange={setPassword}
        placeholder={settingIn(group, 'IMAP_PASSWORD')?.set ? 'Saved' : undefined}
        hint={secretHint(settingIn(group, 'IMAP_PASSWORD'))}
      />
      {report?.ok ? (
        <Notice tone="success">
          Connected. Drafts go to {report.draftsFolder ?? 'Drafts'}; sent mail is read from{' '}
          {report.sentFolder ?? 'Sent'}.
        </Notice>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </EditForm>
  );
}

/** Settings → Mail: the mailbox, edited in place. */
export function MailEditSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const integrations = useIntegrationsQuery();
  return (
    <EditSheet
      open={open}
      onClose={onClose}
      title="Mail connection"
      description="Career OS reads replies and saves drafts in your own mailbox. It never sends mail to anyone."
    >
      {integrations.data ? (
        <MailForm group={groupOf(integrations.data, 'mail')} onClose={onClose} />
      ) : (
        <EditSheetPending error={integrations.error} onClose={onClose} />
      )}
    </EditSheet>
  );
}
