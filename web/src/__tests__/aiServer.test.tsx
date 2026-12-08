import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiSettingsResponse, AiStatusResponse, ConnectionReport } from '@/api/types';
import { ToastProvider } from '@/components/ui';
import { AiServerCard } from '@/features/settings/connections/AiServerCard';
import { aiProblemText, serverKindName } from '@/lib/ai';

const status = (over: Partial<AiStatusResponse>): AiStatusResponse => ({
  configured: true,
  reachable: true,
  provider: 'llamacpp',
  server: 'http://host.docker.internal:8098',
  model: 'lfm3-1.7b',
  modelPresent: true,
  modelLoaded: true,
  memoryBytes: null,
  busy: false,
  numCtx: 8192,
  promptVersions: ['job-score/v1'],
  last24h: { calls: 0, failures: 0, cacheHits: 0, queued: 0, medianLatencyMs: null },
  ...over,
});

describe('AI banner text', () => {
  it('names the llama.cpp server and never says Ollama when llama.cpp is chosen', () => {
    const offline = aiProblemText(status({ reachable: false }));
    expect(offline).toBe(
      'The llama.cpp server at http://host.docker.internal:8098 is offline. Scoring waits until it is back.',
    );
    expect(offline).not.toMatch(/ollama/i);

    const missing = aiProblemText(status({ modelPresent: false }));
    expect(missing).toContain('not listed by the llama.cpp server at http://host.docker.internal:8098');
    expect(missing).not.toMatch(/ollama/i);
  });

  it('keeps the Ollama wording only when Ollama is the chosen provider', () => {
    const ollama = { provider: 'ollama', server: 'http://127.0.0.1:11434', model: 'qwen3.5:9b' };
    expect(aiProblemText(status({ ...ollama, reachable: false }))).toBe(
      'The Ollama server at http://127.0.0.1:11434 is offline. Scoring waits until it is back.',
    );
    expect(aiProblemText(status({ ...ollama, modelPresent: false }))).toBe(
      'The model qwen3.5:9b is not installed. Run “ollama pull qwen3.5:9b” on the server.',
    );
  });

  it('shows nothing when the server is ready or AI is off', () => {
    expect(aiProblemText(status({}))).toBeNull();
    expect(aiProblemText(status({ configured: false, reachable: false, server: null }))).toBeNull();
    expect(serverKindName('unknown')).toBe('local model server');
  });
});

const settings: AiSettingsResponse = {
  provider: 'llamacpp',
  baseUrl: 'http://host.docker.internal:8098',
  model: 'lfm3-1.7b',
  source: 'saved',
  configured: true,
};

type Call = { url: string; method: string; body: unknown };

function stubApi(report: ConnectionReport): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      if (url === '/api/ai/settings/test') return json(report);
      if (url === '/api/ai/settings' && method === 'PUT') {
        return json({ ...settings, ...(calls.at(-1)?.body as object) });
      }
      return json(settings);
    }),
  );
  return calls;
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AiServerCard />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('AI server settings card', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('tests the server with the typed values and shows what it answered, saving nothing', async () => {
    const calls = stubApi({
      reachable: true,
      modelListed: true,
      models: ['lfm3-1.7b'],
      message: 'Reached the llama.cpp server. The model lfm3-1.7b is listed.',
    });
    renderCard();
    await screen.findByText(/Using the llama.cpp server/);

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText(/Reached the llama.cpp server/)).toBeTruthy();
    const test = calls.find((c) => c.url === '/api/ai/settings/test');
    expect(test?.method).toBe('POST');
    expect(test?.body).toEqual({
      provider: 'llamacpp',
      baseUrl: 'http://host.docker.internal:8098',
      model: 'lfm3-1.7b',
    });
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('saves the trimmed values and shows the server now in use', async () => {
    const calls = stubApi({ reachable: true, modelListed: true, models: [], message: 'ok' });
    renderCard();
    await screen.findByText(/Using the llama.cpp server/);

    fireEvent.change(screen.getByLabelText('Model name'), { target: { value: '  lfm3-2  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.url).toBe('/api/ai/settings');
    expect(put?.body).toEqual({
      provider: 'llamacpp',
      baseUrl: 'http://host.docker.internal:8098',
      model: 'lfm3-2',
    });
  });
});
