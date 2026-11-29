import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { AccessGate } from '@/features/onboarding/AccessGate';
import { HouseholdSection } from '@/features/settings/household/HouseholdSection';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderWith(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ToastProvider>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </ToastProvider>,
  );
}

const me = (status: string, role = 'user') => ({
  login: 'member@household.invalid',
  display_name: 'Member',
  role,
  status,
  google_connected: true,
});

const onboarding = {
  display_name: 'Member',
  status: 'invited',
  google_connected: true,
  output_folder_id: 'folder-123456-fake',
  projects_folder_id: null,
  rules_saved: ['targeting'],
  profile_docs: 0,
  sources: 0,
  docs_left_today: 12,
  can_finish: true,
};

describe('access gate', () => {
  it('shows the not-set-up page to an unknown login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'not set up', code: 'NOT_A_USER' }, 403)),
    );
    renderWith(<AccessGate>app</AccessGate>);
    expect(await screen.findByText("You're not set up yet")).toBeTruthy();
    expect(screen.queryByText('app')).toBeNull();
  });

  it('shows a disabled user that their access is off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'off', code: 'USER_DISABLED' }, 403)),
    );
    renderWith(<AccessGate>app</AccessGate>);
    expect(await screen.findByText('Your access is turned off')).toBeTruthy();
  });

  it('shows the app to an active user', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(me('active', 'admin'))),
    );
    renderWith(<AccessGate>app</AccessGate>);
    expect(await screen.findByText('app')).toBeTruthy();
  });

  it('onboards an invited user and creates profile Docs only after a confirm', async () => {
    const posts: [string, unknown][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          posts.push([url, init.body ? JSON.parse(String(init.body)) : null]);
          if (url === '/api/onboarding/profile-templates') {
            return json({
              keys: ['identity', 'experience'],
              titles: ['Career OS profile: Identity', 'Career OS profile: Experience'],
            });
          }
          return json({
            results: [{ key: 'identity', outcome: 'created', message: null, driveUrl: null }],
          });
        }
        if (url === '/api/me') return json(me('invited'));
        return json(onboarding);
      }),
    );
    renderWith(<AccessGate>app</AccessGate>);
    expect(await screen.findByText('Set up Career OS')).toBeTruthy();
    expect(screen.queryByText('app')).toBeNull();

    // Lands on the first step left to do.
    expect(await screen.findByTestId('onboarding-docs')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create my profile Docs' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Create 2 new Google Docs/)).toBeTruthy();
    expect(posts.map((p) => p[0])).toEqual(['/api/onboarding/profile-templates']);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts.map((p) => p[0])).toEqual(['/api/onboarding/profile-templates']);

    fireEvent.click(screen.getByRole('button', { name: 'Create my profile Docs' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Create Docs' }),
    );
    await waitFor(() =>
      expect(posts.at(-1)).toEqual([
        '/api/profile/docs/move',
        { keys: ['identity', 'experience'] },
      ]),
    );
  });
});

describe('household section', () => {
  const users = [
    {
      id: 'u-admin',
      tailscale_login: 'admin@household.invalid',
      display_name: 'Admin',
      google_email: null,
      role: 'admin',
      status: 'active',
      created_at: '2026-11-29T00:00:00Z',
      onboarded_at: '2026-11-29T00:00:00Z',
    },
    {
      id: 'u-member',
      tailscale_login: 'member@household.invalid',
      display_name: 'Member',
      google_email: 'member@example.com',
      role: 'user',
      status: 'invited',
      created_at: '2026-11-29T00:00:00Z',
      onboarded_at: null,
    },
  ];

  it('lists people, shows the outside steps and confirms before turning someone off', async () => {
    const posts: [string, unknown][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          posts.push([url, init.body ? JSON.parse(String(init.body)) : null]);
          return json(users[1]);
        }
        return json({ users });
      }),
    );
    renderWith(<HouseholdSection />);

    const rows = await screen.findAllByTestId('household-user');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).queryByRole('button')).toBeNull();
    const checklist = within(rows[1]).getByTestId('household-checklist');
    expect(within(checklist).getByText('member@example.com')).toBeTruthy();
    expect(
      within(checklist)
        .getByRole('link', { name: /Tailscale users/ })
        .getAttribute('href'),
    ).toBe('https://login.tailscale.com/admin/users');

    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Turn off' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(posts).toEqual([]);

    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Turn off' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Turn off' }),
    );
    await waitFor(() => expect(posts).toEqual([['/api/household/users/u-member/disable', null]]));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Guest' } });
    fireEvent.change(screen.getByLabelText('Tailscale login'), {
      target: { value: 'guest@household.invalid' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add person' }));
    await waitFor(() =>
      expect(posts.at(-1)).toEqual([
        '/api/household/users',
        { tailscale_login: 'guest@household.invalid', display_name: 'Guest', google_email: '' },
      ]),
    );
  });
});
