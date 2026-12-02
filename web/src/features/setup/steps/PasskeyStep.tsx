import { Fingerprint } from 'lucide-react';
import { Notice } from '@/components/ui';
import { passkeysAvailable, UNSUPPORTED_MESSAGE } from '@/lib/passkey';
import {
  describeSetupError,
  useRegisterPasskeyMutation,
  useSetupStatusQuery,
  useUnlockMutation,
} from '../api';
import { deviceName } from '../device';
import { StepFrame } from '../StepFrame';

/** Step 1: a passkey, so changing connections needs Face ID. */
export function PasskeyStep({ onNext, onLater }: { onNext: () => void; onLater: () => void }) {
  const status = useSetupStatusQuery();
  const register = useRegisterPasskeyMutation();
  const unlock = useUnlockMutation();
  const data = status.data;
  const supported = passkeysAvailable();

  const hasPasskey = (data?.passkeyCount ?? 0) > 0;
  const unlocked = data?.unlocked ?? false;
  const error = register.error ?? unlock.error;

  const act = () => {
    if (unlocked) return onNext();
    if (hasPasskey) return unlock.mutate(undefined, { onSuccess: onNext });
    register.mutate(deviceName(), { onSuccess: onNext });
  };

  return (
    <StepFrame
      title="Keep it yours"
      lead="Career OS is already behind your Tailscale login. A passkey adds Face ID for the settings that hold passwords."
      primary={{
        label: unlocked ? 'Continue' : hasPasskey ? 'Unlock with passkey' : 'Create passkey',
        onClick: act,
        disabled: !data || (!supported && !unlocked),
        busy: register.isPending || unlock.isPending,
      }}
      onSkip={onLater}
      skipLabel="Not now"
    >
      <div className="flex items-start gap-3 rounded-md bg-raised p-3">
        <Fingerprint aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-muted" />
        <p className="text-xs text-muted">
          The passkey stays on your devices and syncs through iCloud Keychain. Career OS never sees
          your face or fingerprint. Unlocking lasts 15 minutes.
        </p>
      </div>
      {unlocked ? <Notice tone="success">Passkey ready and unlocked.</Notice> : null}
      {!supported ? <Notice tone="warning">{UNSUPPORTED_MESSAGE}</Notice> : null}
      {data && !data.passkeysSupported ? (
        <Notice tone="warning">
          Passkeys need the secure https address. Open Career OS from its tailnet address.
        </Notice>
      ) : null}
      {data?.hostMismatch ? (
        <Notice tone="warning">
          Your passkeys belong to {data.passkeyHost}. Open Career OS there to use them.
        </Notice>
      ) : null}
      {error ? <Notice tone="danger">{describeSetupError(error)}</Notice> : null}
    </StepFrame>
  );
}
