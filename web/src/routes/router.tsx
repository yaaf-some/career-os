import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useCanGoBack,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { AppShell } from '@/components/AppShell';
import { SearchPage, TodayPage } from '@/rebuild/pages';
import { Shell } from '@/rebuild/Shell';
import { Button, Empty } from '@/components/ui';
import { FilesView } from '@/features/profile/FilesView';
import { JobPage } from '@/features/job/JobPage';
import { toJobTab, type JobTab } from '@/features/job/tabs';
import { parseJobsSearch } from '@/features/jobs/filters';
import { NewView } from '@/features/new/NewView';
import { JobsView } from '@/features/jobs/JobsView';
import { SettingsView } from '@/features/settings/SettingsView';
import { SourcesView } from '@/features/sources/SourcesView';
import { TodayView } from '@/features/today/TodayView';

function RootLayout() {
  // The phone-first rebuild (docs/design/handoff.md) lives under /next with its own shell,
  // beside the live screens, until it replaces them.
  const rebuild = useRouterState({ select: (s) => s.location.pathname.startsWith('/next') });
  if (rebuild) return <Outlet />;
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

function useOpenJob() {
  const navigate = useNavigate();
  return (jobId: string, tab?: JobTab) =>
    void navigate({
      to: '/jobs/$jobId',
      params: { jobId },
      search: tab && tab !== 'overview' ? { tab } : {},
    });
}

function NotFound() {
  const navigate = useNavigate();
  return (
    <Empty
      title="Page not found"
      action={<Button onClick={() => void navigate({ to: '/' })}>Go to Today</Button>}
    />
  );
}

const rootRoute = createRootRoute({ component: RootLayout, notFoundComponent: NotFound });

/** Today is home (UI redesign). The old Jobs home kept its filters in `/`'s search,
 * so a `/` link that carries any of them goes on to `/saved`. */
const todayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: (search: Record<string, unknown>) => search,
  beforeLoad: ({ search }) => {
    const jobs = parseJobsSearch(search);
    if (Object.keys(jobs).length > 0) throw redirect({ to: '/saved', search: jobs, replace: true });
  },
  component: function TodayRoute() {
    const navigate = useNavigate();
    return <TodayView onSelectRole={useOpenJob()} onOpenTriage={() => void navigate({ to: '/new' })} />;
  },
});

/** Every job, as a list or the pipeline board. */
const savedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/saved',
  // The list's filters, sort and layout live here, so Back and links keep them.
  validateSearch: parseJobsSearch,
  component: function SavedRoute() {
    const search = savedRoute.useSearch();
    const navigate = useNavigate();
    return (
      <JobsView
        search={search}
        onSearchChange={(next, options) =>
          void navigate({ to: '/saved', search: next, replace: options?.replace, resetScroll: false })
        }
        onSelectRole={useOpenJob()}
      />
    );
  },
});

const jobRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/jobs/$jobId',
  validateSearch: (search: Record<string, unknown>): { tab?: JobTab } => {
    const tab = toJobTab(search.tab);
    return tab === 'overview' ? {} : { tab };
  },
  component: function JobRoute() {
    const { jobId } = jobRoute.useParams();
    const { tab = 'overview' } = jobRoute.useSearch();
    const navigate = useNavigate();
    const appRouter = useRouter();
    const canGoBack = useCanGoBack();
    return (
      <JobPage
        jobId={jobId}
        tab={tab}
        onTabChange={(next) =>
          void navigate({
            to: '/jobs/$jobId',
            params: { jobId },
            search: next === 'overview' ? {} : { tab: next },
            replace: true,
          })
        }
        onBack={() => (canGoBack ? appRouter.history.back() : void navigate({ to: '/saved' }))}
      />
    );
  },
});

const newRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/new',
  component: function NewRoute() {
    return <NewView onSelectRole={useOpenJob()} />;
  },
});

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/profile',
  component: FilesView,
});

const sourcesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sources',
  component: function SourcesRoute() {
    return <SourcesView onOpenJob={useOpenJob()} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: function SettingsRoute() {
    const navigate = useNavigate();
    return <SettingsView onOpenSources={() => void navigate({ to: '/sources' })} />;
  },
});

const nextRoute = createRoute({ getParentRoute: () => rootRoute, path: '/next', component: Shell });
const nextTodayRoute = createRoute({ getParentRoute: () => nextRoute, path: '/', component: TodayPage });
const nextSearchRoute = createRoute({ getParentRoute: () => nextRoute, path: '/search', component: SearchPage });

/** Old addresses (installed-PWA bookmarks, saved links) keep working. */
const moved = (path: string, to: '/' | '/new' | '/profile' | '/saved', search?: { view: 'pipeline' }) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    beforeLoad: () => {
      throw redirect({ to, search: search ?? {}, replace: true });
    },
  });

const movedRoutes = [
  moved('/today', '/'),
  moved('/ai', '/'),
  moved('/triage', '/new'),
  moved('/files', '/profile'),
  moved('/jobs', '/saved'),
  moved('/tracker', '/saved', { view: 'pipeline' }),
];

export const routeTree = rootRoute.addChildren([
  todayRoute,
  newRoute,
  savedRoute,
  jobRoute,
  profileRoute,
  sourcesRoute,
  settingsRoute,
  nextRoute.addChildren([nextTodayRoute, nextSearchRoute]),
  ...movedRoutes,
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
