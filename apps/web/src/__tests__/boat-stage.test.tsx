/**
 * W3 Boat tests: fishing floats, wet note catch -> one logbook job page (no RowSheet),
 * chart with four warm lamp colours, living cues & hidden place list, and Reduce Motion crossfade.
 */
import { act, cleanup, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type JobFit, type Prep } from '@/api/api';
import { usePlaceCrossfade, XFADE_MS } from '@/app/world/crossfade';
import { Logbook } from '@/app/world/Logbook';
import Stage from '@/app/world/Stage';
import { application, detail, job, mount, openApp } from './harness';

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('reduce'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Reduce Motion crossfade', () => {
  it('switches cleanly over XFADE_MS when Reduce Motion is set, and immediately otherwise', () => {
    vi.useFakeTimers();
    const onSwitch = vi.fn();
    const { result } = renderHook(() => usePlaceCrossfade(true));
    expect(result.current.phase).toBe('idle');

    act(() => result.current.transition(onSwitch));
    expect(result.current.phase).toBe('out');
    expect(onSwitch).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(Math.round(XFADE_MS / 2)));
    expect(onSwitch).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe('in');

    act(() => vi.advanceTimersByTime(Math.round(XFADE_MS / 2)));
    expect(result.current.phase).toBe('idle');

    const immediate = renderHook(() => usePlaceCrossfade(false));
    const nowSwitch = vi.fn();
    act(() => immediate.result.current.transition(nowSwitch));
    expect(nowSwitch).toHaveBeenCalledTimes(1);
    expect(immediate.result.current.phase).toBe('idle');
    vi.useRealTimers();
  });
});

describe('W3 Boat on /', () => {
  it('shows floats without score numbers, casts into WetNote, and turns into Logbook (no RowSheet)', async () => {
    const j1 = job({ id: 'j-1', title: 'Platform Engineer', company: 'Example Cloud', matchScore: 91 });
    const j2 = job({ id: 'j-2', title: 'Systems Engineer', company: 'Fixture Labs', matchScore: 76 });
    const shallow = job({ id: 'j-3', title: 'Near Miss', company: 'Demo Co', matchScore: 58 });
    const sent = application({
      applicationId: 'a-1',
      jobId: 'j-s',
      stage: 'applied',
      nextFollowUpAt: '2026-12-01T00:00:00Z',
    });
    vi.spyOn(api, 'hintsShown').mockResolvedValue(['note']);
    const remove = vi.spyOn(api, 'removeJob').mockResolvedValue({ removed: true });

    await openApp('/', {
      jobs: { jobs: [j1, j2, shallow], total: 3 },
      tracker: { entries: [sent] },
      detail: (id) => detail({ id, title: 'Platform Engineer', company: 'Example Cloud' }),
      fit: () =>
        ({
          profileLoaded: true,
          overriddenRule: null,
          fit: {
            verdict: 'score',
            score: 91,
            primaryRule: null,
            matchedRules: [],
            parts: [],
            gaps: [],
            flags: [],
            engineVersion: 1,
            createdAt: '',
          },
          strip: [
            {
              skill: 'Kubernetes',
              level: 'must',
              quote: 'run k8s',
              tags: ['kubernetes'],
              coverage: 'covered',
            },
          ],
        }) as JobFit,
    });

    // Floats appear without score numbers; living cues and hidden place list agree.
    const floatBtn = await screen.findByRole('button', { name: /Platform Engineer/ });
    expect(floatBtn.textContent).not.toMatch(/91/);
    const nav = screen.getByRole('navigation', { name: 'Places' });
    expect(nav.textContent).toContain('Boat, you are here');
    expect(nav.textContent).toContain('Open water');
    expect(nav.textContent).toContain('Below');

    // Tap float -> WetNote opens -> Read the posting opens Logbook directly (no RowSheet).
    fireEvent.click(floatBtn);
    expect(await screen.findByRole('heading', { name: 'Platform Engineer' })).toBeTruthy();
    expect(screen.getByText('a strong match')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Read the posting' }));

    expect(await screen.findByText('First paragraph of the posting.')).toBeTruthy();
    expect(screen.getByText(/1 of 1/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep it in the logbook' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Let it go' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove from list' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('j-1'));
    expect(await screen.findByText(/Removed from your list/)).toBeTruthy();
  });

  it('opens the Chart with four warm lamp colours (amber default) and switches .app[data-accent]', async () => {
    vi.spyOn(api, 'hintsShown').mockResolvedValue(['note']);
    mount(
      <div className="app" data-accent="amber">
        <Stage />
      </div>,
      { jobs: { jobs: [], total: 0 }, tracker: { entries: [] } },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open your chart' }));
    expect(await screen.findByRole('heading', { name: 'Your chart' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Amber' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Tallow' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hearth' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copper' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a job you found' })).toBeTruthy();
  });
});

describe('Logbook unified job page', () => {
  it('includes stage outcomes, interview prep, copy and export inside the logbook', async () => {
    const keptOrInterview = job({
      id: 'j-iv',
      title: 'Site Reliability Engineer',
      company: 'Mock Networks',
      triageStatus: 'shortlisted',
      stage: 'interviewing',
    });
    const app = application({
      applicationId: 'a-iv',
      jobId: 'j-iv',
      title: 'Site Reliability Engineer',
      company: 'Mock Networks',
      stage: 'interviewing',
    });
    vi.spyOn(api, 'templates').mockResolvedValue({ templates: [] });
    vi.spyOn(api, 'cvTemplates').mockResolvedValue({ templates: [] });
    vi.spyOn(api, 'draft').mockResolvedValue(null);
    vi.spyOn(api, 'cv').mockResolvedValue(null);
    vi.spyOn(api, 'job').mockResolvedValue(
      detail({ id: 'j-iv', title: 'Site Reliability Engineer', company: 'Mock Networks' }),
    );
    vi.spyOn(api, 'fit').mockResolvedValue({
      profileLoaded: true,
      overriddenRule: null,
      fit: null,
      strip: [],
    });
    vi.spyOn(api, 'prep').mockResolvedValue({
      company: 'Mock Networks',
      title: 'Site Reliability Engineer',
      items: [
        {
          skill: 'Linux',
          level: 'must',
          quote: 'Linux kernels',
          state: 'talk',
          why: null,
          facts: [{ factId: 'f1', versionId: 'v1', statement: 'Ran Linux fleets.' }],
        },
      ],
      counts: { talk: 1, near: 0, prepare: 0 },
    } as Prep);
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue({ entries: [] });

    mount(
      <Logbook
        open
        at="j-iv"
        entries={[app]}
        jobs={[keptOrInterview]}
        onClose={() => {}}
        onSealed={() => {}}
      />,
    );

    expect(await screen.findByText('Interview prep')).toBeTruthy();
    expect(screen.getByText('Ran Linux fleets.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Offer' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'j-iv', stage: 'offer' })),
    );
    expect(await screen.findByText(/An offer/)).toBeTruthy();
  });
});

describe('Open water navigation, bottles, and 28-day edge drawer (#449 W4)', () => {
  it('sails to Open water via Chart, surfaces overdue and 28-day edge bottles without numbers, and runs Keep waiting / Let it go + Undo', async () => {
    const { render, screen, within, fireEvent } = await import('@testing-library/react');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { Context } = await import('../app/context');
    const { default: Stage } = await import('../app/world/Stage');
    const { api } = await import('../api/api');
    const demo = await import('../api/demo');
    const { vi } = await import('vitest');

    const spies = [
      vi.spyOn(api, 'jobs').mockResolvedValue(demo.DEMO_JOBS),
      vi.spyOn(api, 'tracker').mockResolvedValue(demo.DEMO_TRACKER),
      vi.spyOn(api, 'job').mockImplementation((id) => Promise.resolve(demo.demoJob(id))),
      vi.spyOn(api, 'fit').mockImplementation((id) => Promise.resolve(demo.demoFit(id))),
      vi.spyOn(api, 'prep').mockImplementation((id) => Promise.resolve(demo.demoPrep(id))),
      vi.spyOn(api, 'updateApplication').mockResolvedValue(demo.DEMO_TRACKER),
    ];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    try {
      render(
        <QueryClientProvider client={qc}>
          <Context.Provider value={{ accent: 'amber', setAccent: () => {} }}>
            <Stage />
          </Context.Provider>
        </QueryClientProvider>,
      );

      const chartBtn = await screen.findByRole('button', { name: 'Open your chart' });
      fireEvent.click(chartBtn);

      const chartDialog = await screen.findByRole('dialog', { name: 'Your chart' });
      const openWaterBtn = within(chartDialog).getByRole('button', { name: /Open water/i });
      fireEvent.click(openWaterBtn);

      expect(await screen.findByText('Open water', { selector: '.w-place' })).toBeTruthy();

      const dueBottle = await screen.findByRole('button', { name: /Mock Networks/i });
      expect(dueBottle.textContent).toContain('Nudge ready');
      expect(dueBottle.textContent).not.toMatch(/\d/);

      const edgeBottle = await screen.findByRole('button', { name: /Placeholder Labs/i });
      expect(edgeBottle.textContent).toContain('Keep or let go?');
      expect(edgeBottle.textContent).not.toMatch(/\d/);

      fireEvent.click(edgeBottle);
      const logbook = await screen.findByRole('dialog', { name: 'Your logbook' });
      expect(within(logbook).getByText('Platform Engineer')).toBeTruthy();
      expect(within(logbook).getByText(/Keep waiting two more weeks, or let it go\?/i)).toBeTruthy();

      const keepWaitingBtn = within(logbook).getByRole('button', { name: /Keep waiting until/i });
      fireEvent.click(keepWaitingBtn);
      await within(logbook).findByText(/Waiting until/i);
      expect(spies[5]).toHaveBeenCalledWith(
        expect.objectContaining({ jobId: 'd-9', nextFollowUpAt: expect.any(String) }),
      );

      fireEvent.click(within(logbook).getByRole('button', { name: 'Undo' }));
      const letItGoBtn = await within(logbook).findByRole('button', { name: 'Let it go' });
      fireEvent.click(letItGoBtn);
      await within(logbook).findByText(/Let go\. Quiet, not erased\./i);
      expect(spies[5]).toHaveBeenCalledWith({ jobId: 'd-9', stage: 'closed', nextFollowUpAt: null });
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

describe('Harbour buildings, daily key priority, and modal sheets (#450 W5)', () => {
  it('sails to Harbour via Chart, surfaces Lighthouse/Boathouse/Office with key check first, templates/facts, and replies + stakes', async () => {
    const { render, screen, within, fireEvent } = await import('@testing-library/react');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { Context } = await import('../app/context');
    const { default: Stage } = await import('../app/world/Stage');
    const { api } = await import('../api/api');
    const demo = await import('../api/demo');
    const { vi } = await import('vitest');

    localStorage.removeItem('career-os-world-bottle');

    const spies = [
      vi.spyOn(api, 'jobs').mockResolvedValue(demo.DEMO_JOBS),
      vi.spyOn(api, 'tracker').mockResolvedValue({
        entries: [
          ...demo.DEMO_TRACKER.entries,
          {
            ...demo.DEMO_TRACKER.entries[0],
            applicationId: 'app-reply',
            jobId: 'd-reply',
            company: 'Reply Co',
            title: 'Staff Engineer',
            stage: 'recruiter',
          },
        ],
      }),
      vi.spyOn(api, 'sources').mockResolvedValue(demo.DEMO_SOURCES),
      vi.spyOn(api, 'policy').mockResolvedValue(demo.DEMO_POLICY),
      vi.spyOn(api, 'facts').mockResolvedValue(demo.DEMO_FACTS),
      vi.spyOn(api, 'cvTemplates').mockResolvedValue({ templates: [] }),
      vi.spyOn(api, 'templates').mockResolvedValue({ templates: [] }),
      vi.spyOn(api, 'usage').mockResolvedValue({
        ...demo.DEMO_USAGE,
        credentials: {
          checkedAt: '2026-12-16T06:00:00Z',
          lines: ['Deploy token expires in 6 days'],
        },
      }),
    ];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    try {
      render(
        <QueryClientProvider client={qc}>
          <Context.Provider value={{ accent: 'amber', setAccent: () => {} }}>
            <Stage />
          </Context.Provider>
        </QueryClientProvider>,
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Open your chart' }));
      const chart = await screen.findByRole('dialog', { name: 'Your chart' });
      fireEvent.click(within(chart).getByRole('button', { name: /^Harbour$/i }));

      expect(await screen.findByText('Harbour', { selector: '.w-place' })).toBeTruthy();

      const lhBtn = await screen.findByRole('button', { name: /Lighthouse/i });
      expect(lhBtn.getAttribute('data-lit')).toBe('true');
      expect(lhBtn.textContent).toContain('1 key needs you');

      fireEvent.click(lhBtn);
      const lhDialog = await screen.findByRole('dialog', { name: 'Lighthouse' });
      expect(await within(lhDialog).findByText('Keys need attention')).toBeTruthy();
      expect(within(lhDialog).getAllByText('Deploy token expires in 6 days').length).toBeGreaterThanOrEqual(
        1,
      );
      expect(within(lhDialog).getByRole('button', { name: 'Scan now' })).toBeTruthy();
      expect(within(lhDialog).getByRole('button', { name: 'Run extraction' })).toBeTruthy();
      expect(within(lhDialog).getByText('Weekly postings')).toBeTruthy();

      fireEvent.click(within(lhDialog).getByRole('button', { name: 'Back to Harbour' }));

      const bhBtn = await screen.findByRole('button', { name: /Boathouse/i });
      expect(bhBtn.getAttribute('data-lit')).toBe('true');
      fireEvent.click(bhBtn);
      const bhDialog = await screen.findByRole('dialog', { name: 'Boathouse' });
      expect(within(bhDialog).getByRole('button', { name: /Your facts/i })).toBeTruthy();
      expect(within(bhDialog).getByRole('button', { name: /CV template/i })).toBeTruthy();
      expect(within(bhDialog).getByRole('button', { name: /Cover note template/i })).toBeTruthy();
      fireEvent.click(within(bhDialog).getByRole('button', { name: 'Back to Harbour' }));

      const officeBtn = await screen.findByRole('button', { name: /Harbour office/i });
      expect(officeBtn.getAttribute('data-lit')).toBe('true');
      expect(officeBtn.textContent).toContain('A reply is waiting');
      fireEvent.click(officeBtn);
      const officeDialog = await screen.findByRole('dialog', { name: 'Harbour office' });
      expect(within(officeDialog).getByText('Replies')).toBeTruthy();
      expect(within(officeDialog).getByText(/Reply Co/)).toBeTruthy();
      expect(within(officeDialog).getByText('Milestones')).toBeTruthy();
      expect(within(officeDialog).getByText('Offer')).toBeTruthy();
      fireEvent.click(within(officeDialog).getByRole('button', { name: 'Back to Harbour' }));
      expect(
        (await screen.findByRole('button', { name: /Harbour office/i })).getAttribute('data-lit'),
      ).toBeNull();
    } finally {
      for (const s of spies) s.mockRestore();
      localStorage.removeItem('career-os-world-bottle');
    }
  });
});

describe('Below and Seabed navigation, reef stones, skill weights & SunkLog (#451 W6)', () => {
  it('lazily loads deep fits only underwater, opens Reef Stone -> WetNote, inline weight lift -> WetNote, and Seabed -> SunkLog', async () => {
    const { render, screen, within, fireEvent } = await import('@testing-library/react');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { Context } = await import('../app/context');
    const { default: Stage } = await import('../app/world/Stage');
    const { api } = await import('../api/api');
    const demo = await import('../api/demo');
    const { vi } = await import('vitest');

    const fitSpy = vi.spyOn(api, 'fit').mockImplementation((id) => Promise.resolve(demo.demoFit(id)));
    const triageSpy = vi.spyOn(api, 'triage').mockResolvedValue({ status: 'pending_triage' });
    const spies = [
      vi.spyOn(api, 'jobs').mockResolvedValue(demo.DEMO_JOBS),
      vi.spyOn(api, 'tracker').mockResolvedValue(demo.DEMO_TRACKER),
      vi.spyOn(api, 'job').mockImplementation((id) => Promise.resolve(demo.demoJob(id))),
      fitSpy,
      vi.spyOn(api, 'prep').mockImplementation((id) => Promise.resolve(demo.demoPrep(id))),
      triageSpy,
    ];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    try {
      const { container } = render(
        <QueryClientProvider client={qc}>
          <Context.Provider value={{ accent: 'amber', setAccent: () => {} }}>
            <Stage />
          </Context.Provider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText('Boat', { selector: '.w-place' })).toBeTruthy();
      expect(fitSpy).not.toHaveBeenCalledWith('d-11');

      fireEvent.click(screen.getByRole('button', { name: 'Look below' }));
      expect(await screen.findByText('Below', { selector: '.w-place' })).toBeTruthy();
      expect(container.querySelector('main.wl')?.getAttribute('data-below')).toBe('true');
      expect(container.querySelector('main.wl')?.getAttribute('data-seabed')).toBe('false');

      const stoneBtn = await screen.findByRole('button', {
        name: /Systems Administrator.*Terraform holds it under/i,
      });
      expect(stoneBtn).toBeTruthy();

      const weightBtn = await screen.findByRole('button', { name: /Terraform.*Holds 3 jobs under/i });
      fireEvent.click(weightBtn);
      expect(weightBtn.getAttribute('aria-expanded')).toBe('true');

      const liftRegion = await screen.findByRole('region', { name: 'Jobs held by Terraform' });
      const heldJob = within(liftRegion).getByRole('button', { name: /Network Engineer/i });
      fireEvent.click(heldJob);

      const note = await screen.findByRole('dialog', { name: /Network Engineer/i });
      expect(note).toBeTruthy();
      fireEvent.click(within(note).getByRole('button', { name: /Hang it back/i }));

      fireEvent.click(screen.getByRole('button', { name: 'Dive to Seabed' }));
      expect(await screen.findByText('Seabed', { selector: '.w-place' })).toBeTruthy();
      expect(container.querySelector('main.wl')?.getAttribute('data-seabed')).toBe('true');

      const sunkBtn = await screen.findByRole('button', { name: /Solutions Engineer/i });
      fireEvent.click(sunkBtn);

      const sunkDialog = await screen.findByRole('dialog', { name: /Solutions Engineer/i });
      fireEvent.click(within(sunkDialog).getByRole('button', { name: 'Bring it back' }));
      expect(triageSpy).toHaveBeenCalledWith('d-9', 'restore');
      expect(await within(sunkDialog).findByRole('button', { name: 'Undo' })).toBeTruthy();
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

describe('Living light & search weather (#452 W7)', () => {
  it('switches Chart solar hours (Dawn/Day/Dusk/Night), reflects 7-day late swell and recent-send starry weather on main.wl', async () => {
    const { render, screen, within, fireEvent } = await import('@testing-library/react');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { Context } = await import('../app/context');
    const { default: Stage } = await import('../app/world/Stage');
    const { api } = await import('../api/api');
    const demo = await import('../api/demo');
    const { vi } = await import('vitest');

    localStorage.removeItem('career-os-world-light');
    const now = Date.now();
    const isoOffset = (days: number) => new Date(now + days * 86_400_000).toISOString();

    const trackerSpy = vi.spyOn(api, 'tracker').mockResolvedValue({
      entries: [
        {
          ...demo.DEMO_TRACKER.entries[2],
          lastActivityAt: isoOffset(-0.4),
          nextFollowUpAt: isoOffset(6),
        },
      ],
    });
    const spies = [
      vi.spyOn(api, 'jobs').mockResolvedValue(demo.DEMO_JOBS),
      trackerSpy,
      vi.spyOn(api, 'place').mockResolvedValue({ place: { lat: 32.08, lon: 34.78 } }),
    ];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    try {
      const { container, unmount } = render(
        <QueryClientProvider client={qc}>
          <Context.Provider value={{ accent: 'amber', setAccent: () => {} }}>
            <Stage />
          </Context.Provider>
        </QueryClientProvider>,
      );

      await screen.findByText('3 on your line');
      expect(container.querySelector('main.wl')?.getAttribute('data-weather')).toBe('starry');

      fireEvent.click(screen.getByRole('button', { name: 'Open your chart' }));
      const chart = await screen.findByRole('dialog', { name: 'Your chart' });
      for (const [label, expected] of [
        ['Dawn', 'dawn'],
        ['Day', 'day'],
        ['Dusk', 'dusk'],
        ['Night', 'night'],
      ] as const) {
        fireEvent.click(within(chart).getByRole('button', { name: label }));
        expect(container.querySelector('main.wl')?.getAttribute('data-time')).toBe(expected);
      }
      fireEvent.click(within(chart).getByRole('button', { name: 'Your clock' }));
      unmount();

      trackerSpy.mockResolvedValue({
        entries: [
          {
            ...demo.DEMO_TRACKER.entries[2],
            lastActivityAt: isoOffset(-15),
            nextFollowUpAt: isoOffset(-8),
          },
        ],
      });
      const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const view2 = render(
        <QueryClientProvider client={qc2}>
          <Context.Provider value={{ accent: 'amber', setAccent: () => {} }}>
            <Stage />
          </Context.Provider>
        </QueryClientProvider>,
      );
      await within(view2.container).findByText('3 on your line');
      expect(view2.container.querySelector('main.wl')?.getAttribute('data-weather')).toBe('swell');
    } finally {
      for (const s of spies) s.mockRestore();
      localStorage.removeItem('career-os-world-light');
    }
  });
});
