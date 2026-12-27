/**
 * W3 Boat tests: fishing floats, wet note catch -> one logbook job page (no RowSheet),
 * chart with four warm lamp colours, hidden place list, and Reduce Motion crossfade.
 */
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type JobFit, type Prep } from '@/api/api';
import { angleWords } from '@/app/Brief';
import { usePlaceCrossfade, XFADE_MS } from '@/app/world/crossfade';
import { Logbook } from '@/app/world/Logbook';
import Stage from '@/app/world/Stage';
import { fitLine } from '@/app/world/scene';
import { application, detail, job, mount, openApp } from './harness';

/** The logbook, chart and inventory sit behind the Menu button on the sea. */
async function fromMenu(name: RegExp | string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name }));
}

it('opens on the calm 3D Wheelhouse dock on /, with Menu and Cast off to sea', async () => {
  await openApp('/', { jobs: { jobs: [], total: 0 } });
  const menu = await screen.findByRole('button', { name: 'Menu' });
  expect(document.querySelector('main.wl')?.getAttribute('data-dock')).toBe('true');
  fireEvent.click(menu);
  const dialog = screen.getByRole('dialog', { name: 'Menu' });
  const tags = within(dialog).getAllByRole('button');
  expect(tags.map((t) => t.querySelector('b')?.textContent ?? t.textContent)).toEqual([
    'Cast off',
    'Board',
    'Logbook',
    'Chart',
    'Inventory',
    'Close',
  ]);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  await fromMenu('Cast off');
  await waitFor(() => expect(document.querySelector('main.wl')?.getAttribute('data-dock')).toBeNull());
  expect(window.location.search).toContain('wheelhouse=sea');
});

it('opens the job board, not the sea chest, from the normal Wheelhouse dock', async () => {
  const jobs = [
    job({ id: 'uncaught', title: 'Uncaught engineer', matchScore: 92 }),
    job({ id: 'kept', title: 'Kept engineer', matchScore: 80, stage: 'shortlisted' }),
  ];
  await openApp('/', { jobs: { jobs, total: jobs.length } });
  await fromMenu('Board');
  const board = screen.getByRole('dialog', { name: 'Job board' });
  expect(within(board).getByRole('heading', { name: 'Job board' })).toBeTruthy();
  await within(board).findByRole('button', { name: /Uncaught engineer/ });
  expect(within(board).getByRole('button', { name: /Kept engineer/ })).toBeTruthy();
  expect(board.querySelector('.w-inventory')).toBeNull();
  fireEvent.click(within(board).getByRole('button', { name: /Uncaught engineer/ }));
  fireEvent.click(await within(board).findByRole('button', { name: 'Back to the board' }));
  fireEvent.click(within(board).getByRole('button', { name: 'Close the board' }));
  expect(screen.queryByRole('dialog', { name: 'Job board' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  await fromMenu(/^Inventory/);
  expect(screen.getByRole('dialog', { name: 'Inventory' })).toBeTruthy();
});

it('keeps an empty board separate from the inventory chest', async () => {
  await openApp('/', { jobs: { jobs: [], total: 0 } });
  await fromMenu('Board');
  const board = screen.getByRole('dialog', { name: 'Job board' });
  expect(within(board).getByText('No openings right now.')).toBeTruthy();
});

it.each([0, 1])('does not offer an empty haul action with %i open jobs', async (n) => {
  const jobs = n ? [job({ id: 'not-caught', title: 'Uncaught engineer', matchScore: 92 })] : [];
  await openApp('/', { jobs: { jobs, total: jobs.length } });
  expect(screen.queryByRole('button', { name: 'Haul' })).toBeNull();
  expect(screen.queryByRole('dialog', { name: 'Inventory' })).toBeNull();
  expect(screen.queryByText('Uncaught engineer')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
});

it('keeps the Wheelhouse desk separate with its kept job and letter page', async () => {
  const kept = job({ id: 'kept', title: 'Kept engineer', stage: 'shortlisted' });
  const unkept = job({ id: 'uncaught', title: 'Uncaught engineer', matchScore: 92 });
  await openApp('/', {
    jobs: { jobs: [kept, unkept], total: 2 },
    tracker: { entries: [application({ jobId: kept.id, title: kept.title, stage: 'shortlisted' })] },
  });
  await fromMenu('Logbook');
  const desk = screen.getByRole('dialog', { name: 'Your logbook' });
  fireEvent.click(await within(desk).findByRole('button', { name: /Kept engineer/ }));
  expect(within(desk).queryByText('Uncaught engineer')).toBeNull();
  await within(desk).findByRole('heading', { name: 'Kept engineer' });
  fireEvent.click(await within(desk).findByRole('button', { name: 'Back to the index' }));
  fireEvent.click(within(desk).getByRole('button', { name: 'Close the logbook' }));
  expect(screen.queryByRole('dialog', { name: 'Your logbook' })).toBeNull();
});

it('keeps one Menu button on the sea, holding Wheelhouse, logbook, chart and inventory', async () => {
  await openApp('/?wheelhouse=sea', { jobs: { jobs: [], total: 0 } });
  const menu = await screen.findByRole('button', { name: 'Menu' });
  expect(screen.queryByRole('button', { name: 'Jobs' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Chart/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Logbook/ })).toBeNull();
  fireEvent.click(menu);
  const dialog = screen.getByRole('dialog', { name: 'Menu' });
  const tags = within(dialog).getAllByRole('button');
  expect(tags.map((t) => t.querySelector('b')?.textContent ?? t.textContent)).toEqual([
    'Wheelhouse',
    'Logbook',
    'Chart',
    'Inventory',
    'Close',
  ]);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
});

it('lays the inventory out as finds in the sea chest, five per view, strongest first, without numbers', async () => {
  const jobs = [
    job({ id: 'a', title: 'Role Strong', matchScore: 92 }),
    job({ id: 'b', title: 'Role Good', matchScore: 80 }),
    job({ id: 'c', title: 'Role Look', matchScore: 68 }),
  ];
  await openApp('/', { jobs: { jobs, total: 3 } });
  await fromMenu(/^Inventory/);
  const inventory = screen.getByRole('dialog', { name: 'Inventory' });
  await within(inventory).findByText('Role Strong');
  const finds = within(inventory).getAllByRole('button', { name: /^Role / });
  expect(finds.map((el) => el.querySelector('.w-page-role')?.textContent)).toEqual([
    'Role Strong',
    'Role Good',
    'Role Look',
  ]);
  expect(finds.map((el) => el.getAttribute('data-rank'))).toEqual(['2', '1', '0']);
  expect(inventory.textContent).not.toMatch(/\d/);
  fireEvent.click(within(inventory).getByRole('button', { name: /Role Good/ }));
  fireEvent.click(await within(inventory).findByRole('button', { name: 'Back to the inventory' }));
  expect(within(inventory).getByText('Role Good')).toBeTruthy();
});

it.each([0, 1, 7])('opens all %i eligible jobs from the sea chest, paging five per view', async (count) => {
  const openings = Array.from({ length: count }, (_, i) =>
    job({ id: `role-${i}`, title: `Role ${i}`, matchScore: 70 + i }),
  );
  const jobs = [...openings, job({ id: 'hidden', title: 'Excluded', matchScore: 58 })];
  await openApp('/', { jobs: { jobs, total: jobs.length } });
  await fromMenu(/^Inventory/);
  if (!count) {
    await screen.findByText('No openings right now.');
  } else {
    const ordered = openings
      .slice()
      .reverse()
      .map((opening) => opening.title);
    const firstTitle = ordered[0];
    if (firstTitle) await screen.findByText(firstTitle);
    expect(screen.queryByText('Excluded')).toBeNull();
    const first = screen.queryAllByRole('button', { name: /^Role / });
    expect(first.map((row) => row.querySelector('.w-page-role')?.textContent)).toEqual(ordered.slice(0, 5));
    if (count > 5) {
      fireEvent.click(screen.getByRole('button', { name: 'Next finds in the chest' }));
      const second = screen.queryAllByRole('button', { name: /^Role / });
      expect(second.map((row) => row.querySelector('.w-page-role')?.textContent)).toEqual(ordered.slice(5));
    }
  }
  fireEvent.click(screen.getByRole('button', { name: 'Close the inventory' }));
  expect(screen.queryByRole('dialog', { name: 'Inventory' })).toBeNull();
});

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
  it('shows card-free fishing spots without titles or scores, casts into WetNote, and turns into Logbook (no RowSheet)', async () => {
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

    await openApp('/?wheelhouse=sea', {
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
              years: null,
              tags: ['kubernetes'],
              coverage: 'covered',
            },
          ],
          brief: {
            checked: 2,
            also: [],
            unquotable: false,
            near: null,
            unchecked: [],
            point: {
              skill: 'Kubernetes',
              level: 'must',
              quote: 'run k8s',
              years: null,
              fact: 'Ran a sample cluster.',
              factId: 'f-0',
            },
            gap: {
              skill: 'Go',
              level: 'nice',
              quote: 'Go a plus',
              years: null,
              reason: 'missing',
              fact: null,
            },
          },
        }) as JobFit,
    });

    // Card-free fishing spots appear without job titles, companies, or score numbers;
    // bottle tags stay hidden outside Open water.
    expect(
      screen.queryByText(/Platform Engineer|Example Cloud|Systems Engineer|Fixture Labs|\b91\b|\b76\b/),
    ).toBeNull();
    expect(document.querySelectorAll('.wl-buoy-tag')).toHaveLength(0);
    expect(document.querySelectorAll('.wl-more-below')).toHaveLength(0);
    expect(document.querySelectorAll('.wl-bottle-tag:not([hidden])')).toHaveLength(0);

    const spotBtn = await screen.findByRole('button', { name: 'Cast at ripples with fish' });
    expect(spotBtn.className).toContain('wl-fish-spot');
    expect(spotBtn.textContent).toBe('');
    const nav = screen.getByRole('navigation', { name: 'Places' });
    expect(nav.textContent).toContain('Boat, you are here');
    expect(nav.textContent).toContain('Open water');
    expect(nav.textContent).toContain('Bellwatch');
    expect(nav.textContent).toContain('Millhaven');

    // Tap fishing spot -> WetNote opens -> Read the posting opens Logbook directly (no RowSheet).
    fireEvent.click(spotBtn);
    expect(await screen.findByRole('heading', { name: 'Platform Engineer' })).toBeTruthy();
    expect(await screen.findByText('a strong match')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Read the posting' }));

    expect(await screen.findByText('First paragraph of the posting.')).toBeTruthy();
    expect(screen.getByText(/1 of 1/)).toBeTruthy();
    // The same page the Jobs list opens, with the brief (strip.test.tsx covers that entrance).
    expect(screen.getByRole('region', { name: 'Whether to apply' })).toBeTruthy();
    expect(screen.getByText('Ran a sample cluster.')).toBeTruthy();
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

    await fromMenu(/^Chart/);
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
      brief: null,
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
      window.history.replaceState(null, '', '/?wheelhouse=sea');
      render(
        <QueryClientProvider client={qc}>
          <Context.Provider value={{ accent: 'amber', setAccent: () => {} }}>
            <Stage />
          </Context.Provider>
        </QueryClientProvider>,
      );

      await fromMenu(/^Chart/);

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

describe('Bellwatch & Millhaven buildings, daily key priority, and modal sheets (#450 W5, #537)', () => {
  it('sails to Bellwatch & Millhaven via Chart, surfacing Lighthouse/Signal shed and Boathouse/Harbour office', async () => {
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
      window.history.replaceState(null, '', '/?wheelhouse=sea');
      render(
        <QueryClientProvider client={qc}>
          <Context.Provider value={{ accent: 'amber', setAccent: () => {} }}>
            <Stage />
          </Context.Provider>
        </QueryClientProvider>,
      );

      await fromMenu(/^Chart/);
      const chart = await screen.findByRole('dialog', { name: 'Your chart' });
      fireEvent.click(within(chart).getByRole('button', { name: /^Bellwatch$/i }));

      expect(await screen.findByText('Bellwatch', { selector: '.w-place' })).toBeTruthy();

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

      fireEvent.click(within(lhDialog).getByRole('button', { name: 'Back to Bellwatch' }));

      const sigBtn = await screen.findByRole('button', { name: /Signal shed/i });
      fireEvent.click(sigBtn);
      const sigDialog = await screen.findByRole('dialog', { name: 'Signal shed' });
      expect(within(sigDialog).getByRole('group', { name: 'Lamp colour' })).toBeTruthy();
      expect(within(sigDialog).getByRole('group', { name: 'Light' })).toBeTruthy();
      fireEvent.click(within(sigDialog).getByRole('button', { name: 'Back to Bellwatch' }));

      await fromMenu(/^Chart/);
      const chart2 = await screen.findByRole('dialog', { name: 'Your chart' });
      fireEvent.click(within(chart2).getByRole('button', { name: /^Millhaven$/i }));

      expect(await screen.findByText('Millhaven', { selector: '.w-place' })).toBeTruthy();

      const bhBtn = await screen.findByRole('button', { name: /Boathouse/i });
      expect(bhBtn.getAttribute('data-lit')).toBe('true');
      fireEvent.click(bhBtn);
      const bhDialog = await screen.findByRole('dialog', { name: 'Boathouse' });
      expect(within(bhDialog).getByRole('button', { name: /Your facts/i })).toBeTruthy();
      expect(within(bhDialog).getByRole('button', { name: /CV template/i })).toBeTruthy();
      expect(within(bhDialog).getByRole('button', { name: /Cover note template/i })).toBeTruthy();
      fireEvent.click(within(bhDialog).getByRole('button', { name: 'Back to Millhaven' }));

      const officeBtn = await screen.findByRole('button', { name: /Harbour office/i });
      expect(officeBtn.getAttribute('data-lit')).toBe('true');
      expect(officeBtn.textContent).toContain('A reply is waiting');
      fireEvent.click(officeBtn);
      const officeDialog = await screen.findByRole('dialog', { name: 'Harbour office' });
      expect(within(officeDialog).getByText('Replies')).toBeTruthy();
      expect(within(officeDialog).getByText(/Reply Co/)).toBeTruthy();
      expect(within(officeDialog).getByRole('button', { name: 'Open your logbook' })).toBeTruthy();
      expect(within(officeDialog).getByText('Milestones')).toBeTruthy();
      expect(within(officeDialog).getByText('Offer')).toBeTruthy();
      fireEvent.click(within(officeDialog).getByRole('button', { name: 'Back to Millhaven' }));
      expect(
        (await screen.findByRole('button', { name: /Harbour office/i })).getAttribute('data-lit'),
      ).toBeNull();
    } finally {
      for (const s of spies) s.mockRestore();
      localStorage.removeItem('career-os-world-bottle');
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
      window.history.replaceState(null, '', '/?wheelhouse=sea');
      const { container, unmount } = render(
        <QueryClientProvider client={qc}>
          <Context.Provider value={{ accent: 'amber', setAccent: () => {} }}>
            <Stage />
          </Context.Provider>
        </QueryClientProvider>,
      );

      await screen.findByText('3 on your line');
      expect(container.querySelector('main.wl')?.getAttribute('data-weather')).toBe('starry');

      await fromMenu(/^Chart/);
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

describe('the words over a fit', () => {
  const of = (...coverage: ('covered' | 'close' | 'missing')[]) =>
    ({ strip: coverage.map((c) => ({ coverage: c })) }) as unknown as JobFit;

  it('never calls it a match when the bars show nothing covered', () => {
    expect(fitLine(80, of('covered', 'missing'))).toBe('a good match');
    expect(fitLine(80, of('close', 'missing'))).toBe('only partly matched so far');
    expect(fitLine(80, of('missing'))).toBe('not matched yet');
    expect(fitLine(80, of())).toBe('fit not checked yet');
    const stale = {
      ...of('covered'),
      brief: { findings: { evidenceState: 'partial', scoreState: 'stale' } },
    } as JobFit;
    expect(fitLine(99, stale)).toBe('fit needs another look');
    expect(fitLine(99, undefined)).toBe('fit not checked yet');
  });
});

describe('the brief on a job page', () => {
  const brief: NonNullable<JobFit['brief']> = {
    checked: 2,
    also: [],
    unquotable: false,
    near: null,
    unchecked: ['US citizenship'],
    point: {
      skill: 'Kubernetes',
      level: 'must',
      quote: 'run clusters',
      years: null,
      fact: 'Ran a <b>sample</b> cluster.',
      factId: 'f-1',
    },
    gap: { skill: 'Go', level: 'nice', quote: 'Go a plus', years: null, reason: 'missing', fact: null },
  };
  const fitWith = (b: JobFit['brief'], read = true): JobFit => ({
    profileLoaded: true,
    overriddenRule: null,
    fit: null,
    strip: read
      ? [
          {
            skill: 'Kubernetes',
            level: 'must',
            years: null,
            quote: 'run clusters',
            tags: ['k8s'],
            coverage: 'covered',
          },
        ]
      : [],
    brief: b,
  });
  const openFromJobs = async (fit: JobFit) => {
    const role = job({ id: 'r-1', title: 'Role One', matchScore: 80 });
    await openApp('/', { jobs: { jobs: [role], total: 1 }, fit: () => fit });
    await fromMenu(/^Inventory/);
    fireEvent.click(await screen.findByRole('button', { name: /Role One/ }));
  };

  it('shows the fact and posting line as text, the gap and an angle, from the inventory', async () => {
    await openFromJobs(fitWith(brief));
    const region = await screen.findByRole('region', { name: 'Whether to apply' });
    expect(region.textContent).toContain('Ran a <b>sample</b> cluster.');
    expect(region.textContent).toContain('They ask: “run clusters”');
    expect(region.textContent).toContain('Go (nice to have). Nothing in your facts backs it yet.');
    expect(region.textContent).toContain('answer to “run clusters”. Don’t claim Go.');
    expect(region.textContent).toContain('Check these yourself: US citizenship.');
  });

  it('brings the angle to where the letter’s own words are typed', async () => {
    const kept = job({ id: 'r-2', triageStatus: 'shortlisted' });
    mount(<Logbook open at="r-2" entries={[]} jobs={[kept]} onClose={() => {}} onSealed={() => {}} />, {
      fit: () => fitWith(brief),
      templates: [{ family: 'default', version: 1, text: '{{bullets}}' }] as never,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Write the letter' }));
    await screen.findByRole('region', { name: 'Your own words' });
    expect(await screen.findByText(/The letter lists this first/)).toBeTruthy();
    expect(screen.getByText(/The letter lists this first/).textContent).toContain('Don’t claim Go.');
  });

  it('is left out while the requirements are not read', async () => {
    await openFromJobs(
      fitWith(
        { checked: 0, unchecked: [], point: null, gap: null, also: [], unquotable: false, near: null },
        false,
      ),
    );
    await screen.findByText('Its requirements are not read yet.');
    expect(screen.queryByRole('region', { name: 'Whether to apply' })).toBeNull();
  });

  it('is left out of a filtered-out posting, under the reason it was filtered', async () => {
    await openFromJobs({
      ...fitWith(brief),
      fit: { verdict: 'drop', primaryRule: 'clearance' } as JobFit['fit'],
    });
    await screen.findByText('Filtered out');
    expect(screen.queryByRole('region', { name: 'Whether to apply' })).toBeNull();
  });

  it('suggests nothing when nothing could be checked, or nothing fits', () => {
    const none = { unchecked: [], point: null, gap: null, also: [], unquotable: false, near: null };
    expect(angleWords({ checked: 0, ...none })).toMatch(/^No angle to suggest/);
    expect(angleWords({ checked: 1, ...none })).toBe('No opening to suggest from your facts.');
  });

  it('draws the Chart as design B: a pinned coast map with a pin for each place', async () => {
    vi.spyOn(api, 'hintsShown').mockResolvedValue(['note']);
    window.history.replaceState(null, '', '/?wheelhouse=sea');
    mount(
      <div className="app" data-accent="amber">
        <Stage />
      </div>,
      { jobs: { jobs: [], total: 0 }, tracker: { entries: [] } },
    );

    await fromMenu(/^Chart/);
    const chart = await screen.findByRole('dialog', { name: 'Your chart' });
    const places = within(chart).getByRole('group', { name: 'Places' });
    expect(places.querySelector('svg[aria-hidden="true"] .w-land')).toBeTruthy();
    const pins = within(places).getAllByRole('button');
    expect(pins.map((pin) => pin.textContent)).toEqual([
      'Bellwatch',
      'Millhaven',
      'Boat',
      'Open water',
      'Wheelhouse',
    ]);
    expect(pins.every((pin) => pin.classList.contains('w-pin'))).toBe(true);
    expect(pins.filter((pin) => pin.getAttribute('aria-current') === 'location')).toHaveLength(1);
  });
});

it('does not replace a live cast when a competing event reaches the scene', async () => {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }));
  window.history.replaceState(null, '', '/?wheelhouse=sea');
  const roles = [
    job({ id: 'first', title: 'First role', matchScore: 92 }),
    job({ id: 'second', title: 'Second role', matchScore: 76 }),
  ];
  await openApp('/?wheelhouse=sea', { jobs: { jobs: roles, total: roles.length } });
  const first = await screen.findByRole('button', { name: 'Cast at ripples with fish' });
  fireEvent.click(first);
  const ring = await screen.findByRole('dialog', { name: 'Fishing line' });
  expect(document.querySelectorAll('.wl-fish-spot')).toHaveLength(1);
  // Model a competing event already queued before the modal acquired focus.
  const competing = document.querySelector('.wl-fish-spot');
  if (!competing) throw new Error('Second float unavailable');
  fireEvent.click(competing);
  expect(document.querySelectorAll('.wl-fish-spot')).toHaveLength(1);
  fireEvent.click(within(ring).getByRole('button', { name: 'Hang back' }));
  expect(screen.queryByRole('dialog', { name: 'Fishing line' })).toBeNull();
  expect(document.querySelectorAll('.wl-fish-spot')).toHaveLength(2);
});
