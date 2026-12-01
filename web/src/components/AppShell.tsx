import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Briefcase,
  ChevronRight,
  Cpu,
  Ellipsis,
  FolderOpen,
  Inbox,
  Plus,
  Radio,
  Search,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { isDemoModeActive } from '@/api/client';
import {
  useAiStatusQuery,
  useGoogleAuthMutation,
  useGoogleAuthStatusQuery,
  useHealthQuery,
} from '@/api/queries';
import { AlertBanner } from '@/components/AlertBanner';
import { CommandPalette } from '@/components/CommandPalette';
import { shortcutLabel } from '@/components/shortcutLabel';
import { QuickAddDialog } from '@/components/QuickAddDialog';
import { StatusFooter } from '@/components/StatusFooter';
import { Kbd, Sheet, SheetTitle } from '@/components/ui';
import { goToGoogleSignIn } from '@/features/settings/connections/google';
import { cn } from '@/lib/cn';

export type NavPath = '/' | '/new' | '/saved' | '/profile' | '/sources' | '/ai' | '/settings';

interface NavItem {
  to: NavPath;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

/** Daily modes (EVO-22): Today is home, New is the queue, Saved holds every job. */
const PRIMARY_NAV: readonly NavItem[] = [
  { to: '/', label: 'Today', icon: Sun },
  { to: '/new', label: 'New', icon: Inbox },
  { to: '/saved', label: 'Saved', icon: Briefcase },
];

/** Workspace utilities: a quieter sidebar group, and the More sheet on phones. */
const SECONDARY_NAV: readonly NavItem[] = [
  { to: '/profile', label: 'Profile', icon: FolderOpen },
  { to: '/sources', label: 'Sources', icon: Radio },
  { to: '/ai', label: 'AI', icon: Cpu },
  { to: '/settings', label: 'Settings', icon: SlidersHorizontal },
];

/** Job pages belong to Saved. */
const isActive = (to: NavPath, pathname: string) =>
  to === '/'
    ? pathname === '/'
    : to === '/saved'
      ? pathname.startsWith('/saved') || pathname.startsWith('/jobs/')
      : pathname.startsWith(to);

const inMore = (pathname: string) => SECONDARY_NAV.some((item) => isActive(item.to, pathname));

function SidebarLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const Icon = item.icon;
  const active = isActive(item.to, pathname);
  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'tap-control flex min-h-control-sm items-center gap-3 rounded-md px-3 text-sm font-medium',
        active ? 'bg-surface text-primary' : 'text-secondary hover:bg-surface/60 hover:text-primary',
      )}
    >
      <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-accent' : 'text-muted')} />
      <span>{item.label}</span>
    </Link>
  );
}

const DOCK_TAB =
  'tap-control flex min-h-control flex-1 flex-col items-center justify-center gap-0 rounded-full text-2xs font-medium';

interface AppActionsContextValue {
  openQuickAdd: () => void;
  openCommandPalette: () => void;
}

const AppActionsContext = createContext<AppActionsContextValue>({
  openQuickAdd: () => {},
  openCommandPalette: () => {},
});

export function useAppActions(): AppActionsContextValue {
  return useContext(AppActionsContext);
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const healthQuery = useHealthQuery();
  const aiStatusQuery = useAiStatusQuery();
  const googleStatusQuery = useGoogleAuthStatusQuery();
  const googleAuthMutation = useGoogleAuthMutation();

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const openQuickAdd = useCallback(() => setQuickAddOpen(true), []);
  const openCommandPalette = useCallback(() => setCommandOpen(true), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleQuickReconnect = () => {
    googleAuthMutation.mutate(undefined, {
      onSuccess: (res) => goToGoogleSignIn(res.authUrl),
    });
  };

  const demoActive = Boolean(healthQuery.data?.demoMode) || isDemoModeActive();

  const actionsValue = useMemo(
    () => ({ openQuickAdd, openCommandPalette }),
    [openQuickAdd, openCommandPalette],
  );

  return (
    <AppActionsContext.Provider value={actionsValue}>
      <div className="flex min-h-dvh flex-col bg-frame pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] text-primary md:flex-row">
        {/* Desktop sidebar on the tinted frame (Arc-style) */}
        <aside className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-60 md:shrink-0 md:flex-col md:justify-between md:p-4">
          <div className="space-y-5">
            <div className="flex items-center justify-between px-2 pt-1">
              <span className="text-sm font-medium tracking-tight text-primary">Career OS</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openCommandPalette}
                  aria-label="Open command palette"
                  title={`Command palette (${shortcutLabel()})`}
                  className="tap-control flex min-h-control-sm items-center gap-1 rounded-md px-2 text-xs text-muted hover:bg-surface/60 hover:text-primary"
                >
                  <Search className="h-4 w-4" />
                  <Kbd className="border-0 bg-transparent px-0">{shortcutLabel()}</Kbd>
                </button>
                <button
                  type="button"
                  onClick={openQuickAdd}
                  aria-label="Add job URL"
                  title="Add job posting"
                  className="tap-control flex min-h-control-sm min-w-control-sm items-center justify-center rounded-md text-primary hover:bg-surface/60"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <nav className="space-y-4" aria-label="Primary navigation">
              <div className="space-y-1">
                {PRIMARY_NAV.map((item) => (
                  <SidebarLink key={item.to} item={item} pathname={pathname} />
                ))}
              </div>
              <div className="mx-2 border-t border-hairline" />
              <div className="space-y-1">
                {SECONDARY_NAV.map((item) => (
                  <SidebarLink key={item.to} item={item} pathname={pathname} />
                ))}
              </div>
            </nav>
          </div>

          <StatusFooter
            demoActive={demoActive}
            aiStatus={aiStatusQuery.data}
            googleStatus={googleStatusQuery.data}
          />
        </aside>

        {/* Content: a raised, rounded canvas on desktop; on the frame on phones */}
        <div className="flex min-w-0 flex-1 flex-col pt-[env(safe-area-inset-top,0px)] md:my-2 md:mr-2 md:min-h-[calc(100dvh-1rem)] md:rounded-xl md:border md:border-hairline md:bg-canvas md:pt-0 md:shadow-canvas">
          {/* Phones: a quiet title and search; everything else is in the dock. */}
          <header className="flex items-center justify-between gap-2 px-5 pt-2 md:hidden">
            <span className="text-sm font-medium tracking-tight text-secondary">Career OS</span>
            <button
              type="button"
              onClick={openCommandPalette}
              aria-label="Search jobs and commands"
              className="tap-control flex min-h-control min-w-control items-center justify-center rounded-md text-secondary hover:bg-surface/60"
            >
              <Search className="h-5 w-5" />
            </button>
          </header>

          <AlertBanner
            googleStatus={googleStatusQuery.data}
            aiStatus={aiStatusQuery.data}
            isReconnecting={googleAuthMutation.isPending}
            onReconnect={handleQuickReconnect}
          />

          <main className="mx-auto w-full max-w-6xl flex-1 px-5 pb-[calc(7rem+env(safe-area-inset-bottom,0px))] pt-3 md:px-8 md:py-6 md:pb-8">
            {children}
          </main>
        </div>

        {/* Phones: a floating frosted dock above the home indicator, and a detached Add button */}
        <div className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-40 flex items-center gap-3 md:hidden">
          <nav className="glass grid flex-1 grid-cols-4 gap-1 rounded-full p-1" aria-label="Mobile navigation">
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.to, pathname);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(DOCK_TAB, active ? 'bg-accent-soft text-accent-strong' : 'text-secondary')}
                >
                  <Icon className="h-5 w-5" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-current={inMore(pathname) ? 'page' : undefined}
              className={cn(DOCK_TAB, inMore(pathname) ? 'bg-accent-soft text-accent-strong' : 'text-secondary')}
            >
              <Ellipsis className="h-5 w-5" />
              <span>More</span>
            </button>
          </nav>
          <button
            type="button"
            onClick={openQuickAdd}
            aria-label="Quick add a job"
            className="tap-control flex size-13 shrink-0 items-center justify-center rounded-full bg-accent-strong text-accent-ink shadow-floating"
          >
            <Plus className="h-6 w-6" />
          </button>
        </div>

        <Sheet open={moreOpen} onOpenChange={setMoreOpen} ariaLabel="More">
          <div className="px-5 pb-6 pt-2">
            <SheetTitle className="mb-2 text-sm font-semibold text-primary">More</SheetTitle>
            <nav className="divide-y divide-hairline" aria-label="More">
              {SECONDARY_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    className="tap-control flex min-h-control items-center gap-3 py-row text-sm text-primary"
                  >
                    <Icon className="h-5 w-5 text-muted" />
                    <span className="flex-1">{item.label}</span>
                    <ChevronRight className="h-4 w-4 text-muted" />
                  </Link>
                );
              })}
            </nav>
          </div>
        </Sheet>

        <QuickAddDialog
          open={quickAddOpen}
          onOpenChange={setQuickAddOpen}
          onCreated={(jobId) => void navigate({ to: '/jobs/$jobId', params: { jobId } })}
        />
        <CommandPalette
          open={commandOpen}
          onOpenChange={setCommandOpen}
          onOpenQuickAdd={openQuickAdd}
        />
      </div>
    </AppActionsContext.Provider>
  );
}
