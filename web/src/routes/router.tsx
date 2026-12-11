import { createRootRoute, createRoute, createRouter, Link, Outlet, redirect } from '@tanstack/react-router';
import { SessionPage, TodayPage } from '@/app/pages';
import { Shell } from '@/app/Shell';

function NotFound() {
  return (
    <div className="app">
      <main className="screen">
        <h1 className="big">Not here.</h1>
        <p className="sub">That page does not exist.</p>
        <Link to="/" className="btn go act">
          Back to the water
        </Link>
      </main>
    </div>
  );
}

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFound });

/** One place, the water (ADR-029): the tide report and everything under the line, in one scroll. */
const shellRoute = createRoute({ getParentRoute: () => rootRoute, id: 'shell', component: Shell });
const todayRoute = createRoute({ getParentRoute: () => shellRoute, path: '/', component: TodayPage });
/** The session is the dive from it, a card at a time, with the You sheet still in reach. */
const sessionRoute = createRoute({ getParentRoute: () => shellRoute, path: '/session', component: SessionPage });

/**
 * Addresses the owner may have saved: `/next` (the preview before the app went live) and `/search`
 * (its own tab before the water became one place). Both land on the water.
 */
const toWater = (path: string) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    beforeLoad: () => {
      throw redirect({ to: '/', replace: true });
    },
  });

export const routeTree = rootRoute.addChildren([shellRoute.addChildren([todayRoute, sessionRoute]), toWater('/next'), toWater('/search')]);

export const router = createRouter({
  routeTree,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
