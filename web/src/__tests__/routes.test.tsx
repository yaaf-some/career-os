/** UI redesign: the Today-first routes, and old addresses that keep working. */
import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { routeTree } from '@/routes/router';

async function land(href: string) {
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [href] }) });
  await router.load();
  const { pathname, search } = router.state.location;
  return { pathname, search: search as Record<string, unknown> };
}

describe('routes', () => {
  it.each([
    ['/', '/'],
    ['/new', '/new'],
    ['/saved', '/saved'],
    ['/profile', '/profile'],
    ['/sources', '/sources'],
    ['/ai', '/ai'],
    ['/settings', '/settings'],
    ['/setup', '/setup'],
    ['/jobs/abc', '/jobs/abc'],
  ])('%s stays at %s', async (href, pathname) => {
    expect((await land(href)).pathname).toBe(pathname);
  });

  it.each([
    ['/today', '/'],
    ['/triage', '/new'],
    ['/files', '/profile'],
    ['/jobs', '/saved'],
  ])('redirects the old %s to %s', async (href, pathname) => {
    expect((await land(href)).pathname).toBe(pathname);
  });

  it('sends the old tracker to the Saved board', async () => {
    expect(await land('/tracker')).toEqual({ pathname: '/saved', search: { view: 'pipeline' } });
  });

  it('moves an old Jobs link on / to /saved with its filters', async () => {
    const to = await land('/?view=pipeline&q=platform&min=70&tags=k8s');
    expect(to.pathname).toBe('/saved');
    expect(to.search).toMatchObject({ view: 'pipeline', q: 'platform', min: 70, tags: ['k8s'] });
  });

  it('keeps Today at / when the search has nothing for Jobs', async () => {
    expect((await land('/?utm=x')).pathname).toBe('/');
  });
});
