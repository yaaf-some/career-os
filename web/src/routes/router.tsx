import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect } from '@tanstack/react-router';
import { SearchPage, TodayPage } from '@/rebuild/pages';
import { Shell } from '@/rebuild/Shell';

function NotFound() {
  return (
    <div className="rb">
      <main className="screen">
        <h1 className="big">
          Not <em>here.</em>
        </h1>
        <p className="sub">That page does not exist.</p>
        <Link to="/" className="btn go act">
          Go to Today
        </Link>
      </main>
    </div>
  );
}

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFound });

/** The app: Today (the briefing) and Search, inside the phone-first shell. */
const shellRoute = createRoute({ getParentRoute: () => rootRoute, id: 'shell', component: Shell });
const todayRoute = createRoute({ getParentRoute: () => shellRoute, path: '/', component: TodayPage });
const searchRoute = createRoute({ getParentRoute: () => shellRoute, path: '/search', component: SearchPage });

/** Addresses from the old app and the rebuild's preview (bookmarks, an installed PWA) land somewhere real. */
const moved = (path: string, to: '/' | '/search') =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    beforeLoad: () => {
      throw redirect({ to, replace: true });
    },
  });

const movedRoutes = [
  moved('/next', '/'),
  moved('/next/search', '/search'),
  moved('/today', '/'),
  moved('/ai', '/'),
  moved('/new', '/'),
  moved('/triage', '/'),
  moved('/profile', '/'),
  moved('/files', '/'),
  moved('/sources', '/'),
  moved('/settings', '/'),
  moved('/saved', '/search'),
  moved('/jobs', '/search'),
  moved('/jobs/$jobId', '/search'),
  moved('/tracker', '/search'),
];

export const routeTree = rootRoute.addChildren([shellRoute.addChildren([todayRoute, searchRoute]), ...movedRoutes]);

export const router = createRouter({
  routeTree,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
