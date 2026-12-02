import { useState } from 'react';
import { Button, Notice } from '@/components/ui';
import { EmailInput, PushSupportNotice } from '@/features/setup/fields';
import type { GroupView } from '@/features/setup/integrations';
import { Field } from '@/features/setup/StepFrame';
import { useAlertsSetup } from '@/features/setup/useAlertsSetup';
import { SourceNote } from './EditButton';
import { EditForm, IntegrationSheet, type EditAction } from './EditSheet';
import { sourceLabel, valueOf } from './helpers';

function AlertsForm({ group, onClose }: { group: GroupView | undefined; onClose: () => void }) {
  const { data, support, hasKeys, subscribed, tested, busy, error, makeKeys, allow, sendTest } =
    useAlertsSetup();
  const [subject, setSubject] = useState(valueOf(group, 'VAPID_SUBJECT').replace(/^mailto:/, ''));
  const [confirmReplace, setConfirmReplace] = useState(false);

  // Two taps on purpose: the keys (which may ask for the passkey), then the
  // notification prompt, which iOS only shows for a tap that happens straight away.
  const primary: EditAction | null = !data
    ? null
    : !hasKeys
      ? { label: 'Make alert keys', onClick: () => void makeKeys({ subject: subject.trim() || undefined }) }
      : !subscribed
        ? { label: 'Allow alerts here', onClick: () => void allow(), disabled: support !== 'supported' }
        : null;
  const test: EditAction | undefined =
    hasKeys && subscribed
      ? { label: tested ? 'Send another test' : 'Send a test alert', onClick: () => void sendTest() }
      : undefined;

  return (
    <EditForm busy={busy} onCancel={onClose} cancelLabel="Done" primary={primary} test={test}>
      <SourceNote label={sourceLabel(group)} />
      {!hasKeys ? (
        <Field
          label="Contact address"
          hint="Push services use it to reach you if something goes wrong. Leave empty to use your sign-in address."
        >
          <EmailInput value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
      ) : (
        <Notice tone="success">
          Alert keys are ready.{' '}
          {subscribed ? 'This device gets alerts.' : 'The next tap asks to allow notifications.'}
        </Notice>
      )}
      <PushSupportNotice support={support} />
      {tested ? (
        <Notice tone="success">Test sent. It should show up on this device in a moment.</Notice>
      ) : null}
      {hasKeys ? (
        confirmReplace ? (
          <div className="space-y-2 rounded-md bg-raised p-3">
            <Notice tone="warning">
              This makes new alert keys. Every phone and computer must turn alerts on again, and
              until they do, none of them gets alerts.
            </Notice>
            <div className="flex gap-2">
              <Button
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setConfirmReplace(false);
                  void makeKeys({ subject: subject.trim() || undefined, rotate: true });
                }}
              >
                Replace keys
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmReplace(false)}>
                Keep my keys
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="link" size="sm" disabled={busy} onClick={() => setConfirmReplace(true)}>
            Replace alert keys…
          </Button>
        )
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </EditForm>
  );
}

/** Settings → Alerts: the push keys and this device, edited in place. */
export function AlertsEditSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <IntegrationSheet
      open={open}
      onClose={onClose}
      title="Alerts"
      description="A quiet nudge when a recruiter replies, an interview is an hour away, or a strong match arrives."
      group="push"
    >
      {(group) => <AlertsForm group={group} onClose={onClose} />}
    </IntegrationSheet>
  );
}
