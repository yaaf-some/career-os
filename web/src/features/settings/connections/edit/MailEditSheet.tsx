import { useState } from 'react';
import { Notice } from '@/components/ui';
import { ImapServerFields, MailConnectedNotice } from '@/features/setup/fields';
import { useTestMailMutation, type GroupView, type SettingsBody } from '@/features/setup/integrations';
import { SourceNote } from './EditButton';
import { EditForm, IntegrationSheet, SavedPasswordField } from './EditSheet';
import { plainBody, settingIn, sourceLabel, valueOf } from './helpers';
import { useConnectionEdit } from './useConnectionEdit';

function MailForm({ group, onClose }: { group: GroupView | undefined; onClose: () => void }) {
  const test = useTestMailMutation();
  const [host, setHost] = useState(valueOf(group, 'IMAP_HOST'));
  const [port, setPort] = useState(valueOf(group, 'IMAP_PORT') || '993');
  const [user, setUser] = useState(valueOf(group, 'IMAP_USER'));
  // Never filled in: empty means "keep what is saved".
  const [password, setPassword] = useState('');

  const body = (): SettingsBody => ({
    settings: plainBody(group, {
      IMAP_HOST: host.trim(),
      IMAP_PORT: port.trim() || '993',
      IMAP_USER: user.trim(),
    }),
    secrets: password ? { IMAP_PASSWORD: password } : {},
  });
  const { report, error, form } = useConnectionEdit({
    group: 'mail',
    test,
    body,
    savedMessage: 'Mail settings saved',
    incomplete: host.trim() === '' || user.trim() === '',
    onClose,
  });

  return (
    <EditForm {...form}>
      <SourceNote label={sourceLabel(group)} />
      <ImapServerFields
        host={host}
        port={port}
        user={user}
        onHost={setHost}
        onPort={setPort}
        onUser={setUser}
      />
      <SavedPasswordField
        setting={settingIn(group, 'IMAP_PASSWORD')}
        value={password}
        onChange={setPassword}
      />
      {report?.ok ? <MailConnectedNotice report={report} /> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </EditForm>
  );
}

/** Settings → Mail: the mailbox, edited in place. */
export function MailEditSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <IntegrationSheet
      open={open}
      onClose={onClose}
      title="Mail connection"
      description="Career OS reads replies and saves drafts in your own mailbox. It never sends mail to anyone."
      group="mail"
    >
      {(group) => <MailForm group={group} onClose={onClose} />}
    </IntegrationSheet>
  );
}
