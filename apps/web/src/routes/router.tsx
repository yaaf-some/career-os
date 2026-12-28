import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { Shell } from '@/app/Shell';
import { WorldLoading } from '@/app/world/WorldLoading';

/**
 * The world is its own chunk, with its own stylesheet, so the shell loads fast and the first-load
 * budget holds. The document entry artwork stays present while it loads. Since W2 the world is the Boat drawn live
 * with three.js (`Stage.tsx`), which loads three.js as a further chunk asynchronously.
 */
const World = lazy(() => import('@/app/world/Stage'));

function WorldPage() {
  return (
    <Suspense fallback={<WorldLoading phase="preparing" />}>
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
const worldRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/',
  component: WorldPage,
  errorComponent: () => <WorldLoading phase="failed" onRetry={() => window.location.reload()} />,
});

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
