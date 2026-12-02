import { useEffect, useState } from 'react';
import {
  describeAlertsError,
  useAlertsStatusQuery,
  useRegisterDeviceMutation,
  useTestPushMutation,
} from '@/features/settings/connections/alerts';
import {
  deviceLabel,
  hasPushSubscription,
  pushDeviceId,
  pushSupport,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/lib/push';
import { describeIntegrationError, useGeneratePushMutation } from './integrations';
import { useUnlock } from './unlock';

/**
 * Alerts on this device, in the two taps iOS needs: make the keys (which may
 * ask for the passkey first), then allow notifications straight from a tap.
 * Shared by the wizard's Alerts step and the Settings Alerts sheet.
 */
export function useAlertsSetup() {
  const status = useAlertsStatusQuery();
  const generate = useGeneratePushMutation();
  const register = useRegisterDeviceMutation();
  const testPush = useTestPushMutation();
  const { withUnlock } = useUnlock();
  const support = pushSupport();
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tested, setTested] = useState(false);
  const data = status.data;

  useEffect(() => {
    let live = true;
    void hasPushSubscription().then((has) => live && setSubscribed(has && pushDeviceId.get() !== null));
    return () => {
      live = false;
    };
  }, []);

  /** Makes keys. Replacing existing ones needs `rotate`, so every phone turns alerts on again. */
  const makeKeys = async (req: { subject?: string; rotate?: boolean } = {}) => {
    setBusy(true);
    setError(null);
    try {
      await withUnlock(() => generate.mutateAsync(req));
      if (req.rotate) {
        // This phone's old subscription belongs to the old key.
        await unsubscribeFromPush().catch(() => undefined);
        pushDeviceId.clear();
        setSubscribed(false);
        setTested(false);
      }
    } catch (err) {
      if ((err as { reason?: string }).reason !== 'cancelled') setError(describeIntegrationError(err));
    } finally {
      setBusy(false);
    }
  };

  const allow = async () => {
    if (!data?.vapidPublicKey) return;
    setBusy(true);
    setError(null);
    try {
      // First thing in the tap: iOS only prompts for a gesture.
      const sub = await subscribeToPush(data.vapidPublicKey);
      const { id } = await register.mutateAsync({ ...sub, deviceLabel: deviceLabel() });
      pushDeviceId.set(id);
      setSubscribed(true);
    } catch (err) {
      setError(describeAlertsError(err));
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setError(null);
    try {
      await testPush.mutateAsync();
      setTested(true);
    } catch (err) {
      setError(describeAlertsError(err));
    } finally {
      setBusy(false);
    }
  };

  return {
    data,
    support,
    hasKeys: data?.vapidConfigured ?? false,
    subscribed,
    tested,
    busy,
    error,
    makeKeys,
    allow,
    sendTest,
  };
}
