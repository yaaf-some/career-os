/** The manual controls in You: scan, extraction, the job boards and usage. Every call is answered from test data. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type ExtractionSummary, type Source, type Usage } from '@/api/api';
import { ApiError } from '@/api/request';
import { Boards, Extraction, ScanNow, UsageToday } from '@/app/YouControls';
import { EMPTY_USAGE, mount, SHIPPED_POLICY } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const board = (over: Partial<Source> = {}): Source => ({
  id: 'src-1',
  company: 'Example Cloud',
  provider: 'lever',
  careers_url: 'https://jobs.lever.co/example-co',
  enabled: true,
  last_scanned_at: null,
  last_error: null,
  matched_count: 0,
  ...over,
});

/** Lever switched on and its terms read: the one provider that may scan in these tests. */
const LEVER_ON = {
  policies: [
    { provider: 'ashby', enabled: false, terms_status: 'unclear' as const },
    { provider: 'greenhouse', enabled: false, terms_status: 'unclear' as const },
    { provider: 'lever', enabled: true, terms_status: 'read' as const },
  ],
};

const openYou = async (data: Parameters<typeof mount>[1] = {}) => {
  // The controls as the Port's buildings show them, together on one page.
  const spies = mount(
    <>
      <ScanNow />
      <Extraction />
      <Boards />
      <UsageToday />
    </>,
    data,
  );
  await screen.findByRole('button', { name: 'Scan now' });
  return spies;
};

describe('You: find jobs (scan now)', () => {
  it('says scans are off, and does not offer to scan, while no provider is switched on', async () => {
    const scan = vi.spyOn(api, 'scanNow');
    await openYou({ policy: SHIPPED_POLICY });
    expect(await screen.findByText('Board scans are off until you turn a provider on.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Scan now' }) as HTMLButtonElement).disabled).toBe(true);
    expect(scan).not.toHaveBeenCalled();
  });

  it('says it is checking while the policy loads, and offers nothing yet', async () => {
    await openYou({ policy: new Promise(() => {}) });
    expect(await screen.findByText('Checking which job boards are on.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Scan now' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reports the queued count in plain words, and never says a scan ran', async () => {
    const scan = vi.spyOn(api, 'scanNow').mockResolvedValue({ queued: 2, status: 'queued' });
    await openYou({ policy: LEVER_ON, sources: { sources: [board()], filtered_audit: [] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Scan now' }));
    expect(
      await screen.findByText('Queued 2 board scans. Scans run one at a time, every 15 minutes.'),
    ).toBeTruthy();
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('says so when a single scan is queued', async () => {
    vi.spyOn(api, 'scanNow').mockResolvedValue({ queued: 1, status: 'queued' });
    await openYou({ policy: LEVER_ON, sources: { sources: [board()], filtered_audit: [] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Scan now' }));
    expect(await screen.findByText(/^Queued 1 board scan\./)).toBeTruthy();
  });

  it('explains nothing new was queued when every switched-on board is already waiting', async () => {
    vi.spyOn(api, 'scanNow').mockResolvedValue({ queued: 0, status: 'queued' });
    await openYou({ policy: LEVER_ON, sources: { sources: [board()], filtered_audit: [] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Scan now' }));
    expect(
      await screen.findByText(
        'Nothing new to queue. Every switched-on board is already waiting for its scan.',
      ),
    ).toBeTruthy();
  });

  it('says no board is on when none is switched on', async () => {
    vi.spyOn(api, 'scanNow').mockResolvedValue({ queued: 0, status: 'queued' });
    await openYou({
      policy: LEVER_ON,
      sources: { sources: [board({ enabled: false })], filtered_audit: [] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Scan now' }));
    expect(await screen.findByText('No job board is switched on to scan. Switch one on below.')).toBeTruthy();
  });

  it('shows a failed scan as an error, in words', async () => {
    vi.spyOn(api, 'scanNow').mockRejectedValue(new ApiError('internal error', 500, 'INTERNAL'));
    await openYou({ policy: LEVER_ON, sources: { sources: [board()], filtered_audit: [] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Scan now' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not queue the scan: internal error.');
  });
});

describe('You: run extraction', () => {
  const summary: ExtractionSummary = {
    processed: 3,
    signalRows: 20,
    aiCalls: 3,
    requirementsKept: 5,
    droppedMalformed: 1,
    droppedUnsupported: 0,
    failed: 0,
    stoppedFor: 'budget',
    guarded: 0,
    prefiltered: 0,
    scoring: { scored: 0, dropped: 0, stoppedFor: null },
  };

  it('runs one batch and shows the summary in plain words, with why it stopped', async () => {
    const run = vi.spyOn(api, 'runExtraction').mockResolvedValue(summary);
    await openYou();
    fireEvent.click(await screen.findByRole('button', { name: 'Run extraction' }));
    expect(await screen.findByText('Read 3 postings.')).toBeTruthy();
    expect(screen.getByText('Kept 5 requirements.')).toBeTruthy();
    expect(
      screen.getByText('Dropped 1: the quote was not in the posting, or the answer was malformed.'),
    ).toBeTruthy();
    expect(
      screen.getByText('Stopped early: today’s model budget is used up. The rest waits for tomorrow.'),
    ).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('says when nothing was waiting', async () => {
    vi.spyOn(api, 'runExtraction').mockResolvedValue({
      ...summary,
      processed: 0,
      requirementsKept: 0,
      droppedMalformed: 0,
      stoppedFor: null,
    });
    await openYou();
    fireEvent.click(await screen.findByRole('button', { name: 'Run extraction' }));
    expect(await screen.findByText('Nothing is waiting for extraction.')).toBeTruthy();
  });

  it('shows a failed run as an error', async () => {
    vi.spyOn(api, 'runExtraction').mockRejectedValue(new ApiError('internal error', 500, 'INTERNAL'));
    await openYou();
    fireEvent.click(await screen.findByRole('button', { name: 'Run extraction' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not read the postings: internal error.',
    );
  });
});

describe('You: job boards', () => {
  it('says so when there are no boards', async () => {
    await openYou();
    expect(await screen.findByText('No job boards yet.')).toBeTruthy();
  });

  it('says it is loading while the boards load', async () => {
    await openYou({ sources: new Promise(() => {}) });
    expect(await screen.findByText('Loading job boards.')).toBeTruthy();
  });

  it('shows the error, with a way to try again', async () => {
    const { sources } = await openYou({
      sourcesError: new ApiError('internal error', 500, 'INTERNAL'),
      sources: { sources: [board()], filtered_audit: [] },
    });
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load job boards: internal error.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('switch', { name: 'Scan Example Cloud' })).toBeTruthy();
    expect(sources).toHaveBeenCalledTimes(2);
  });

  it('shows each board with its provider and what its terms allow', async () => {
    await openYou({
      policy: LEVER_ON,
      sources: {
        sources: [
          board(),
          board({
            id: 'src-2',
            company: 'Fixture Labs',
            provider: 'greenhouse',
            enabled: false,
            last_error: 'rate limited',
          }),
        ],
        filtered_audit: [],
      },
    });
    expect(await screen.findByText('Lever. Scanning on.')).toBeTruthy();
    expect(screen.getByText('Greenhouse. Off until you read its terms.')).toBeTruthy();
    expect(screen.getByText('Last scan: rate limited.')).toBeTruthy();
  });

  it('turns a board on and off through the API', async () => {
    const setEnabled = vi
      .spyOn(api, 'setSourceEnabled')
      .mockImplementation(async (id, enabled) => board({ id, enabled }));
    await openYou({ sources: { sources: [board({ enabled: false })], filtered_audit: [] } });
    const toggle = await screen.findByRole('switch', { name: 'Scan Example Cloud' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith('src-1', true));
  });

  it('shows a failed toggle on its own row, and the switch keeps its state', async () => {
    vi.spyOn(api, 'setSourceEnabled').mockRejectedValue(new ApiError('internal error', 500, 'INTERNAL'));
    await openYou({ sources: { sources: [board()], filtered_audit: [] } });
    fireEvent.click(await screen.findByRole('switch', { name: 'Scan Example Cloud' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not change Example Cloud: internal error.',
    );
    expect(screen.getByRole('switch', { name: 'Scan Example Cloud' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });
});

describe('You: usage today', () => {
  it('says it is loading', async () => {
    await openYou({ usage: new Promise(() => {}) });
    expect(await screen.findByText('Loading usage.')).toBeTruthy();
  });

  it('shows the error, with a way to try again', async () => {
    const { usage } = await openYou({ usageError: new ApiError('internal error', 500, 'INTERNAL') });
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load usage: internal error.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Free plan')).toBeTruthy();
    expect(usage).toHaveBeenCalledTimes(2);
  });

  it('marks every free-plan limit the Worker does not count as not counted yet, with no bar', async () => {
    await openYou({ usage: EMPTY_USAGE });
    expect(await screen.findAllByText(/^Not counted yet\./)).toHaveLength(4);
    const requests = screen.getByText('Worker requests').closest('li') as HTMLElement;
    expect(within(requests).getByText('Not counted yet. Free plan: 100,000 a day.')).toBeTruthy();
    const rowsRead = screen.getByText('Database rows read').closest('li') as HTMLElement;
    expect(within(rowsRead).getByText('Not counted yet. Free plan: 5,000,000 a day.')).toBeTruthy();
    expect(document.querySelectorAll('.yc-bar')).toHaveLength(0);
  });

  it('draws a bar only for board requests, against the cap the owner set', async () => {
    const usage: Usage = {
      ...EMPTY_USAGE,
      boards: [{ provider: 'lever', requests: 50, dailyCap: 200 }],
      scans: { rowsWritten: 9 },
      ai: { calls: 2, tokens: 160, refused: 0 },
    };
    await openYou({ usage });
    expect(await screen.findByText('50 of your cap of 200 a day')).toBeTruthy();
    const bar = document.querySelector('.yc-bar i') as HTMLElement;
    expect(bar.style.getPropertyValue('--share')).toBe('0.25');
    expect(screen.getByText('9')).toBeTruthy();
    expect(screen.getByText(/Tokens are not the same unit/)).toBeTruthy();
  });

  it('draws a bar for AI neurons once the Worker counts them, against the free plan', async () => {
    const usage: Usage = {
      ...EMPTY_USAGE,
      freePlan: EMPTY_USAGE.freePlan.map((m) => (m.key === 'workers_ai_neurons' ? { ...m, value: 2500 } : m)),
    };
    await openYou({ usage });
    const neurons = (await screen.findByText('AI neurons')).closest('li') as HTMLElement;
    expect(within(neurons).getByText('2,500 today. Free plan: 10,000 a day.')).toBeTruthy();
    const bar = neurons.querySelector('.yc-bar i') as HTMLElement;
    expect(bar.style.getPropertyValue('--share')).toBe('0.25');
    expect(screen.getAllByText(/^Not counted yet\./)).toHaveLength(3);
  });
});
