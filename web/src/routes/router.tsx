import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect } from '@tanstack/react-router';
import { SearchPage, TodayPage } from '@/app/pages';
import { Shell } from '@/app/Shell';

function NotFound() {
  return (
    <div className="app">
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

/** The app's two places, Today (the briefing) and Search, inside the shell. */
const shellRoute = createRoute({ getParentRoute: () => rootRoute, id: 'shell', component: Shell });
const todayRoute = createRoute({ getParentRoute: () => shellRoute, path: '/', component: TodayPage });
const searchRoute = createRoute({ getParentRoute: () => shellRoute, path: '/search', component: SearchPage });

/** The address the app was previewed at before it went live; the owner may have it saved. */
const previewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/next',
  beforeLoad: () => {
    throw redirect({ to: '/', replace: true });
  },
});

export const routeTree = rootRoute.addChildren([shellRoute.addChildren([todayRoute, searchRoute]), previewRoute]);

export const router = createRouter({
  routeTree,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
