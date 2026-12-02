import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { ThemeProvider } from '@/lib/theme';
import { SettingsView } from '@/features/settings/SettingsView';
import { TrackerView } from '@/features/jobs/PipelineView';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderWithProviders(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <ThemeProvider>
      <ToastProvider>
        <QueryClientProvider client={client}>{ui}</QueryClientProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.classList.remove('dark');
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Grouped TrackerView & Warm Paper SettingsView', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
  });

  it('shows a board column per stage and moves a card from its stage menu', async () => {
    renderWithProviders(<TrackerView onSelectRole={vi.fn()} />);

    const menu = await screen.findByRole('combobox', { name: /Change stage for .* at Example Cloud/ });
    expect(screen.getByRole('region', { name: 'Screen column' }).contains(menu)).toBe(true);

    fireEvent.change(menu, { target: { value: 'interview' } });
    await waitFor(() => {
      expect(screen.getByText('Moved Example Cloud to Interview')).toBeTruthy();
    });
  });

  it('switches the Appearance theme and shows the local model in SettingsView', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({
          url,
          method: init.method ?? 'GET',
          body: init.body ? JSON.parse(String(init.body)) : undefined,
        });
        if (url === '/api/settings') return json({ settings: [] });
        if (url === '/api/auth/google/status') {
          return json({
            connected: false,
            auth_mode: 'testing',
            account_email: null,
            hours_remaining: null,
            needs_reconnect: true,
            oauth_configured: true,
            encryption_configured: true,
            missing_scopes: [],
          });
        }
        if (url === '/api/profile/status') {
          return json({
            loaded: false,
            dataDir: '/data',
            docs_writable: false,
            files: [],
            targeting: null,
            projectDocs: [],
            warnings: [],
          });
        }
        if (url === '/api/ai/status') {
          return json({
            configured: true,
            reachable: true,
            provider: 'ollama',
            model: 'qwen3.5:9b',
            modelPresent: true,
            modelLoaded: false,
            memoryBytes: null,
            busy: false,
            numCtx: 8192,
            promptVersions: ['tailor/v1'],
            last24h: { calls: 2, failures: 0, cacheHits: 0, queued: 0, medianLatencyMs: 9000 },
          });
        }
        if (url === '/api/sources') return json({ sources: [], filtered_audit: [] });
        if (url === '/api/sync-runs') return json({ runs: [] });
        if (url === '/api/caldav/status') {
          return json({
            configured: false,
            eventsCollection: 'interviews',
            todosCollection: 'followups',
            publicUrl: null,
            syncIntervalMinutes: 15,
            pendingPushCount: 0,
            problems: [],
            lastRun: null,
          });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderWithProviders(<SettingsView />);

    await waitFor(() => expect(screen.getByTestId('settings-view')).toBeTruthy());

    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');

    // Local AI lives on its own /ai page now, not inside Settings.
    expect(screen.queryByTestId('local-ai-section')).toBeNull();
    // Drive folders card was removed in EVO-25.
    expect(screen.queryByTestId('drive-folders-card')).toBeNull();
    // Read-only: showing it writes nothing.
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });
});
