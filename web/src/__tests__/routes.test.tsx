/** The app's one place, the session, the old addresses that land on the water, and everything else as "Not here." */
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { routeTree } from '@/routes/router';

afterEach(cleanup);

async function land(href: string) {
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [href] }) });
  await router.load();
  return router;
}

describe('routes', () => {
  it.each([
    ['/', '/'],
    ['/search', '/'],
    ['/session', '/session'],
    ['/next', '/'],
  ])('%s lands on %s', async (href, pathname) => {
    expect((await land(href)).state.location.pathname).toBe(pathname);
  });

  it.each(['/jobs/abc', '/settings', '/saved', '/nowhere'])('%s is not a page', async (href) => {
    const router = await land(href);
    expect(router.state.location.pathname).toBe(href);
    render(<RouterProvider router={router} />);
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Not here.');
  });
});
