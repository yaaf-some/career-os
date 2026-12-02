import { useState } from 'react';
import { describeIntegrationError } from '@/features/setup/integrations';
import { useUnlock } from '@/features/setup/unlock';

/**
 * Runs a save or a test behind the unlock: a locked answer opens the passkey
 * sheet and the same action runs once more. Failures become one sentence;
 * closing the passkey sheet is not a failure.
 */
export function useEditRunner() {
  const { withUnlock } = useUnlock();
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<'test' | 'save' | null>(null);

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

  return { run, error, running, busy: running !== null };
}
