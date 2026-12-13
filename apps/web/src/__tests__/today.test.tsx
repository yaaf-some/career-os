/** The briefing screen: loading, error with a retry, empty, and full. */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/request';
import { application, EMPTY_TODAY, openApp, opening } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('briefing screen', () => {
  it('says it is loading while the API answers', async () => {
    await openApp('/today', { today: new Promise(() => {}) });
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Loading your briefing.');
  });

  it('shows what needs the owner, with the count in the headline', async () => {
    await openApp('/today', {
      today: {
        ...EMPTY_TODAY,
        openings: [opening()],
        followUpsDue: [
          {
            jobId: 'f',
            company: 'Mock Networks',
            title: 'Cloud Support',
            dueAt: '2026-12-06T08:00:00Z',
            overdue: true,
            stage: 'applied',
          },
        ],
      },
      tracker: { entries: [application()] },
    });
    expect(await screen.findByRole('heading', { level: 1 })).toHaveProperty(
      'textContent',
      'Three things today.',
    );
    expect(screen.getByText('One opening to decide')).toBeTruthy();
    expect(screen.getByText('Platform Engineer at Example Cloud, match 82.')).toBeTruthy();
    expect(screen.getByText('One application to send')).toBeTruthy();
    expect(screen.getByText('One follow-up due')).toBeTruthy();
  });

  it('is calm when nothing needs the owner', async () => {
    await openApp('/today');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveProperty('textContent', 'All clear.');
    expect(screen.getByText('Nothing needs you today. Tomorrow starts fresh.')).toBeTruthy();
    expect(document.querySelector('.news')).toBeNull();
  });

  it('states a failure plainly and recovers on Try again', async () => {
    const { today } = await openApp('/today', {
      todayError: new ApiError('The service is unavailable', 503, null),
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not load your briefing: The service is unavailable.');

    today.mockResolvedValue({ ...EMPTY_TODAY, openings: [opening()] });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('One thing today.'),
    );
  });
});
