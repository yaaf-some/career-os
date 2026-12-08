import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, careerApi, describeAiError, toTriageRequest } from '@/api/client';
import { jobDetailFromApi, type ApiJobDetailResponse } from '@/api/jobs';
import type { AiStatusResponse } from '@/api/types';
import { StatusFooter } from '@/components/StatusFooter';
import { ToastProvider } from '@/components/ui';
import { AI_CONFIG_KEY, readAiConfig } from '@/features/ai/aiConfig';
import { LocalAiSection } from '@/features/ai/LocalAiSection';
import { LocalAiView } from '@/features/ai/LocalAiView';
import { aiState, formatDuration } from '@/lib/ai';
import jobFixture from './fixtures/jobs.json';

const ready: AiStatusResponse = {
  configured: true,
  reachable: true,
  provider: 'ollama',
  server: 'http://127.0.0.1:11434',
  model: 'qwen3.5:9b',
  modelPresent: true,
  modelLoaded: true,
  memoryBytes: 6_500_000_000,
  busy: false,
  numCtx: 8192,
  promptVersions: ['job-score/v1', 'tailor/v1'],
  last24h: { calls: 12, failures: 1, cacheHits: 2, queued: 3, medianLatencyMs: 42_000 },
};

type Call = { url: string; method: string; body: unknown };

function mockFetch(handler: (url: string) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({
        url,
        method: init.method ?? 'GET',
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      return handler(url);
    }),
  );
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LocalAiSection />
    </QueryClientProvider>,
  );
}

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ToastProvider>
      <QueryClientProvider client={client}>
        <LocalAiView />
      </QueryClientProvider>
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false');
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('local model state', () => {
  it('names one state, worst first', () => {
    expect(aiState(ready)).toBe('ready');
    expect(aiState({ ...ready, busy: true })).toBe('busy');
    expect(aiState({ ...ready, busy: true, modelPresent: false })).toBe('missing');
    expect(aiState({ ...ready, reachable: false, modelPresent: false })).toBe('offline');
    expect(aiState({ ...ready, configured: false, reachable: false })).toBe('off');
  });

  it('formats durations', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(850)).toBe('850 ms');
    expect(formatDuration(42_000)).toBe('42 s');
    expect(formatDuration(125_000)).toBe('2 min 5 s');
  });

  it('shows the state on the footer chip', () => {
    const { rerender } = render(<StatusFooter demoActive={false} aiStatus={ready} />);
    expect(screen.getByTestId('status-footer-chip').textContent).toBe('Local AI: ready');
    rerender(<StatusFooter demoActive={false} aiStatus={{ ...ready, reachable: false }} />);
    expect(screen.getByTestId('status-footer-chip').textContent).toBe('Local AI: offline');
    rerender(<StatusFooter demoActive={false} />);
    expect(screen.getByTestId('status-footer-chip').textContent).toBe('Local AI: checking…');
  });

  it('renders Providers, Routing, Tuning and Activity tabs on /ai and persists preferences', async () => {
    const calls = mockFetch((url) => {
      if (url === '/api/ai/status') return json(ready);
      if (url === '/api/tailor/preferences') {
        return json({ standing_instructions: 'Lead with Kubernetes metrics.' });
      }
      return json({});
    });

    renderView();
    expect(screen.getByTestId('local-ai-view')).toBeTruthy();

    // Providers tab: subscriptions + local runtime controls
    expect(screen.getByTestId('ai-provider-claude')).toBeTruthy();
    expect(screen.getByTestId('ai-provider-codex')).toBeTruthy();
    expect(screen.getByTestId('ai-provider-antigravity')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'llama.cpp' }));
    expect(readAiConfig().local.runtime).toBe('llama-cpp');
    expect(readAiConfig().local.endpoint).toBe('http://127.0.0.1:8081');

    fireEvent.click(screen.getByRole('switch', { name: 'Enable ChatGPT / Codex' }));
    expect(JSON.parse(window.localStorage.getItem(AI_CONFIG_KEY) ?? '{}').subscriptions.codex.enabled).toBe(
      true,
    );

    // Routing tab
    fireEvent.click(screen.getByRole('tab', { name: 'Routing' }));
    expect(await screen.findByTestId('ai-routing-tab')).toBeTruthy();
    expect(screen.getByTestId('ai-route-tailor')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Use fallback' }));
    expect(readAiConfig().busyPolicy).toBe('fallback');

    // Tuning tab: live standing tailoring instructions
    fireEvent.click(screen.getByRole('tab', { name: 'Tuning' }));
    expect(await screen.findByTestId('ai-tuning-tab')).toBeTruthy();
    const box = await screen.findByLabelText('Standing tailoring instructions');
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe('Lead with Kubernetes metrics.'));
    fireEvent.change(box, { target: { value: 'Lead with Rust and K8s metrics.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save instructions' }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url === '/api/tailor/preferences' &&
            c.method === 'PUT' &&
            (c.body as { standing_instructions?: string })?.standing_instructions ===
              'Lead with Rust and K8s metrics.',
        ),
      ).toBe(true),
    );

    // Activity tab: live 24h status section
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
    const section = await screen.findByTestId('local-ai-section');
    expect(section.textContent).toContain('qwen3.5:9b');
    expect(section.textContent).toContain('Loaded · 6.5 GB');
    expect(section.textContent).toContain('job-score/v1, tailor/v1');
    expect(section.textContent).toContain('42 s');
  });

  it('says how to turn AI on when it is off', async () => {
    mockFetch(() => json({ ...ready, configured: false, reachable: false }));
    renderSection();
    expect(await screen.findByText(/AI is off/)).toBeTruthy();
  });

  it('status does not fall back to demo values on a server error', async () => {
    mockFetch(() => json({ error: 'db down', code: 'DATABASE_ERROR' }, 500));
    await expect(careerApi.getAiStatus()).rejects.toMatchObject({ status: 500 });
  });
});

describe('client hits the real API routes', () => {
  it('evaluate posts to /api/ai/evaluate/{id} then reads the job', async () => {
    const calls = mockFetch((url) =>
      url.startsWith('/api/ai/') ? json({ evaluation_id: 'e1' }) : json(jobFixture.detail),
    );
    await careerApi.evaluateJob('job 1');
    expect(calls[0]).toEqual({ url: '/api/ai/evaluate/job%201', method: 'POST', body: {} });
    expect(calls[1]).toMatchObject({ url: '/api/jobs/job%201', method: 'GET' });
  });

  it('evaluate surfaces an offline model instead of demo data', async () => {
    mockFetch(() => json({ error: 'offline', code: 'LOCAL_AI_UNAVAILABLE' }, 503));
    await expect(careerApi.evaluateJob('j1')).rejects.toMatchObject({
      name: 'ApiError',
      status: 503,
      code: 'LOCAL_AI_UNAVAILABLE',
    });
  });

  it('shows an evaluation made by the local model on the job', () => {
    const detail = jobFixture.detail as unknown as ApiJobDetailResponse;
    const local = {
      ...detail,
      evaluations: [
        { ...detail.evaluations[0]!, id: 'local-1', tier: 'local', provider: 'ollama' },
      ],
    };
    expect(jobDetailFromApi(local).deepEval?.provider).toBe('ollama');
  });

  it('triage maps actions to POST /api/triage/{id}', async () => {
    const calls = mockFetch((url) =>
      url.startsWith('/api/triage/')
        ? json({ job_id: 'j1', triage_status: 'blacklisted', application_id: null })
        : json(jobFixture.detail),
    );
    await careerApi.triageJob('j1', { action: 'reject' });
    expect(calls[0]).toEqual({
      url: '/api/triage/j1',
      method: 'POST',
      body: { action: 'blacklist' },
    });
    expect(toTriageRequest({ action: 'shortlist' })).toEqual({ action: 'shortlist' });
    expect(toTriageRequest({ action: 'skip' })).toEqual({ action: 'skip' });
  });
});

describe('AI error messages', () => {
  const error = (message: string, status: number, code: string) =>
    describeAiError(new ApiError(message, status, code));

  it('explains an off, offline or busy model and keeps other codes', () => {
    expect(error('Local AI is not configured (set …)', 503, 'LOCAL_AI_UNAVAILABLE')).toMatch(
      /AI is off/,
    );
    expect(error('The local model is offline.', 503, 'LOCAL_AI_UNAVAILABLE')).toMatch(/offline/);
    expect(error('busy', 503, 'LOCAL_AI_BUSY')).toMatch(/busy with another request/);
    expect(error('LOCAL_AI_INVALID: bad reply', 502, 'UPSTREAM_ERROR')).toBe(
      'LOCAL_AI_INVALID: bad reply (UPSTREAM_ERROR)',
    );
    expect(describeAiError(new Error('boom'))).toBe('boom');
  });
});
