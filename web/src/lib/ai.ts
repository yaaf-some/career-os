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

/**
 * The name of the server kind for the banner. Ollama is named only when the
 * configured provider is Ollama, so a llama.cpp setup never shows Ollama wording.
 */
export function serverKindName(provider: string): string {
  if (provider === 'ollama') return 'Ollama server';
  if (provider === 'llamacpp') return 'llama.cpp server';
  if (provider === 'anthropic') return 'Anthropic API';
  return 'local model server';
}

/**
 * The one line the status banner shows for a problem with the local model, or
 * null when there is none. It always names the configured server address.
 */
export function aiProblemText(status: AiStatusResponse): string | null {
  const state = aiState(status);
  const kind = serverKindName(status.provider);
  const where = status.server ? ` at ${status.server}` : '';
  if (state === 'offline') {
    return `The ${kind}${where} is offline. Scoring waits until it is back.`;
  }
  if (state === 'missing') {
    return status.provider === 'ollama'
      ? `The model ${status.model} is not installed. Run “ollama pull ${status.model}” on the server.`
      : `The model ${status.model} is not listed by the ${kind}${where}. Check the model name in Settings.`;
  }
  return null;
}
