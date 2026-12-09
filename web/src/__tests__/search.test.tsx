/** The status board on Search: loading, error with a retry, empty, groups, and safe links. */
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/request';
import { job, openApp } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const list = (...jobs: ReturnType<typeof job>[]) => ({ jobs, total: jobs.length });

describe('search board', () => {
  it('says it is loading while the API answers', async () => {
    await openApp('/search', { jobs: new Promise(() => {}) });
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Loading your search.');
  });

  it('shows the error and tries again', async () => {
    const { jobs } = await openApp('/search', {
      jobsError: new ApiError('internal error', 500, 'INTERNAL'),
      jobs: list(job()),
    });
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load your search: internal error.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Site Reliability Engineer')).toBeTruthy();
    expect(jobs).toHaveBeenCalledTimes(2);
  });

  it('says so when there are no jobs', async () => {
    await openApp('/search');
    expect(await screen.findByText('No jobs yet. Ones you add or find land here.')).toBeTruthy();
  });

  it('groups every job, and folds the closed ones behind their count', async () => {
    await openApp('/search', {
      jobs: list(
        job({ id: 'a', title: 'Platform Engineer', company: 'Example Cloud', location: 'Remote' }),
        job({ id: 'b', title: 'Cloud Engineer', triageStatus: 'shortlisted', stage: 'shortlisted' }),
        job({ id: 'c', title: 'Support Engineer', triageStatus: 'shortlisted', stage: 'applied' }),
        job({ id: 'd', title: 'Staff Architect', triageStatus: 'skipped' }),
        job({ id: 'e', title: 'Principal SRE', triageStatus: 'skipped' }),
      ),
    });
    expect(await screen.findByText('5 jobs, two need you.')).toBeTruthy();

    const needs = screen.getByRole('region', { name: 'Needs you' });
    expect(within(needs).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Cloud EngineerSample Systems · example.comTo send',
      'Platform EngineerExample Cloud · RemoteTo decide',
    ]);
    const waiting = screen.getByRole('region', { name: 'Waiting on them' });
    expect(within(waiting).getByText('Applied')).toBeTruthy();

    const closed = screen.getByText('Closed').closest('details')!;
    expect(closed.open).toBe(false);
    expect(within(closed).getByText('2')).toBeTruthy();
    expect(within(closed).getAllByText('Passed')).toHaveLength(2);
  });

  it('opens postings in a new tab, and never links an unsafe URL', async () => {
    await openApp('/search', {
      jobs: list(
        job({ id: 'ok', title: 'Safe Role', url: 'https://boards.example.com/jobs/1' }),
        job({ id: 'bad', title: 'Unsafe Role', url: 'javascript:alert(1)' }),
      ),
    });
    const safe = (await screen.findByText('Safe Role')).closest('a')!;
    expect(safe.getAttribute('href')).toBe('https://boards.example.com/jobs/1');
    expect(safe.getAttribute('target')).toBe('_blank');
    expect(safe.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByText('Unsafe Role').closest('a')).toBeNull();
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });
});
