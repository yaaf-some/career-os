import { useState, type FormEvent } from 'react';
import { Button, Notice, useToast } from '@/components/ui';
import { EmailInput } from '@/features/setup/fields';
import {
  describeIntegrationError,
  useGeneratePushMutation,
  useSaveIntegrationMutation,
  type GroupView,
} from '@/features/setup/integrations';
import { Field } from '@/features/setup/StepFrame';
import { useUnlock } from '@/features/setup/unlock';
import { SourceNote } from './EditButton';
import { IntegrationSheet } from './EditSheet';
import { plainBody, sourceLabel, valueOf } from './helpers';

function stripMailto(value: string): string {
  return value.startsWith('mailto:') ? value.slice('mailto:'.length) : value;
}

function normalizeSubject(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('mailto:') || trimmed.startsWith('https://')) return trimmed;
  return `mailto:${trimmed}`;
}

function AlertsForm({ group, onClose }: { group: GroupView | undefined; onClose: () => void }) {
  const generate = useGeneratePushMutation();
  const save = useSaveIntegrationMutation();
  const { withUnlock } = useUnlock();
  const { showToast } = useToast();

  const configured = Boolean(group?.configured);
  const publicKey = valueOf(group, 'VAPID_PUBLIC_KEY');
  const savedSubject = valueOf(group, 'VAPID_SUBJECT');
  const [subject, setSubject] = useState(stripMailto(savedSubject));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>, toast: string) => {
    setBusy(true);
    setError(null);
    try {
      await withUnlock(action);
      showToast({ tone: 'success', message: toast });
      onClose();
    } catch (err) {
      if ((err as { reason?: string }).reason !== 'cancelled') {
        setError(describeIntegrationError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const generateKeys = (rotate: boolean) =>
    void run(
      () =>
        generate.mutateAsync({
          subject: subject.trim() || undefined,
          rotate,
        }),
      rotate ? 'Alert keys rotated' : 'Alert keys created',
    );

  const saveSubject = () => {
    const nextSubject = normalizeSubject(subject);
    if (!nextSubject) return;
    void run(
      () =>
        save.mutateAsync({
          group: 'push',
          body: {
            settings: plainBody(group, {
              VAPID_PUBLIC_KEY: publicKey,
              VAPID_SUBJECT: nextSubject,
            }),
            secrets: {},
          },
        }),
      'Alert settings saved',
    );
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!configured) {
      generateKeys(false);
    } else if (subject.trim()) {
      saveSubject();
    }
  };

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4 pt-2">
        <SourceNote label={sourceLabel(group)} />
        <Field
          label="Contact address"
          hint="Shared with Apple or Mozilla push servers so they can reach you if needed. Leave empty to use your login address."
        >
          <EmailInput value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>

        {configured && publicKey ? (
          <div className="space-y-1 rounded-md bg-raised p-3">
            <p className="text-xs font-medium text-secondary">Public signing key</p>
            <p className="font-mono-meta truncate text-xs text-muted">{publicKey}</p>
          </div>
        ) : null}

        {configured ? (
          <Notice tone="warning">
            Rotating keys signs out every registered device until you turn push alerts back on for
            each one.
          </Notice>
        ) : null}

        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>

      <div className="flex items-center gap-2 border-t border-hairline p-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        {configured ? (
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => generateKeys(true)}
            >
              Rotate keys
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="ml-auto"
              disabled={busy || !subject.trim()}
            >
              Save
            </Button>
          </>
        ) : (
          <Button
            type="submit"
            variant="primary"
            className="ml-auto"
            disabled={busy}
          >
            Generate alert keys
          </Button>
        )}
      </div>
    </form>
  );
}

/** Settings → Alerts: manage Web Push VAPID keys and contact address in place. */
export function AlertsEditSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <IntegrationSheet
      open={open}
      onClose={onClose}
      title="Push alerts"
      description="Keys used to sign Web Push notifications sent to your installed devices."
      group="push"
    >
      {(group) => <AlertsForm group={group} onClose={onClose} />}
    </IntegrationSheet>
  );
}
