import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';
import { queryKeys } from '@/api/queries';
import type { AiSettingsBody, AiSettingsResponse, ConnectionReport } from '@/api/types';

export const aiSettingsKeys = { settings: ['ai', 'settings'] as const };

export function useAiSettingsQuery() {
  return useQuery({
    queryKey: aiSettingsKeys.settings,
    queryFn: () => request<AiSettingsResponse>('/api/ai/settings'),
    staleTime: 30_000,
  });
}

/** Saves the server. Runs behind the passkey unlock (the caller wraps it). */
export function useSaveAiSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AiSettingsBody) =>
      request<AiSettingsResponse>('/api/ai/settings', {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: aiSettingsKeys.settings });
      void qc.invalidateQueries({ queryKey: queryKeys.aiStatus });
    },
  });
}

/** Forgets the saved server, so the `.env` values apply again. */
export function useClearAiSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      request<AiSettingsResponse>('/api/ai/settings', {
        method: 'DELETE',
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: aiSettingsKeys.settings });
      void qc.invalidateQueries({ queryKey: queryKeys.aiStatus });
    },
  });
}

/** Checks a server's health and model list. Saves nothing. Runs behind the unlock too. */
export function useTestAiSettingsMutation() {
  return useMutation({
    mutationFn: (body: AiSettingsBody) =>
      request<ConnectionReport>('/api/ai/settings/test', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  });
}
