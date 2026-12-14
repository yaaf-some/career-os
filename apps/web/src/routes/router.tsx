import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { Shell } from '@/app/Shell';

/**
 * The world is its own chunk, with its own stylesheet (world.css), so the shell loads fast and the
 * first-load budget holds. The deep colour shows while it loads.
 */
const World = lazy(() => import('@/app/world/World'));

function WorldPage() {
  return (
    <Suspense fallback={<div className="world-wait" role="status" aria-label="Loading the sea" />}>
      <World />
    </Suspense>
  );
}

function NotFound() {
  return (
    <div className="app">
      <main className="not-here">
        <h1>Not here.</h1>
        <p>That page does not exist.</p>
        <Link to="/">Back to the sea</Link>
      </main>
    </div>
  );
}

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFound });

/** The sea is the app: one route, inside the shell that holds the accent. */
const shellRoute = createRoute({ getParentRoute: () => rootRoute, id: 'shell', component: Shell });
const worldRoute = createRoute({ getParentRoute: () => shellRoute, path: '/', component: WorldPage });

/** The address the app was previewed at before it went live; the owner may have it saved. */
const previewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/next',
  beforeLoad: () => {
    throw redirect({ to: '/', replace: true });
  },
});

export const routeTree = rootRoute.addChildren([shellRoute.addChildren([worldRoute]), previewRoute]);

export const router = createRouter({
  routeTree,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
