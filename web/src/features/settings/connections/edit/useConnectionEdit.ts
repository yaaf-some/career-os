import { useState } from 'react';
import { useToast } from '@/components/ui';
import {
  CheckFailed,
  describeIntegrationError,
  useSaveIntegrationMutation,
  type GroupName,
  type ProbeReport,
  type SettingsBody,
} from '@/features/setup/integrations';
import { useUnlock } from '@/features/setup/unlock';
import type { EditAction } from './EditSheet';

/**
 * Test and Save for one connection's edit sheet. Both run behind the unlock: a
 * locked answer opens the passkey sheet and the same action runs once more.
 * A failure becomes one sentence; closing the passkey sheet is not a failure.
 * Save needs no passing Test, since the server checks what it is given.
 */
export function useConnectionEdit({
  group,
  test,
  body,
  savedMessage,
  incomplete,
  onClose,
}: {
  group: GroupName;
  test: { mutateAsync: (body: SettingsBody) => Promise<ProbeReport> };
  body: () => SettingsBody;
  savedMessage: string;
  /** Required fields are empty. */
  incomplete: boolean;
  onClose: () => void;
}) {
  const save = useSaveIntegrationMutation();
  const { withUnlock } = useUnlock();
  const { showToast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<'test' | 'save' | null>(null);
  const [report, setReport] = useState<ProbeReport | null>(null);

  const run = async <T>(kind: 'test' | 'save', action: () => Promise<T>): Promise<T | undefined> => {
    setError(null);
    setRunning(kind);
    try {
      return await withUnlock(action);
    } catch (err) {
      if ((err as { reason?: string }).reason !== 'cancelled') setError(describeIntegrationError(err));
      return undefined;
    } finally {
      setRunning(null);
    }
  };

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
    const saved = await run('save', () => save.mutateAsync({ group, body: body() }));
    if (saved) {
      showToast({ tone: 'success', message: savedMessage });
      onClose();
    }
  };

  const saveAction: EditAction = {
    label: running === 'save' ? 'Saving…' : 'Save',
    onClick: () => void doSave(),
    disabled: incomplete,
  };
  const testAction: EditAction = {
    label: running === 'test' ? 'Testing…' : 'Test',
    onClick: () => void doTest(),
    disabled: incomplete,
  };

  return {
    report,
    error,
    /** Props for `EditForm`. */
    form: { busy: running !== null, onCancel: onClose, save: saveAction, test: testAction },
  };
}
