/** The session: start from Today, decide, send (hold), follow up, undo, failures, and the finish card. */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/api';
import { ApiError } from '@/api/request';
import { doneToday } from '@/app/dayCount';
import { application, detail, EMPTY_TODAY, openApp, opening } from './harness';

beforeEach(() => {
  localStorage.clear();
  // Reduced motion keeps the "Sent." moment short in tests.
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
});

const ONE_OPENING = {
  ...EMPTY_TODAY,
  openings: [opening({ id: 'o1', title: 'Platform Engineer' })],
  openingsTotal: 1,
};
const TWO_OPENINGS = {
  ...EMPTY_TODAY,
  openings: [
    opening({ id: 'o1', title: 'Platform Engineer' }),
    opening({ id: 'o2', title: 'Cloud Engineer' }),
  ],
  openingsTotal: 2,
};

const title = () => screen.findByRole('heading', { level: 1 });

describe('starting', () => {
  it('Today offers Start with the time it takes, and it opens the session', async () => {
    await openApp('/today', { today: TWO_OPENINGS });
    const start = await screen.findByRole('link', { name: /Start/ });
    expect(start.textContent).toBe('Start about a minute');
    fireEvent.click(start);
    expect((await screen.findByText('Decide, 1 of 2')).textContent).toBe('Decide, 1 of 2');
    expect((await title()).textContent).toBe('Platform Engineer');
  });

  it('Today has no Start when nothing waits', async () => {
    await openApp('/today');
    await screen.findByText('Nothing needs you today. Tomorrow starts fresh.');
    expect(screen.queryByRole('link', { name: /Start/ })).toBeNull();
  });
});

describe('decide', () => {
  it('Pass skips the job, moves on, and Undo restores it', async () => {
    const triage = vi.spyOn(api, 'triage').mockResolvedValue({ status: 'skipped' });
    await openApp('/session', { today: TWO_OPENINGS });
    fireEvent.click(await screen.findByRole('button', { name: 'Pass' }));
    expect(await screen.findByText('Decide, 2 of 2')).toBeTruthy();
    expect(triage).toHaveBeenCalledWith('o1', 'skip');
    expect(screen.getByText('Passed. It moves to Closed.')).toBeTruthy();
    expect(doneToday()).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Decide, 1 of 2')).toBeTruthy();
    expect(triage).toHaveBeenLastCalledWith('o1', 'restore');
    expect(doneToday()).toBe(0);
  });

  it('Pursue shortlists, and Later changes nothing', async () => {
    const triage = vi.spyOn(api, 'triage').mockResolvedValue({ status: 'skipped' });
    await openApp('/session', { today: TWO_OPENINGS });
    fireEvent.click(await screen.findByRole('button', { name: 'Pursue' }));
    await screen.findByText('Decide, 2 of 2');
    expect(triage).toHaveBeenCalledWith('o1', 'shortlist');
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    await screen.findByText('That was everything');
    expect((await title()).textContent).toBe('All clear.');
    expect(triage).toHaveBeenCalledTimes(1);
    // Later moves past without clearing anything, so only Pursue counts toward the ring.
    expect(doneToday()).toBe(1);
  });

  it('shows the posting as text, never as markup, and links only a safe URL', async () => {
    await openApp('/session', {
      today: ONE_OPENING,
      detail: () =>
        detail({
          id: 'o1',
          url: 'javascript:alert(1)',
          description: '<img src=x onerror="alert(1)"> First.\n\nSecond.\n\nThird.',
        }),
    });
    expect(await screen.findByText('<img src=x onerror="alert(1)"> First.')).toBeTruthy();
    expect(document.querySelector('.card img')).toBeNull();
    expect(screen.getByText('Read the whole posting')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open the posting' })).toBeNull();
  });

  it('keeps the step and says why when the write fails', async () => {
    vi.spyOn(api, 'triage').mockRejectedValue(new ApiError('internal error', 500, 'INTERNAL'));
    await openApp('/session', { today: TWO_OPENINGS });
    fireEvent.click(await screen.findByRole('button', { name: 'Pass' }));
    expect((await screen.findByRole('alert')).textContent).toBe('internal error');
    expect(screen.getByText('Decide, 1 of 2')).toBeTruthy();
  });
});

describe('send', () => {
  const SEND = {
    entries: [
      application({ jobId: 's1', title: 'Associate SRE', stage: 'shortlisted', nextFollowUpAt: null }),
    ],
  };

  it('a tap does nothing; holding marks it sent with a follow-up, then Undo puts it back', async () => {
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue({ entries: [] });
    await openApp('/session', { tracker: SEND });
    const hold = await screen.findByRole('button', { name: 'Hold to mark sent' });
    expect(hold.getAttribute('aria-describedby')).toBe('hold-hint');

    fireEvent.pointerDown(hold);
    fireEvent.pointerUp(hold);
    await act(() => new Promise((r) => setTimeout(r, 800)));
    expect(update).not.toHaveBeenCalled();

    fireEvent.pointerDown(hold);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), { timeout: 2000 });
    const change = update.mock.calls[0][0];
    expect(change).toMatchObject({ jobId: 's1', stage: 'applied' });
    expect(Date.parse(change.nextFollowUpAt as string)).toBeGreaterThan(Date.now() + 6 * 24 * 3600 * 1000);
    expect(await screen.findByText('Sent.')).toBeTruthy();
    await screen.findByText('That was everything', {}, { timeout: 2500 });
    expect((await title()).textContent).toBe('All clear.');
    expect(screen.getByText('sent').previousElementSibling?.textContent).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('button', { name: 'Hold to mark sent' });
    expect(update).toHaveBeenLastCalledWith({ jobId: 's1', stage: 'shortlisted', nextFollowUpAt: null });
  });
});

describe('follow up', () => {
  const DUE = {
    ...EMPTY_TODAY,
    followUpsDue: [
      {
        jobId: 'f1',
        company: 'Mock Networks',
        title: 'Cloud Support',
        dueAt: '2026-12-08T09:00:00Z',
        stage: 'applied' as const,
        overdue: true,
      },
    ],
  };

  it('copies the nudge and moves the follow-up a week on; Undo restores the date', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue({ entries: [] });
    await openApp('/session', {
      today: DUE,
      detail: () =>
        detail(
          { id: 'f1' },
          {
            stage: 'applied',
            appliedAt: '2026-11-30T12:00:00Z',
            nextFollowUpAt: DUE.followUpsDue[0].dueAt,
            notes: null,
          },
        ),
    });
    await screen.findByText(/on 30 November/);
    fireEvent.click(screen.getByRole('button', { name: 'Copy nudge' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('Cloud Support role at Mock Networks on 30 November');
    await screen.findByText('That was everything');

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('button', { name: 'Copy nudge' });
    expect(update).toHaveBeenLastCalledWith({ jobId: 'f1', nextFollowUpAt: '2026-12-08T09:00:00Z' });
  });

  it('says so when copying fails, and stays', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    const update = vi.spyOn(api, 'updateApplication');
    await openApp('/session', { today: DUE });
    fireEvent.click(await screen.findByRole('button', { name: 'Copy nudge' }));
    expect(await screen.findByText('Copy failed. Select the text above and copy it yourself.')).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('finish', () => {
  it('after a batch with more waiting: "Done for now." and another round', async () => {
    vi.spyOn(api, 'triage').mockResolvedValue({ status: 'skipped' });
    const openings = Array.from({ length: 5 }, (_, i) => opening({ id: `o${i}`, title: `Role ${i}` }));
    await openApp('/session', { today: { ...EMPTY_TODAY, openings, openingsTotal: 49 } });
    for (let i = 1; i <= 5; i++) {
      await screen.findByText(`Decide, ${i} of 5`);
      fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    }
    await screen.findByText('That was the batch');
    expect((await title()).textContent).toBe('Done for now.');
    expect(screen.getByText('44 more are waiting, whenever you are.')).toBeTruthy();
    expect(screen.getByText('decided').previousElementSibling?.textContent).toBe('5');
    expect(screen.getByRole('button', { name: 'Another round' })).toBeTruthy();
  });

  it('Done for now leaves the session at any point', async () => {
    await openApp('/session', { today: TWO_OPENINGS });
    fireEvent.click(await screen.findByRole('link', { name: 'Done for now' }));
    expect(await screen.findByRole('link', { name: /Start/ })).toBeTruthy();
  });
});
