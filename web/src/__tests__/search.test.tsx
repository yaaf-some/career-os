/** Search as water: loading, error with a retry, empty, the zones around the owner's line, and safe links. */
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

  it('puts every job in its zone, and folds the seabed behind its count', async () => {
    await openApp('/search', {
      jobs: list(
        job({ id: 'a', title: 'Platform Engineer', company: 'Example Cloud', location: 'Remote' }),
        job({ id: 'b', title: 'Cloud Engineer', triageStatus: 'shortlisted', stage: 'shortlisted' }),
        job({ id: 'c', title: 'Support Engineer', triageStatus: 'shortlisted', stage: 'applied' }),
        job({ id: 'd', title: 'Staff Architect', triageStatus: 'skipped' }),
        job({ id: 'e', title: 'Principal SRE', triageStatus: 'skipped' }),
        job({ id: 'f', title: 'DevOps Engineer', company: 'Mock Networks', triageStatus: 'shortlisted', stage: 'recruiter' }),
      ),
    });
    expect(await screen.findByText('6 jobs. One above your line. 1 waiting to be read and scored.')).toBeTruthy();

    // Someone wrote back: on the shore, first, and not out at sea.
    const shore = screen.getByRole('region', { name: 'On the shore' });
    expect(within(shore).getAllByRole('listitem').map((li) => li.querySelector('.r-t')?.textContent)).toEqual(['DevOps Engineer']);
    expect(document.querySelector('.group')?.getAttribute('aria-label')).toBe('On the shore');

    const surface = screen.getByRole('region', { name: 'Surface' });
    expect(within(surface).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Cloud EngineerSample Systems · example.comnot read yetTo send',
    ]);
    const reading = screen.getByRole('region', { name: 'Still being read' });
    expect(within(reading).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Platform EngineerExample Cloud · Remotenot read yetTo decide',
    ]);
    const atSea = screen.getByRole('region', { name: 'Out at sea' });
    expect(within(atSea).getByText('Applied')).toBeTruthy();
    expect(within(atSea).queryByText('Recruiter')).toBeNull();
    expect(screen.getByRole('separator', { name: 'Your line: a 65 match' })).toBeTruthy();

    const closed = screen.getByText('Seabed').closest('details')!;
    expect(closed.open).toBe(false);
    expect(within(closed).getByText('2')).toBeTruthy();
    expect(within(closed).getAllByText('Passed')).toHaveLength(2);
  });

  it('shows the seabed a page at a time', async () => {
    const many = Array.from({ length: 60 }, (_, i) => job({ id: `p${i}`, title: `Passed ${i}`, triageStatus: 'skipped' }));
    await openApp('/search', { jobs: list(...many) });
    const closed = (await screen.findByText('Seabed')).closest('details')!;
    expect(within(closed).getAllByRole('listitem')).toHaveLength(25);
    fireEvent.click(within(closed).getByRole('button', { name: /Show 25 more/ }));
    expect(within(closed).getAllByRole('listitem')).toHaveLength(50);
    fireEvent.click(within(closed).getByRole('button', { name: /Show 10 more/ }));
    expect(within(closed).getAllByRole('listitem')).toHaveLength(60);
    expect(within(closed).queryByRole('button', { name: /more/ })).toBeNull();
  });

  it('shows each row its match: the number, filtered, or not read yet', async () => {
    await openApp('/search', {
      jobs: list(
        job({ id: 'n', title: 'Scored Role', matchScore: 81.6 }),
        job({ id: 'f', title: 'Filtered Role', matchScore: 0 }),
        job({ id: 'u', title: 'Unread Role', matchScore: null }),
      ),
    });
    const surface = await screen.findByRole('region', { name: 'Surface' });
    // jsdom joins inline spans without a space, so the space in "match 82" is optional here.
    expect(within(surface).getByRole('button', { name: /Scored Role.*match ?82/ })).toBeTruthy();
    const filtered = within(screen.getByRole('region', { name: 'Deep' })).getByRole('button', { name: /Filtered Role/ });
    expect(within(filtered).getByText('filtered')).toBeTruthy();
    expect(filtered.textContent).not.toMatch(/match/);
    const unread = within(screen.getByRole('region', { name: 'Still being read' })).getByRole('button', { name: /Unread Role/ });
    expect(within(unread).getByText('not read yet')).toBeTruthy();
    // The number and the status share one right-hand column, so a long status cannot push the title away.
    expect(unread.querySelector('.r-side')).toBeTruthy();
    expect(unread.querySelector('.r-main')).toBeTruthy();
  });

  it('sorts by depth: over the line, then the shallows, then the deep, best match first in each', async () => {
    await openApp('/search', {
      // Given in an order that is not the sorted one, so the test proves the sort.
      jobs: list(
        job({ id: 'f', title: 'Filtered Role', matchScore: 0 }),
        job({ id: 'lo', title: 'Low Role', matchScore: 42 }),
        job({ id: 's1', title: 'Shallow Role', matchScore: 58 }),
        job({ id: 'hi', title: 'High Role', matchScore: 88 }),
        job({ id: 's2', title: 'Shallower Role', matchScore: 63 }),
        job({ id: 'ok', title: 'Line Role', matchScore: 65 }),
      ),
    });
    const titles = (name: string) =>
      within(screen.getByRole('region', { name })).getAllByRole('listitem').map((li) => li.querySelector('.r-t')?.textContent);
    await screen.findByRole('region', { name: 'Surface' });
    expect(titles('Surface')).toEqual(['High Role', 'Line Role']);
    expect(titles('Shallows')).toEqual(['Shallower Role', 'Shallow Role']);
    expect(titles('Deep')).toEqual(['Low Role', 'Filtered Role']);
    expect(screen.getByText('6 jobs. Two above your line, two just under it.')).toBeTruthy();
    // With nothing to say about them yet, shallow rows say only that they sit just under.
    expect(within(screen.getByRole('region', { name: 'Shallows' })).getAllByText('Just under')).toHaveLength(2);
  });

  it('opens a row in its sheet, which links the posting in a new tab only when the URL is safe', async () => {
    await openApp('/search', {
      jobs: list(
        job({ id: 'ok', title: 'Safe Role', url: 'https://boards.example.com/jobs/1' }),
        job({ id: 'bad', title: 'Unsafe Role', url: 'javascript:alert(1)' }),
      ),
    });
    expect(await screen.findByRole('button', { name: /Safe Role/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open the posting' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /Safe Role/ }));
    const safe = await screen.findByRole('link', { name: 'Open the posting' });
    expect(safe.getAttribute('href')).toBe('https://boards.example.com/jobs/1');
    expect(safe.getAttribute('target')).toBe('_blank');
    expect(safe.getAttribute('rel')).toBe('noopener noreferrer');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(await screen.findByRole('button', { name: /Unsafe Role/ }));
    await screen.findByRole('heading', { name: 'Unsafe Role' });
    expect(screen.queryByRole('link', { name: 'Open the posting' })).toBeNull();
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });
});
