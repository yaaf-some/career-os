import type { AiStatusResponse } from '@/api/types';

export type AiState = 'off' | 'offline' | 'missing' | 'busy' | 'ready';

/** The one word the app shows for the local model. */
export function aiState(status: AiStatusResponse): AiState {
  if (!status.configured) return 'off';
  if (!status.reachable) return 'offline';
  if (!status.modelPresent) return 'missing';
  return status.busy ? 'busy' : 'ready';
}

export const AI_STATE_LABEL: Record<AiState, string> = {
  off: 'off',
  offline: 'offline',
  missing: 'model missing',
  busy: 'busy',
  ready: 'ready',
};

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}
