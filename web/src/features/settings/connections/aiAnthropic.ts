import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';
import { queryKeys } from '@/api/queries';
import type { AnthropicSettingsBody, AnthropicSettingsResponse } from '@/api/types';

export const anthropicKeys = { settings: ['ai', 'anthropic'] as const };

export function useAnthropicSettingsQuery() {
  return useQuery({
    queryKey: anthropicKeys.settings,
    queryFn: () => request<AnthropicSettingsResponse>('/api/ai/anthropic'),
    staleTime: 30_000,
  });
}

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: anthropicKeys.settings });
  void qc.invalidateQueries({ queryKey: queryKeys.aiStatus });
}

/** Saves the choice. Runs behind the passkey unlock (the caller wraps it). */
export function useSaveAnthropicMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AnthropicSettingsBody) =>
      request<AnthropicSettingsResponse>('/api/ai/anthropic', {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    onSettled: () => invalidate(qc),
  });
}

/** Forgets the key, the model and the confirmation. Local is used again. */
export function useForgetAnthropicMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      request<AnthropicSettingsResponse>('/api/ai/anthropic', { method: 'DELETE' }),
    onSettled: () => invalidate(qc),
  });
}

/**
 * Whether the form may turn Anthropic on: the warning is confirmed, a model is
 * picked, and a key is either typed now or already stored. Mirrors the server.
 */
export function canTurnOnAnthropic(input: {
  confirmed: boolean;
  model: string;
  newKey: string;
  keySet: boolean;
}): boolean {
  if (!input.confirmed || !input.model) return false;
  return input.newKey.trim().length > 0 || input.keySet;
}
