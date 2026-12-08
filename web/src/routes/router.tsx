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
import { Button, Empty } from '@/components/ui';
import { LocalAiView } from '@/features/ai/LocalAiView';
import { FilesView } from '@/features/profile/FilesView';
import { JobPage } from '@/features/job/JobPage';
import { toJobTab, type JobTab } from '@/features/job/tabs';
import { parseJobsSearch } from '@/features/jobs/filters';
import { NewView } from '@/features/new/NewView';
import { JobsView } from '@/features/jobs/JobsView';
import { toEditTarget, type EditTarget } from '@/features/settings/connections/edit/target';
import { SettingsView } from '@/features/settings/SettingsView';
import { FirstRunOffer } from '@/features/setup/FirstRunOffer';
import { SetupView } from '@/features/setup/SetupView';
import { SourcesView } from '@/features/sources/SourcesView';
import { TodayView } from '@/features/today/TodayView';

function RootLayout() {
  const path = useRouterState({ select: (state) => state.location.pathname });
  // Setup is a focused flow: no sidebar or dock around it.
  if (path === '/setup') return <Outlet />;
  return (
    <AppShell>
      <FirstRunOffer />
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

const aiRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ai',
  component: LocalAiView,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  // `?edit=mail|digest` opens that connection's edit sheet (onboarding / in-app account and passkeys).
  validateSearch: (search: Record<string, unknown>): { edit?: EditTarget } => {
    const edit = toEditTarget(search.edit);
    return edit ? { edit } : {};
  },
  component: function SettingsRoute() {
    const navigate = useNavigate();
    const { edit } = settingsRoute.useSearch();
    return (
      <SettingsView
        onOpenSources={() => void navigate({ to: '/sources' })}
        edit={edit}
        // Replace, not push: Back after closing a sheet must not reopen it.
        onEditChange={(next) =>
          void navigate({
            to: '/settings',
            search: next ? { edit: next } : {},
            replace: true,
            resetScroll: false,
          })
        }
      />
    );
  },
});

/** First-run setup (onboarding / in-app account and passkeys): passkey, mail, morning email and alerts. */
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  component: SetupView,
});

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
  aiRoute,
  settingsRoute,
  setupRoute,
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
