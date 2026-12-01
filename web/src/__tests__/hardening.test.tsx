import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { careerApi, isDemoModeActive } from '@/api/client';
import { ToastProvider } from '@/components/ui';
import { ThemeProvider } from '@/lib/theme';
import { SettingsView } from '@/features/settings/SettingsView';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Call = { url: string; method: string; body: unknown };

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({
        url,
        method: init.method ?? 'GET',
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      return handler(url, init);
    }),
  );
  return calls;
}

const serverError = () => json({ error: 'boom', code: 'INTERNAL_ERROR' }, 500);

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false');
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('live API errors are not masked by demo data (JOB-11)', () => {
  const cases: [string, () => Promise<unknown>][] = [
    ['/api/settings', () => careerApi.getSettings()],
    ['/api/auth/google/status', () => careerApi.getGoogleAuthStatus()],
    ['/api/auth/google/url', () => careerApi.startGoogleAuth()],
  ];

  for (const [path, call] of cases) {
    it(`${path}: 500 rejects with ApiError`, async () => {
      mockFetch(serverError);
      await expect(call()).rejects.toMatchObject({ name: 'ApiError', status: 500 });
      expect(isDemoModeActive()).toBe(false);
    });
  }

  it('triage 404 rejects instead of faking a triaged job', async () => {
    mockFetch(() => json({ error: 'job not found', code: 'NOT_FOUND' }, 404));
    await expect(careerApi.triageJob('missing', { action: 'skip' })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('a network failure is an error, never demo data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(careerApi.getSettings()).rejects.toMatchObject({
      name: 'ApiError',
      code: 'NETWORK_ERROR',
    });
    expect(isDemoModeActive()).toBe(false);
  });

  it('listJobs reads every page', async () => {
    const job = (id: string) => ({
      id, title: id, company: 'Example Co', url: 'https://example.com', source_type: 'manual',
      triage_status: 'pending_triage', created_at: '2026-11-01T00:00:00Z', jd_text: null,
    });
    const calls = mockFetch((url) =>
      json({ jobs: [job(url.endsWith('offset=0') ? 'a' : 'b')], total: 2 }),
    );
    const res = await careerApi.listJobs();
    expect(res.jobs.map((j) => j.id)).toEqual(['a', 'b']);
    expect(calls.map((c) => c.url)).toEqual([
      '/api/jobs?limit=200&offset=0',
      '/api/jobs?limit=200&offset=1',
    ]);
  });
});

function renderSettings(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ThemeProvider>
      <ToastProvider>
        <QueryClientProvider client={client}>{ui}</QueryClientProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
}

function settingsApi(overrides: Record<string, () => Response> = {}) {
  return mockFetch((url) => {
    if (overrides[url]) return overrides[url]();
    if (url === '/api/settings') return json({ settings: [] });
    if (url === '/api/integrations/linear') {
      return json({
        configured: true,
        team_key: 'JOB',
        issues: [
          { identifier: 'JOB-42', job_id: 'j1', company: 'Acme', title: 'SRE', updated_at: 'x' },
        ],
      });
    }
    if (url === '/api/auth/google/status') {
      return json({ connected: true, auth_mode: 'testing', missing_scopes: [] });
    }
    return json({ error: 'not found' }, 404);
  });
}

describe('SettingsView hardening (JOB-11)', () => {
  it('shows the Google callback result once and strips it from the URL', async () => {
    window.history.replaceState(null, '', '/settings?google=error&reason=denied');
    settingsApi();
    renderSettings(<SettingsView />);

    const notice = await screen.findByTestId('google-callback-notice');
    expect(notice.textContent).toMatch(/cancelled/i);
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(window.location.pathname).toBe('/settings');
  });

  it('shows a settings error instead of a skeleton or demo data', async () => {
    settingsApi({ '/api/settings': serverError });
    renderSettings(<SettingsView />);
    const alert = await screen.findByText(/Settings could not be loaded/i);
    expect(alert).toBeTruthy();
  });
});
