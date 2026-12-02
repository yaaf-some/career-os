import { Fingerprint, Lock, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, InsetGroup, Notice, Skeleton, useToast } from '@/components/ui';
import { passkeysAvailable, UNSUPPORTED_MESSAGE } from '@/lib/passkey';
import {
  describeSetupError,
  useDeletePasskeyMutation,
  useLockMutation,
  usePasskeysQuery,
  useRegisterPasskeyMutation,
  useSetupStatusQuery,
} from './api';
import { useUnlock } from './unlock';

function minutes(seconds: number): string {
  const m = Math.max(1, Math.ceil(seconds / 60));
  return `${m} min left`;
}

function day(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

/** Settings → Account: the passkeys that unlock changes, and a way to lock now. */
export function AccountCard() {
  const status = useSetupStatusQuery();
  const passkeys = usePasskeysQuery();
  const register = useRegisterPasskeyMutation();
  const remove = useDeletePasskeyMutation();
  const lock = useLockMutation();
  const { withUnlock } = useUnlock();
  const { showToast } = useToast();
  const data = status.data;

  const fail = (err: unknown) => showToast({ tone: 'danger', message: describeSetupError(err) });
  const add = () =>
    void withUnlock(() => register.mutateAsync(deviceName())).then(
      () => showToast({ tone: 'success', message: 'Passkey added' }),
      (err) => {
        if (!(err as { reason?: string }).reason) fail(err);
        else if ((err as { reason?: string }).reason !== 'cancelled') fail(err);
      },
    );
  const drop = (id: string) =>
    void withUnlock(() => remove.mutateAsync(id)).then(
      () => showToast({ message: 'Passkey removed' }),
      (err) => (err as { reason?: string }).reason !== 'cancelled' && fail(err),
    );

  const badge = !data ? null : data.unlocked ? (
    <Badge variant="success">Unlocked · {minutes(data.unlockSecondsLeft)}</Badge>
  ) : (
    <Badge variant="neutral">Locked</Badge>
  );

  return (
    <InsetGroup label="Account" trailing={badge}>
      <div data-testid="settings-account-card" className="divide-y divide-hairline">
        {status.isError ? (
          <div className="px-4 py-3">
            <Notice tone="danger">Could not load the account: {describeSetupError(status.error)}</Notice>
          </div>
        ) : !data || passkeys.isLoading ? (
          <div className="px-4 py-3">
            <Skeleton className="h-16 w-full" />
          </div>
        ) : (
          <>
            {(passkeys.data ?? []).length === 0 ? (
              <div className="space-y-1 px-4 py-3">
                <p className="text-sm font-medium text-primary">No passkey yet</p>
                <p className="text-xs text-muted">
                  A passkey (Face ID) protects the settings that hold passwords. It takes a few seconds.
                </p>
              </div>
            ) : (
              (passkeys.data ?? []).map((pk) => (
                <div key={pk.id} className="flex items-center justify-between gap-3 px-4 py-row">
                  <div className="flex min-w-0 items-center gap-3">
                    <Fingerprint aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-primary">{pk.name}</p>
                      <p className="text-xs text-muted">
                        Added {day(pk.createdAt)}
                        {pk.lastUsedAt ? ` · used ${day(pk.lastUsedAt)}` : ''}
                      </p>
                    </div>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove passkey ${pk.name}`}
                    disabled={(passkeys.data ?? []).length < 2}
                    onClick={() => drop(pk.id)}
                  >
                    <Trash2 aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </div>
              ))
            )}
            <div className="flex flex-wrap items-center gap-2 px-4 py-3">
              <Button
                variant="secondary"
                size="sm"
                disabled={!passkeysAvailable() || register.isPending}
                onClick={add}
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
                <span>{register.isPending ? 'Waiting…' : 'Add passkey'}</span>
              </Button>
              {data.unlocked ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={lock.isPending}
                  onClick={() => lock.mutate()}
                >
                  <Lock aria-hidden="true" className="h-4 w-4" />
                  <span>Lock now</span>
                </Button>
              ) : null}
              <a
                href="/setup"
                className="tap-control ml-auto text-xs font-medium text-accent-strong underline-offset-2 hover:underline"
              >
                {data.setupCompleted ? 'Run setup again' : 'Open setup'}
              </a>
            </div>
            {!passkeysAvailable() ? (
              <div className="px-4 py-3">
                <Notice tone="warning">{UNSUPPORTED_MESSAGE}</Notice>
              </div>
            ) : null}
            {!data.passkeysSupported ? (
              <div className="px-4 py-3">
                <Notice tone="warning">
                  Passkeys need the secure https address. Open Career OS from its tailnet address.
                </Notice>
              </div>
            ) : null}
            {data.hostMismatch ? (
              <div className="px-4 py-3">
                <Notice tone="warning">
                  Your passkeys belong to {data.passkeyHost}. Open Career OS there to use them.
                </Notice>
              </div>
            ) : null}
          </>
        )}
      </div>
    </InsetGroup>
  );
}

/** A label for this device, from its user agent. Never sent anywhere else. */
function deviceName(): string {
  if (typeof navigator === 'undefined') return 'This device';
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Macintosh/.test(ua)) return navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac';
  if (/Android/.test(ua)) return 'Android phone';
  return 'This device';
}
