import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileDocsPanel } from '@/features/profile/profile-docs/ProfileDocsPanel';
import { UntrustedMarkdown } from '@/lib/untrusted/UntrustedMarkdown';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const file = (key: string, name: string) => ({
  key,
  name,
  path: `profile/${key}.md`,
  source: 'file',
  status: 'verified',
  neverInResumes: false,
  content: 'Synthetic text.',
  heldBackLines: 0,
  fileExists: true,
  fileStatus: 'verified',
  driveUrl: null,
  syncedAt: null,
  lastError: null,
  canAcceptNewVersion: false,
  moveTitle: `Career OS profile: ${name}`,
});

describe('profile documents', () => {
  it('creates Docs only after the dialog that lists them is confirmed', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          posts.push([url, JSON.parse(String(init.body))]);
          return json({
            results: [
              {
                key: 'identity',
                outcome: 'created_not_linked',
                message: 'The Google Doc was created, but Career OS could not save the link.',
                driveUrl: 'https://docs.example.com/1',
              },
            ],
          });
        }
        if (url === '/api/auth/google/status') return json({ connected: true });
        if (url === '/api/profile/status') {
          return json({ loaded: true, files: [], projectDocs: [], warnings: [] });
        }
        return json({
          documents: [file('identity', 'Identity'), file('experience', 'Experience')],
          rules: [],
          destination: { label: 'the top level of My Drive', folderUrl: null },
          warnings: [],
        });
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProfileDocsPanel />
      </QueryClientProvider>,
    );

    const moveAll = await screen.findByRole('button', { name: /move all to google docs/i });
    await waitFor(() => expect(moveAll).toHaveProperty('disabled', false));
    fireEvent.click(moveAll);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Career OS profile: Identity')).toBeTruthy();
    expect(within(dialog).getByText('the top level of My Drive')).toBeTruthy();
    expect(posts).toEqual([]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Create 2 Google Docs' }));
    await waitFor(() => expect(screen.getByText(/could not save the link/)).toBeTruthy());
    expect(posts).toEqual([['/api/profile/docs/move', { keys: ['identity', 'experience'] }]]);
  });

  it('shows markup in a document as text', () => {
    const { container } = render(
      <UntrustedMarkdown
        variant="document"
        source={'## Title\n- <img src=x onerror=alert(1)> **bold** [x](javascript:alert(1))'}
      />,
    );
    expect(container.querySelector('img, a, script')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelector('strong')?.textContent).toBe('bold');
  });
});
