/** The app's two places, and every old address landing on one of them. */
import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { routeTree } from '@/routes/router';

async function land(href: string) {
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [href] }) });
  await router.load();
  return router.state.location.pathname;
}

describe('routes', () => {
  it.each([
    ['/', '/'],
    ['/search', '/search'],
  ])('%s stays at %s', async (href, pathname) => {
    expect(await land(href)).toBe(pathname);
  });

  it.each([
    ['/next', '/'],
    ['/next/search', '/search'],
    ['/today', '/'],
    ['/ai', '/'],
    ['/new', '/'],
    ['/triage', '/'],
    ['/profile', '/'],
    ['/files', '/'],
    ['/sources', '/'],
    ['/settings', '/'],
    ['/saved', '/search'],
    ['/jobs', '/search'],
    ['/jobs/abc', '/search'],
    ['/tracker', '/search'],
  ])('redirects the old %s to %s', async (href, pathname) => {
    expect(await land(href)).toBe(pathname);
  });
});
