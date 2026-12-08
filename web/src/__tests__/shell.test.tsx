/** UI redesign: the Today-first shell, its two sidebar groups, the phone dock and More. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/AppShell';
import { ToastProvider } from '@/components/ui';
import { ThemeProvider } from '@/lib/theme';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
});

function renderShell(at: string) {
  const root = createRootRoute({
    component: () => (
      <AppShell>
        <Outlet />
      </AppShell>
    ),
  });
  const page = (path: string) =>
    createRoute({ getParentRoute: () => root, path, component: () => <div>Page {path}</div> });
  const router = createRouter({
    routeTree: root.addChildren(
      ['/', '/new', '/saved', '/profile', '/sources', '/ai', '/settings', '/jobs/$jobId'].map(page),
    ),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ThemeProvider>
      <ToastProvider>
        <QueryClientProvider client={qc}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
}

const names = (el: HTMLElement) =>
  within(el)
    .getAllByRole('link')
    .map((a) => a.textContent?.trim());

describe('shell', () => {
  it('groups the sidebar into daily modes and workspace utilities, Today first', async () => {
    renderShell('/');
    const nav = await screen.findByRole('navigation', { name: 'Primary navigation' });
    expect(names(nav)).toEqual(['Today', 'New', 'Saved', 'Profile', 'Sources', 'AI', 'Settings']);
    expect(within(nav).getByRole('link', { name: 'Today' }).getAttribute('aria-current')).toBe('page');
  });

  it('has a 4-tab phone dock and a separate add button', async () => {
    renderShell('/new');
    const dock = await screen.findByRole('navigation', { name: 'Mobile navigation' });
    expect(names(dock)).toEqual(['Today', 'New', 'Saved']);
    expect(within(dock).getByRole('button', { name: 'More' })).toBeTruthy();
    expect(within(dock).getByRole('link', { name: 'New' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: 'Quick add a job' })).toBeTruthy();
  });

  it('marks Saved current on a job page', async () => {
    renderShell('/jobs/abc');
    const dock = await screen.findByRole('navigation', { name: 'Mobile navigation' });
    expect(within(dock).getByRole('link', { name: 'Saved' }).getAttribute('aria-current')).toBe('page');
  });

  it('opens Profile, Sources, AI and Settings from More, and marks More current there', async () => {
    renderShell('/ai');
    const dock = await screen.findByRole('navigation', { name: 'Mobile navigation' });
    const more = within(dock).getByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-current')).toBe('page');
    fireEvent.click(more);
    const sheet = await screen.findByRole('navigation', { name: 'More' });
    expect(names(sheet)).toEqual(['Profile', 'Sources', 'AI', 'Settings']);
    fireEvent.click(within(sheet).getByRole('link', { name: 'Profile' }));
    await waitFor(() => expect(screen.getByText('Page /profile')).toBeTruthy());
  });
});
