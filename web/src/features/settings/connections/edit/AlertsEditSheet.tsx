import { useState } from 'react';
import { Button, Input, Notice } from '@/components/ui';
import { useIntegrationsQuery, type GroupView } from '@/features/setup/integrations';
import { Field } from '@/features/setup/StepFrame';
import { useAlertsSetup } from '@/features/setup/useAlertsSetup';
import { EditForm, EditSheet, EditSheetPending, type EditAction } from './EditSheet';
import { groupOf, sourceLabel, valueOf } from './helpers';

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

  const label = sourceLabel(group);
  return (
    <EditForm busy={busy} onCancel={onClose} cancelLabel="Done" primary={primary} test={test}>
      {label ? <p className="text-xs text-muted">{label}</p> : null}
      {!hasKeys ? (
        <Field
          label="Contact address"
          hint="Push services use it to reach you if something goes wrong. Leave empty to use your sign-in address."
        >
          <Input
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </Field>
      ) : (
        <Notice tone="success">
          Alert keys are ready.{' '}
          {subscribed ? 'This device gets alerts.' : 'The next tap asks to allow notifications.'}
        </Notice>
      )}
      {support === 'needs-install' ? (
        <Notice tone="warning">
          On iPhone, alerts work from the installed app. Tap Share, then Add to Home Screen, and open
          Career OS from there.
        </Notice>
      ) : support === 'unsupported' ? (
        <Notice tone="warning">This browser cannot receive alerts. Use the installed iPhone app.</Notice>
      ) : null}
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
  const integrations = useIntegrationsQuery();
  return (
    <EditSheet
      open={open}
      onClose={onClose}
      title="Alerts"
      description="A quiet nudge when a recruiter replies, an interview is an hour away, or a strong match arrives."
    >
      {integrations.data ? (
        <AlertsForm group={groupOf(integrations.data, 'push')} onClose={onClose} />
      ) : (
        <EditSheetPending error={integrations.error} onClose={onClose} />
      )}
    </EditSheet>
  );
}
