import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { SearchPage, SessionPage, TodayPage } from '@/app/pages';
import { Shell } from '@/app/Shell';

/**
 * The world is its own chunk, with its own stylesheet (world.css), so the plain screens load
 * as fast as before and the first-load budget holds. The deep colour shows while it loads.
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
      <main className="screen">
        <h1 className="big">
          Not <em>here.</em>
        </h1>
        <p className="sub">That page does not exist.</p>
        <Link to="/today" className="btn go act">
          Go to Today
        </Link>
      </main>
    </div>
  );
}

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFound });

/** The world at the root, then the plain screens (Today, Search, the session) inside the shell. */
const shellRoute = createRoute({ getParentRoute: () => rootRoute, id: 'shell', component: Shell });
const worldRoute = createRoute({ getParentRoute: () => shellRoute, path: '/', component: WorldPage });
const todayRoute = createRoute({ getParentRoute: () => shellRoute, path: '/today', component: TodayPage });
const searchRoute = createRoute({ getParentRoute: () => shellRoute, path: '/search', component: SearchPage });
/** The session runs inside the shell (accent, You sheet) but hides the bottom bar while it runs. */
const sessionRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/session',
  component: SessionPage,
});

/** The address the app was previewed at before it went live; the owner may have it saved. */
const previewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/next',
  beforeLoad: () => {
    throw redirect({ to: '/', replace: true });
  },
});

export const routeTree = rootRoute.addChildren([
  shellRoute.addChildren([worldRoute, todayRoute, searchRoute, sessionRoute]),
  previewRoute,
]);

export const router = createRouter({
  routeTree,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
