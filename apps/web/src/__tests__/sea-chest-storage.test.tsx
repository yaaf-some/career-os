/**
 * Sea chest storage: persists every find's state (sealed, opened, chased, kept, thrown_back)
 * through the Worker's D1-backed `/api/chest` endpoints, keeps state across reloads and devices,
 * never blocks a new find because the chest is full, and keeps every job report readable.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type ChestFind, type ChestState } from '@/api/api';
import { chestStateForStage, chestStateForTriage } from '@/app/world/chest';
import { Logbook } from '@/app/world/Logbook';
import { application, detail, job, openApp } from './harness';

async function fromMenu(name: RegExp | string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name }));
}

function makeFakeServer(initial: ChestFind[] = []) {
  const rows = new Map<string, ChestFind>(initial.map((f) => [f.jobId, f]));
  const get = vi.spyOn(api, 'chest').mockImplementation(async () => ({
    finds: [...rows.values()],
  }));
  const put = vi.spyOn(api, 'setChestState').mockImplementation(async (jobId: string, state: ChestState) => {
    const now = new Date().toISOString();
    const existing = rows.get(jobId);
    const find: ChestFind = {
      jobId,
      state,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    rows.set(jobId, find);
    return { find };
  });
  return { rows, get, put };
}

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
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
});

describe('sea chest state mapping', () => {
  it('maps triage and application stages onto the five chest states', () => {
    expect(chestStateForTriage('shortlist')).toBe('kept');
    expect(chestStateForTriage('skip')).toBe('thrown_back');
    expect(chestStateForTriage('blacklist')).toBe('thrown_back');
    expect(chestStateForTriage('restore')).toBe('opened');

    expect(chestStateForStage('shortlisted')).toBe('kept');
    expect(chestStateForStage('applied')).toBe('chased');
    expect(chestStateForStage('recruiter')).toBe('chased');
    expect(chestStateForStage('interviewing')).toBe('chased');
    expect(chestStateForStage('offer')).toBe('chased');
    expect(chestStateForStage('closed')).toBe('thrown_back');
  });
});

describe('sea chest API client', () => {
  it('uses /api/chest with X-CareerOS-Client: web in live mode and never falls back on failure', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        expect(String(url)).toBe('/api/chest/job%201');
        expect(new Headers(init.headers).get('X-CareerOS-Client')).toBe('web');
        return Response.json({
          find: { jobId: 'job 1', state: 'kept', createdAt: 't1', updatedAt: 't2' },
        });
      }
      expect(String(url)).toBe('/api/chest');
      expect(new Headers(init?.headers).get('X-CareerOS-Client')).toBe('web');
      return Response.json({ finds: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(await api.chest()).toEqual({ finds: [] });
    expect((await api.setChestState('job 1', 'kept')).find.state).toBe('kept');

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'down', code: 'INTERNAL' }), { status: 503 }),
    );
    await expect(api.chest()).rejects.toMatchObject({ status: 503 });
  });

  it('answers in demo mode without hitting the network', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await api.chest()).toEqual({ finds: [] });
    expect((await api.setChestState('d-1', 'opened')).find).toMatchObject({
      jobId: 'd-1',
      state: 'opened',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('sea chest persistence through UI flows', () => {
  it('records opened, kept, thrown_back, and chased across reloads, and never downgrades on re-open', async () => {
    const server = makeFakeServer([
      {
        jobId: 'j-kept',
        state: 'kept',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ]);
    const jobs = [
      job({ id: 'j-open', title: 'Role Open', matchScore: 90 }),
      job({ id: 'j-kept', title: 'Role Already Kept', matchScore: 85 }),
      job({ id: 'j-throw', title: 'Role Throw', matchScore: 80 }),
    ];

    vi.spyOn(api, 'triage').mockImplementation(async (_id, action) => ({
      status: action === 'shortlist' ? 'shortlisted' : action === 'skip' ? 'skipped' : 'pending_triage',
    }));

    // First session: open a sealed find -> becomes opened; open an already-kept find -> stays kept.
    await openApp('/', {
      jobs: { jobs, total: jobs.length },
      detail: (id) => detail({ id, title: jobs.find((j) => j.id === id)?.title ?? id }),
    });
    // Re-install our stateful server spies (openApp replaces them in mockApi).
    server.get.mockRestore();
    server.put.mockRestore();
    const s2 = makeFakeServer([
      {
        jobId: 'j-kept',
        state: 'kept',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ]);

    await fromMenu(/^Inventory/);
    const inv = screen.getByRole('dialog', { name: 'Inventory' });
    fireEvent.click(await within(inv).findByRole('button', { name: /Role Open/ }));
    await waitFor(() => expect(s2.rows.get('j-open')?.state).toBe('opened'));
    expect(await within(inv).findByText('First paragraph of the posting.')).toBeTruthy();

    // Keep it -> transitions to kept; Undo -> restores to opened.
    fireEvent.click(within(inv).getByRole('button', { name: 'Keep it in the logbook' }));
    await waitFor(() => expect(s2.rows.get('j-open')?.state).toBe('kept'));
    fireEvent.click(await within(inv).findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(s2.rows.get('j-open')?.state).toBe('opened'));

    // Already-kept find opened from the chest must stay kept, never regress to opened.
    fireEvent.click(within(inv).getByRole('button', { name: 'Back to the inventory' }));
    fireEvent.click(within(inv).getByRole('button', { name: /Role Already Kept/ }));
    await within(inv).findByText('First paragraph of the posting.');
    expect(s2.rows.get('j-kept')?.state).toBe('kept');
    expect(s2.put).not.toHaveBeenCalledWith('j-kept', 'opened');

    // Throwing a find back persists thrown_back.
    fireEvent.click(within(inv).getByRole('button', { name: 'Back to the inventory' }));
    fireEvent.click(within(inv).getByRole('button', { name: /Role Throw/ }));
    fireEvent.click(await within(inv).findByRole('button', { name: 'Let it go' }));
    await waitFor(() => expect(s2.rows.get('j-throw')?.state).toBe('thrown_back'));

    // Simulated reload / second device: fresh mount reads the saved D1 rows from api.chest().
    cleanup();
    const chasingJob = job({
      id: 'j-chase',
      title: 'Role Chase',
      triageStatus: 'shortlisted',
      stage: 'applied',
    });
    const chasingApp = application({
      applicationId: 'a-chase',
      jobId: 'j-chase',
      title: 'Role Chase',
      stage: 'applied',
    });
    vi.spyOn(api, 'updateApplication').mockResolvedValue({ entries: [chasingApp] });
    vi.spyOn(api, 'job').mockResolvedValue(detail({ id: 'j-chase', title: 'Role Chase' }));
    vi.spyOn(api, 'fit').mockResolvedValue({
      profileLoaded: false,
      overriddenRule: null,
      fit: null,
      strip: [],
      brief: null,
    });
    vi.spyOn(api, 'chest').mockImplementation(async () => ({ finds: [...s2.rows.values()] }));
    const putChase = vi.spyOn(api, 'setChestState').mockImplementation(async (jobId, state) => {
      const find: ChestFind = { jobId, state, createdAt: 't1', updatedAt: 't2' };
      s2.rows.set(jobId, find);
      return { find };
    });
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { render } = await import('@testing-library/react');
    const freshQc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={freshQc}>
        <Logbook
          open
          at="j-chase"
          entries={[chasingApp]}
          jobs={[chasingJob]}
          onClose={() => {}}
          onSealed={() => {}}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'They replied' }));
    await waitFor(() => expect(putChase).toHaveBeenCalledWith('j-chase', 'chased'));
    expect(s2.rows.get('j-chase')?.state).toBe('chased');
    expect(s2.rows.get('j-throw')?.state).toBe('thrown_back');
    expect(s2.rows.get('j-kept')?.state).toBe('kept');
    expect(s2.rows.get('j-open')?.state).toBe('opened');
  });

  it('keeps all job reports readable even when chest storage fails or holds more than five finds', async () => {
    const openings = Array.from({ length: 12 }, (_, i) =>
      job({ id: `many-${i}`, title: `Deep Role ${i}`, matchScore: 70 + i }),
    );
    await openApp('/', {
      jobs: { jobs: openings, total: openings.length },
      detail: (id) => detail({ id, title: openings.find((j) => j.id === id)?.title ?? id }),
    });
    vi.spyOn(api, 'chest').mockRejectedValue(new Error('migration not yet applied'));
    vi.spyOn(api, 'setChestState').mockRejectedValue(new Error('migration not yet applied'));

    await fromMenu(/^Inventory/);
    const inv = screen.getByRole('dialog', { name: 'Inventory' });
    await within(inv).findByText('Deep Role 11');
    // Paging stays intact across all 12 finds (no cap blocking finds).
    fireEvent.click(within(inv).getByRole('button', { name: 'Next finds in the chest' }));
    fireEvent.click(within(inv).getByRole('button', { name: 'Next finds in the chest' }));
    fireEvent.click(await within(inv).findByRole('button', { name: /Deep Role 0/ }));
    expect(await within(inv).findByText('First paragraph of the posting.')).toBeTruthy();
  });
});
