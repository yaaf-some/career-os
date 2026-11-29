/** JOB-15: household users, admin only. Live API only. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';

export interface HouseholdUser {
  id: string;
  tailscale_login: string;
  display_name: string;
  google_email: string | null;
  role: 'admin' | 'user';
  status: 'invited' | 'active' | 'disabled';
  created_at: string;
  onboarded_at: string | null;
}

export interface NewHouseholdUser {
  tailscale_login: string;
  display_name: string;
  google_email: string;
}

const householdKey = ['household', 'users'] as const;

/** Where the admin does the two steps the app can't check. */
export const TAILSCALE_USERS_URL = 'https://login.tailscale.com/admin/users';
export const GOOGLE_AUDIENCE_URL = 'https://console.cloud.google.com/auth/audience';

export function useHouseholdQuery(enabled = true) {
  return useQuery({
    queryKey: householdKey,
    queryFn: () => request<{ users: HouseholdUser[] }>('/api/household/users'),
    enabled,
  });
}

export function useAddHouseholdUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewHouseholdUser) =>
      request<HouseholdUser>('/api/household/users', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: householdKey }),
  });
}

export function useSetHouseholdUserEnabled() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      request<HouseholdUser>(
        `/api/household/users/${encodeURIComponent(id)}/${enabled ? 'enable' : 'disable'}`,
        { method: 'POST' },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: householdKey }),
  });
}
