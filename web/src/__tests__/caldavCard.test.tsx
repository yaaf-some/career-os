import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { CaldavCard } from '@/features/settings/connections/CaldavCard';
import { describeCaldavError } from '@/features/settings/connections/caldav';
import { ApiError } from '@/api/core';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <CaldavCard />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('CaldavCard', () => {
  it('shows configured collections, last run counts, and triggers manual sync', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url}`);
        if (url === '/api/caldav/status') {
          return json({
            configured: true,
            eventsCollection: 'interviews',
            todosCollection: 'followups',
            publicUrl: 'https://your-mac-mini.your-tailnet.ts.net:5232',
            syncIntervalMinutes: 15,
            pendingPushCount: 0,
            problems: [],
            lastRun: {
              id: 'run-1',
              status: 'succeeded',
              eventsPushed: 1,
              eventsPulled: 2,
              eventsPruned: 0,
              todosPushed: 1,
              todosPulled: 3,
              todosCompleted: 1,
              errorMessage: null,
              startedAt: '2026-12-01T10:00:00Z',
              finishedAt: '2026-12-01T10:00:02Z',
            },
          });
        }
        if (url === '/api/sync/caldav' && method === 'POST') {
          return json({
            id: 'run-2',
            status: 'succeeded',
            eventsPushed: 0,
            eventsPulled: 1,
            eventsPruned: 0,
            todosPushed: 0,
            todosPulled: 0,
            todosCompleted: 0,
            errorMessage: null,
            startedAt: '2026-12-01T10:05:00Z',
            finishedAt: '2026-12-01T10:05:01Z',
          });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderCard();

    await screen.findByText('Connected');
    expect(screen.getByText('/interviews/')).toBeTruthy();
    expect(screen.getByText('/followups/')).toBeTruthy();
    expect(
      screen.getByText('Server URL: https://your-mac-mini.your-tailnet.ts.net:5232'),
    ).toBeTruthy();
    expect(
      screen.getByText(/Events: 2 pulled, 1 pushed, 0 pruned · Reminders: 3 pulled, 1 pushed, 1 done/),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(calls).toContain('POST /api/sync/caldav'));
    await screen.findByText(/CalDAV sync succeeded/);
  });

  it('disables Sync now when CalDAV is unconfigured', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/caldav/status') {
          return json({
            configured: false,
            eventsCollection: 'interviews',
            todosCollection: 'followups',
            publicUrl: null,
            syncIntervalMinutes: 15,
            pendingPushCount: 2,
            problems: [],
            lastRun: null,
          });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderCard();

    await screen.findByText('Not configured');
    expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(describeCaldavError(new ApiError('busy', 409, 'SYNC_IN_PROGRESS'))).toBe(
      'A CalDAV sync is already running.',
    );
  });
});
