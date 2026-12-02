import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { FilesView } from '@/features/profile/FilesView';
import { SettingsView } from '@/features/settings/SettingsView';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Candidate profile on Files and Settings', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
  });

  it('shows writable disk profile docs, local project docs, re-digest, and rescore', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const key = `${init?.method ?? 'GET'} ${url}`;
        calls.push(key);
        if (url === '/api/settings') return json({ settings: [] });
        if (url === '/api/sync-runs') return json({ runs: [] });
        if (url === '/api/files') return json({ jobs: [] });
        if (url === '/api/auth/google/status') {
          return json({
            connected: true,
            auth_mode: 'testing',
            account_email: 'you@example.com',
            hours_remaining: 120,
            needs_reconnect: false,
            oauth_configured: true,
            encryption_configured: true,
            missing_scopes: [],
          });
        }
        if (url === '/api/profile/status') {
          return json({
            loaded: true,
            dataDir: '/data',
            docs_writable: true,
            files: [
              {
                name: 'targeting',
                path: 'profile/targeting.yml',
                status: 'verified',
                updatedAt: '2026-11-28',
                useIn: ['scanner', 'fast'],
              },
            ],
            targeting: {
              primaryRoles: ['Platform Engineer', 'DevOps Engineer'],
              secondaryRoles: ['SRE'],
              levelLabel: 'Junior-Mid',
              maxYoe: 4,
              weights: {
                role_stack: 35,
                level_reachability: 25,
                vibe_culture: 25,
                logistics_comp: 15,
              },
              dealbreakerCount: 4,
              boostCount: 5,
            },
            projectDocs: [
              {
                slug: 'preview-platform',
                title: 'Preview Platform Report',
                path: 'profile/projects/preview-platform.md',
                status: 'verified',
                wip: false,
                digested: true,
                updatedAt: '2026-11-28T10:00:00Z',
              },
            ],
            warnings: [],
          });
        }
        if (url === '/api/profile/docs') {
          return json({
            documents: [],
            rules: [{ kind: 'targeting', source: 'file', data: { status: 'verified' } }],
            docs_writable: true,
            docs_writable_reason: null,
            warnings: [],
          });
        }
        if (url === '/api/profile/projects/preview-platform/digest' && init?.method === 'POST') {
          return json({
            slug: 'preview-platform',
            title: 'Preview Platform Report',
            source_sha256: 'abc123',
            digest_md: '### Preview Platform Report',
            triage_digest: 'Summary',
            ai_generated: true,
            updated_at: '2026-11-28T12:00:00Z',
          });
        }
        if (url === '/api/rules/rescore-impact') {
          return json({ awaitingReview: 12, aiSkipped: 3, userSkipped: 2, waiting: 0 });
        }
        if (url === '/api/ai/rescore') {
          return json({ resetCount: 12, scored: 10, provider: 'claude', model: 'haiku' });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <TooltipProvider>
        <ToastProvider>
          <QueryClientProvider client={client}>
            <FilesView />
            <SettingsView />
          </QueryClientProvider>
        </ToastProvider>
      </TooltipProvider>,
    );

    await waitFor(() => expect(screen.getByText('Profile loaded')).toBeTruthy());
    expect(screen.getByTestId('profile-status-card')).toBeTruthy();
    expect(screen.getByText('profile/targeting.yml')).toBeTruthy();
    expect(screen.getByText('Preview Platform Report')).toBeTruthy();
    expect(screen.getByText('Digested')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Refresh digest for Preview Platform Report/i }));
    await waitFor(() =>
      expect(calls).toContain('POST /api/profile/projects/preview-platform/digest'),
    );

    fireEvent.click(await screen.findByRole('button', { name: /rescore 12 jobs/i }));
    await waitFor(() => expect(screen.getByText(/Reset 12 unapplied jobs · Scored 10/)).toBeTruthy());

    expect(calls).toContain('POST /api/ai/rescore');
  });
});
