import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';
import { queryKeys, useGoogleAuthStatusQuery } from '@/api/queries';

export interface CommuteStatus {
  maps_configured: boolean;
  home_location_area: string | null;
  travel_mode: 'drive' | 'transit';
}

const commuteStatusKey = ['commute', 'status'] as const;

export function useCommuteStatusQuery() {
  return useQuery({
    queryKey: commuteStatusKey,
    queryFn: () => request<CommuteStatus>('/api/commute/status'),
  });
}

/** Refreshes what depends on the saved commute settings. */
export function useRefreshCommute() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: commuteStatusKey }),
      qc.invalidateQueries({ queryKey: queryKeys.jobs }),
    ]);
}

/** The connected account's address, or null while unknown or not connected. */
export function useGoogleAccountEmail(): string | null {
  const status = useGoogleAuthStatusQuery().data;
  const query = useQuery({
    // A new sign-in changes `connectedAt`, so the address is asked again.
    queryKey: ['auth', 'google', 'account', status?.connectedAt ?? null],
    queryFn: () => request<{ account_email: string | null }>('/api/auth/google/account'),
    enabled: Boolean(status?.connected),
    staleTime: 600_000,
    retry: false,
  });
  if (!status?.connected) return null;
  return query.data?.account_email ?? status.accountEmail ?? null;
}

export function useGoogleDisconnectMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      request<{ connected: boolean }>('/api/auth/google/disconnect', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.googleAuthStatus }),
  });
}
