import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  Briefcase,
  CalendarCheck2,
  CornerDownRight,
  Cpu,
  FolderOpen,
  Inbox,
  Moon,
  Plus,
  Radar,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { careerApi } from '@/api/client';
import {
  queryKeys,
  useScanSourcesMutation,
  useSyncCaldavMutation,
  useSyncGoogleMutation,
} from '@/api/queries';
import { SECTIONS, scrollToSection, searchJobs } from '@/components/paletteTargets';
import { useSyncMailMutation } from '@/features/settings/connections/mail';
import {
  DialogContent,
  DialogRoot,
  DialogTitle,
  Input,
  Kbd,
  useToast,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { useTheme } from '@/lib/theme';

interface CommandItem {
  id: string;
  label: string;
  group: 'Navigate' | 'Actions' | 'Sections' | 'Jobs';
  detail?: string;
  keywords: string;
  icon: ComponentType<{ className?: string }>;
  run: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  onOpenQuickAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenQuickAdd: () => void;
}) {
  const navigate = useNavigate();
  const scanMutation = useScanSourcesMutation();
  const syncGoogleMutation = useSyncGoogleMutation();
  const syncCaldavMutation = useSyncCaldavMutation();
  const syncMailMutation = useSyncMailMutation();
  const { resolved, toggleLightDark } = useTheme();
  const { showToast } = useToast();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const activeRef = useRef<HTMLButtonElement>(null);
  const jobsQuery = useQuery({
    queryKey: queryKeys.jobs,
    queryFn: () => careerApi.listJobs(),
    enabled: open,
  });

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(
    () => [
      {
        id: 'quick-add',
        label: 'Add job posting URL',
        group: 'Actions',
        keywords: 'quick add url ingest job',
        icon: Plus,
        run: () => {
          onOpenChange(false);
          onOpenQuickAdd();
        },
      },
      {
        id: 'nav-today',
        label: 'Go to Today',
        group: 'Navigate',
        keywords: 'home briefing replies agenda follow-ups',
        icon: CalendarCheck2,
        run: () => {
          onOpenChange(false);
          void navigate({ to: '/' });
        },
      },
      {
        id: 'nav-new',
        label: 'Go to New',
        group: 'Navigate',
        keywords: 'new jobs queue review save skip inbox triage',
        icon: Inbox,
        run: () => {
          onOpenChange(false);
          void navigate({ to: '/new' });
        },
      },
      {
        id: 'nav-saved',
        label: 'Go to Saved',
        group: 'Navigate',
        keywords: 'jobs list board pipeline tracker applications stages',
        icon: Briefcase,
        run: () => {
          onOpenChange(false);
          void navigate({ to: '/saved' });
        },
      },
      {
        id: 'nav-profile',
        label: 'Go to Profile',
        group: 'Navigate',
        keywords: 'profile documents resume cover letter markdown print pdf',
        icon: FolderOpen,
        run: () => {
          onOpenChange(false);
          void navigate({ to: '/profile' });
        },
      },
      {
        id: 'nav-sources',
        label: 'Go to Job Boards & Sources',
        group: 'Navigate',
        keywords: 'ats greenhouse lever reddit audit',
        icon: Radio,
        run: () => {
          onOpenChange(false);
          void navigate({ to: '/sources' });
        },
      },
      {
        id: 'nav-ai',
        label: 'Go to AI',
        group: 'Navigate',
        keywords: 'ai local ollama llama cpp mlx claude codex chatgpt antigravity routing model',
        icon: Cpu,
        run: () => {
          onOpenChange(false);
          void navigate({ to: '/ai' });
        },
      },
      {
        id: 'nav-settings',
        label: 'Go to Settings',
        group: 'Navigate',
        keywords: 'appearance theme google rules',
        icon: Settings,
        run: () => {
          onOpenChange(false);
          void navigate({ to: '/settings' });
        },
      },
      {
        id: 'scan-sources',
        label: 'Scan job boards now',
        group: 'Actions',
        keywords: 'ats reddit fetch refresh scan',
        icon: Radar,
        run: () => {
          onOpenChange(false);
          scanMutation.mutate(undefined, {
            onSuccess: (res) =>
              showToast({
                tone: 'success',
                message: `Scanned ${res.scannedSources} boards · ${res.newMatches} new matches`,
              }),
            onError: () =>
              showToast({ tone: 'danger', message: 'Board scan failed — check Sources' }),
          });
        },
      },
      {
        id: 'sync-caldav',
        label: 'Sync Apple Calendar & Reminders',
        group: 'Actions',
        keywords: 'caldav radicale apple calendar reminders sync',
        icon: CalendarCheck2,
        run: () => {
          onOpenChange(false);
          syncCaldavMutation.mutate(undefined, {
            onSuccess: (res) =>
              showToast({
                tone: res.status === 'partial' || res.status === 'failed' ? 'warning' : 'success',
                message: `CalDAV sync ${res.status} · ${res.eventsPulled + res.todosPulled} pulled, ${res.eventsPushed + res.todosPushed} pushed`,
              }),
            onError: () =>
              showToast({ tone: 'warning', message: 'CalDAV sync unavailable — check Settings' }),
          });
        },
      },
      {
        id: 'sync-mail',
        label: 'Sync Apple Mail',
        group: 'Actions',
        keywords: 'mail imap email replies drafts sync',
        icon: RefreshCw,
        run: () => {
          onOpenChange(false);
          syncMailMutation.mutate(undefined, {
            onSuccess: (run) =>
              showToast({
                tone: run.status === 'failed' ? 'warning' : 'success',
                message: `Mail sync ${run.status} · ${run.items_fetched} threads`,
              }),
            onError: () =>
              showToast({ tone: 'warning', message: 'Mail sync unavailable — check Settings' }),
          });
        },
      },
      {
        id: 'sync-google',
        label: 'Sync Gmail now',
        group: 'Actions',
        keywords: 'google oauth gmail email workspace sync',
        icon: RefreshCw,
        run: () => {
          onOpenChange(false);
          syncGoogleMutation.mutate(undefined, {
            onSuccess: (res) =>
              showToast({
                tone: 'success',
                message: `Google sync ${res.status} · ${res.itemsFetched} items`,
              }),
            onError: () =>
              showToast({ tone: 'warning', message: 'Google sync unavailable — check Settings' }),
          });
        },
      },
      {
        id: 'toggle-theme',
        label: resolved === 'dark' ? 'Switch to Warm Paper Light' : 'Switch to Monochrome Dark',
        group: 'Actions',
        keywords: 'theme appearance dark light mode',
        icon: resolved === 'dark' ? Sun : Moon,
        run: () => {
          toggleLightDark();
          onOpenChange(false);
        },
      },
    ],
    [navigate, onOpenChange, onOpenQuickAdd, resolved, scanMutation, showToast, syncCaldavMutation, syncGoogleMutation, syncMailMutation, toggleLightDark],
  );

  const sectionItems = useMemo<CommandItem[]>(
    () =>
      SECTIONS.map((section) => ({
        id: section.id,
        label: section.label,
        group: 'Sections',
        keywords: section.keywords,
        icon: CornerDownRight,
        run: () => {
          onOpenChange(false);
          void navigate({ to: section.page }).then(() => scrollToSection(section.id));
        },
      })),
    [navigate, onOpenChange],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Sections and jobs only show once something is typed.
    if (!q) return items;
    const commands = [...items, ...sectionItems].filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q),
    );
    const jobs = searchJobs(jobsQuery.data?.jobs ?? [], q).map<CommandItem>((job) => ({
      id: `job-${job.id}`,
      label: job.title,
      detail: job.company,
      group: 'Jobs',
      keywords: '',
      icon: Briefcase,
      run: () => {
        onOpenChange(false);
        void navigate({ to: '/jobs/$jobId', params: { jobId: job.id } });
      },
    }));
    return [...commands, ...jobs];
  }, [items, sectionItems, jobsQuery.data, navigate, onOpenChange, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, filtered.length]);

  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filtered.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      filtered[activeIndex]?.run();
    }
  };

  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ariaLabel="Command palette"
        // Near the top on phones, so the keyboard does not cover it.
        className="max-w-md overflow-hidden p-0 max-md:top-[calc(env(safe-area-inset-top,0px)+0.75rem)] max-md:translate-y-0"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <div
          className="flex items-center gap-2 border-b border-hairline px-4 py-3"
          onKeyDown={handleKeyDown}
        >
          <Search className="h-4 w-4 shrink-0 text-muted" />
          <Input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a job, page or action…"
            aria-label="Search commands"
            className="border-0 bg-transparent px-0 focus-visible:ring-0"
          />
          <span className="max-md:hidden">
            <Kbd>Esc</Kbd>
          </span>
        </div>

        <div className="max-h-[min(18rem,40dvh)] overflow-y-auto p-2" role="listbox" aria-label="Commands">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted">
              No matching commands
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  ref={selected ? activeRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.run}
                  className={cn(
                    'flex w-full items-center justify-between gap-3 rounded-md px-3 py-3 text-left text-sm transition-colors',
                    selected
                      ? 'bg-raised text-primary'
                      : 'text-secondary hover:bg-raised/60',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0',
                        selected ? 'text-accent-strong' : 'text-muted',
                      )}
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">{item.label}</span>
                      {item.detail ? (
                        <span className="block truncate text-xs text-muted">
                          {item.detail}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span className="text-xs text-muted">{item.group}</span>
                </button>
              );
            })
          )}
        </div>
      </DialogContent>
    </DialogRoot>
  );
}
