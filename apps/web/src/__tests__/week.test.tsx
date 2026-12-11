/** Your week: the start of the week, grouping by local day, and the row and sheet on Today. */
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildWeek, weekStart } from '@/app/week';
import { EMPTY_TODAY, openApp } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Thursday 10 December 2026, mid-afternoon local time.
const THURSDAY = new Date(2026, 11, 10, 15, 0);
const local = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString();

describe('weekStart', () => {
  it('is Monday at local midnight, also on a Sunday and on the Monday itself', () => {
    expect(weekStart(THURSDAY).getTime()).toBe(new Date(2026, 11, 7).getTime());
    expect(weekStart(new Date(2026, 11, 13, 23, 0)).getTime()).toBe(new Date(2026, 11, 7).getTime());
    expect(weekStart(new Date(2026, 11, 7, 0, 5)).getTime()).toBe(new Date(2026, 11, 7).getTime());
  });
});

describe('buildWeek', () => {
  it('groups by local day, Monday first, and marks today and the days to come', () => {
    const w = buildWeek(
      {
        since: weekStart(THURSDAY).toISOString(),
        decided: [
          { jobId: 'a', at: local(7, 9) },
          { jobId: 'b', at: local(7, 23) },
          { jobId: 'c', at: local(10, 8) },
        ],
        sent: [{ jobId: 'd', at: local(9, 12), title: 'Role', company: 'Company' }],
      },
      THURSDAY,
    );
    expect(w.decided).toBe(3);
    expect(w.sent).toBe(1);
    expect(w.days.map((d) => d.decided)).toEqual([2, 0, 0, 1, 0, 0, 0]);
    expect(w.days.map((d) => d.sent)).toEqual([0, 0, 1, 0, 0, 0, 0]);
    expect(w.days.findIndex((d) => d.today)).toBe(3);
    expect(w.days.filter((d) => d.future)).toHaveLength(3);
  });
});

describe('Your week on Today', () => {
  it('stays away while nothing happened this week', async () => {
    await openApp('/today', { today: EMPTY_TODAY });
    await screen.findByText('Nothing needs you today. Tomorrow starts fresh.');
    expect(screen.queryByRole('button', { name: /Your week/ })).toBeNull();
  });

  it('shows the counts and opens the recap with what was sent, as text', async () => {
    const now = new Date().toISOString();
    const { week } = await openApp('/today', {
      week: {
        decided: [
          { jobId: 'a', at: now },
          { jobId: 'b', at: now },
        ],
        sent: [{ jobId: 'c', at: now, title: '<b>Platform Engineer</b>', company: 'Example Cloud' }],
      },
    });
    const row = await screen.findByRole('button', { name: /Your week/ });
    expect(row.textContent).toBe('Your week2 decided, 1 sent');
    expect(week).toHaveBeenCalledWith(weekStart().toISOString());

    fireEvent.click(row);
    const dialog = await screen.findByRole('dialog', { name: 'Your week' });
    expect(within(dialog).getByText('Sent this week')).toBeTruthy();
    expect(within(dialog).getByText('<b>Platform Engineer</b>')).toBeTruthy();
    expect(dialog.querySelector('b b')).toBeNull();
    expect(within(dialog).getByText('A new week starts Monday. Nothing carries over.')).toBeTruthy();
  });
});
