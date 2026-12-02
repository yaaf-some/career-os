import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, request } from '@/api/core';

export interface QuietHours {
  startHour: number;
  endHour: number;
}

export interface AlertPreferences {
  replies: boolean;
  interviews: boolean;
  followups: boolean;
  highFit: boolean;
  highFitMinScore: number;
  quietHoursUtc: QuietHours | null;
}

export interface AlertDevice {
  id: string;
  deviceLabel: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AlertsStatus {
  vapidConfigured: boolean;
  vapidPublicKey: string | null;
  subscriptionCount: number;
  subscriptions: AlertDevice[];
  smtpConfigured: boolean;
  smtpDigestEnabled: boolean;
  preferences: AlertPreferences;
  problems: string[];
}

export interface PushSummary {
  delivered: number;
  pruned: number;
  failed: number;
}

export interface SubscribePayload {
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel?: string;
}

export const alertsKeys = { status: ['alerts', 'status'] as const };

export function useAlertsStatusQuery() {
  return useQuery({
    queryKey: alertsKeys.status,
    queryFn: () => request<AlertsStatus>('/api/alerts/status'),
    staleTime: 30_000,
  });
}

function useAlertsMutation<TVars, TData>(fn: (vars: TVars) => Promise<TData>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => void qc.invalidateQueries({ queryKey: alertsKeys.status }),
  });
}

export const useSavePreferencesMutation = () =>
  useAlertsMutation((prefs: AlertPreferences) =>
    request<AlertPreferences>('/api/alerts/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    }),
  );

export const useRegisterDeviceMutation = () =>
  useAlertsMutation((payload: SubscribePayload) =>
    request<{ id: string }>('/api/alerts/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  );

export const useRemoveDeviceMutation = () =>
  useAlertsMutation((id: string) =>
    request<void>(`/api/alerts/push/subscriptions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  );

export const useTestPushMutation = () =>
  useAlertsMutation(() => request<PushSummary>('/api/alerts/push/test', { method: 'POST' }));

export const useTestDigestMutation = () =>
  useAlertsMutation(() =>
    request<{ items: number }>('/api/alerts/digest/test', { method: 'POST' }),
  );

/** Actionable one-line error text for alert failures. */
export function describeAlertsError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'PUSH_NOT_CONFIGURED':
        return 'Push is not configured. Run career-os-api --generate-vapid-keys and set VAPID_* in .env.';
      case 'NO_DEVICES':
        return 'Enable push alerts on a device first.';
      case 'TOO_MANY_DEVICES':
        return 'Too many devices are registered. Remove one first.';
      case 'SMTP_NOT_CONFIGURED':
        return 'The morning digest is not configured. Set SMTP_HOST, SMTP_FROM and SMTP_TO in .env.';
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : 'Something went wrong';
}
