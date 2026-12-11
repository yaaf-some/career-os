/** The tide report (Today): loading, error with a retry, still water, the shore, what floats and the line. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/request';
import { application, EMPTY_TODAY, job, opening, openApp } from './harness';

/** A Friday morning, local time: the report's words depend on the hour. */
const MORNING = new Date('2026-12-11T09:10:00');

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(MORNING);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('tide report', () => {
  it('says it is loading while the API answers', async () => {
    await openApp('/', { today: new Promise(() => {}) });
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Loading your briefing.');
  });

  it('reads the water, then floats what is over the line with its match', async () => {
    await openApp('/', {
      today: {
        ...EMPTY_TODAY,
        openings: [opening(), opening({ id: 'low', title: 'Cloud Support', company: 'Mock Networks', matchScore: 50 })],
        followUpsDue: [
          { jobId: 'f', company: 'Mock Networks', title: 'Cloud Support', dueAt: '2026-12-06T08:00:00Z', overdue: true, stage: 'applied' },
        ],
      },
      tracker: { entries: [application()] },
      jobs: { jobs: [job({ id: 'hi', matchScore: 82, triageStatus: 'pending_triage' })], total: 1 },
    });
    expect(await screen.findByRole('heading', { level: 1 })).toHaveProperty('textContent', 'Calm water. Four things today.');
    expect(screen.getByText('Friday morning')).toBeTruthy();
    const surface = await screen.findByRole('region', { name: 'Surface' });
    expect(within(surface).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Site Reliability EngineerSample Systemsmatch 82']);
    expect(screen.getByRole('link', { name: /Start/ })).toBeTruthy();
    expect(screen.getByRole('separator', { name: 'Your line: a 65 match' })).toBeTruthy();
  });

  it('puts replies on the shore, and the shallows under the line', async () => {
    await openApp('/', {
      tracker: { entries: [application({ stage: 'recruiter', company: 'Sample Systems' })] },
      jobs: {
        jobs: [
          job({ id: 'near', matchScore: 60, triageStatus: 'pending_triage' }),
          job({ id: 'back', title: 'Cloud Engineer', company: 'Sample Systems', triageStatus: 'shortlisted', stage: 'recruiter' }),
        ],
        total: 2,
      },
    });
    const shore = await screen.findByRole('list', { name: 'On the shore' });
    expect(shore.textContent).toBe('Sample Systems wrote back about Cloud Engineer.');
    const shallows = await screen.findByRole('region', { name: 'Shallows' });
    expect(within(shallows).getByText('Just under your line')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Surface' })).toBeNull();
  });

  it('is still when nothing needs the owner', async () => {
    await openApp('/');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveProperty('textContent', 'Still water. Nothing needs you today.');
    expect(document.querySelector('.floats')).toBeNull();
    expect(screen.queryByRole('link', { name: /Start/ })).toBeNull();
  });

  it('goes still late at night, even with things waiting', async () => {
    vi.setSystemTime(new Date('2026-12-11T23:30:00'));
    await openApp('/', { today: { ...EMPTY_TODAY, openings: [opening()] } });
    expect(await screen.findByRole('heading', { level: 1 })).toHaveProperty('textContent', 'Still water. One thing can wait for the morning.');
    expect(screen.getByText('Friday night')).toBeTruthy();
  });

  it('states a failure plainly and recovers on Try again', async () => {
    const { today } = await openApp('/', { todayError: new ApiError('The service is unavailable', 503, null) });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not load your briefing: The service is unavailable.');

    today.mockResolvedValue({ ...EMPTY_TODAY, openings: [opening()] });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Calm water. One thing today.'));
  });
});
