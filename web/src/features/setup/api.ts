import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, request } from '@/api/core';
import { createPasskey, PasskeyError, signInWithPasskey } from '@/lib/passkey';

export interface SetupStatus {
  accountClaimed: boolean;
  setupCompleted: boolean;
  passkeyCount: number;
  unlocked: boolean;
  unlockSecondsLeft: number;
  passkeyHost: string | null;
  passkeysSupported: boolean;
  hostMismatch: boolean;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface CeremonyStarted {
  ceremonyId: string;
  options: unknown;
}

export const setupKeys = {
  status: ['setup', 'status'] as const,
  passkeys: ['setup', 'passkeys'] as const,
  integrations: ['integrations'] as const,
};

export function useSetupStatusQuery(refetchMs?: number) {
  return useQuery({
    queryKey: setupKeys.status,
    queryFn: () => request<SetupStatus>('/api/setup/status'),
    staleTime: 10_000,
    refetchInterval: refetchMs,
  });
}

export function usePasskeysQuery() {
  return useQuery({
    queryKey: setupKeys.passkeys,
    queryFn: () => request<{ passkeys: PasskeyInfo[] }>('/api/passkeys').then((r) => r.passkeys),
  });
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

/** Makes a passkey on this device. The first one needs no unlock. */
export function useRegisterPasskeyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const started = await post<CeremonyStarted>('/api/setup/passkey/start', { name });
      const credential = await createPasskey(started.options);
      return post<SetupStatus>('/api/setup/passkey/finish', {
        ceremonyId: started.ceremonyId,
        credential,
      });
    },
    onSuccess: (status) => {
      qc.setQueryData(setupKeys.status, status);
      void qc.invalidateQueries({ queryKey: setupKeys.passkeys });
    },
  });
}

/** Confirms with a passkey and opens a 15 minute unlock. */
export function useUnlockMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const started = await post<CeremonyStarted>('/api/unlock/start');
      const credential = await signInWithPasskey(started.options);
      return post<SetupStatus>('/api/unlock/finish', {
        ceremonyId: started.ceremonyId,
        credential,
      });
    },
    onSuccess: (status) => qc.setQueryData(setupKeys.status, status),
  });
}

export function useLockMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<void>('/api/lock'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: setupKeys.status }),
  });
}

export function useDeletePasskeyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => request<void>(`/api/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: setupKeys.passkeys });
      void qc.invalidateQueries({ queryKey: setupKeys.status });
    },
  });
}

export function useCompleteSetupMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<SetupStatus>('/api/setup/complete'),
    onSuccess: (status) => qc.setQueryData(setupKeys.status, status),
  });
}

export const isUnlockRequired = (err: unknown) =>
  err instanceof ApiError && err.code === 'UNLOCK_REQUIRED';

/** One plain sentence for any failure in this feature. */
export function describeSetupError(err: unknown): string {
  if (err instanceof PasskeyError) return err.message;
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'UNLOCK_REQUIRED':
        return 'Confirm with your passkey to continue.';
      case 'NO_PASSKEY':
        return 'No passkey is set up yet. Open setup to make one.';
      case 'PASSKEY_NEEDS_HTTPS':
        return 'Passkeys need the secure https address. Open Career OS from its tailnet address.';
      case 'PASSKEY_HOST_CHANGED':
        return 'Your passkeys belong to a different address. Open Career OS there.';
      case 'PASSKEY_REJECTED':
        return 'The passkey check did not pass. Try again.';
      case 'LAST_PASSKEY':
        return 'Keep at least one passkey, or you could lock yourself out.';
      case 'UNLOCK_RATE_LIMITED':
        return 'Too many tries. Wait a few minutes and try again.';
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : 'Something went wrong. Try again.';
}
