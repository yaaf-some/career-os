/** Today's ring and the day's count behind it. */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countDone, dayKey, doneToday } from '@/app/dayCount';
import { MAX_SEGMENTS, ringArcs } from '@/app/Ring';
import { EMPTY_TODAY, openApp, opening } from './harness';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const TWO_OPENINGS = {
  ...EMPTY_TODAY,
  openings: [
    opening({ id: 'o1', title: 'Platform Engineer' }),
    opening({ id: 'o2', title: 'Cloud Engineer' }),
  ],
  openingsTotal: 2,
};

describe('the day count', () => {
  it('counts up and back, never below zero', () => {
    expect(doneToday()).toBe(0);
    countDone(1);
    countDone(1);
    expect(doneToday()).toBe(2);
    countDone(-1);
    countDone(-1);
    countDone(-1);
    expect(doneToday()).toBe(0);
  });

  it('resets at local midnight and keeps no earlier day', () => {
    const monday = new Date(2026, 11, 7, 23, 30);
    const tuesday = new Date(2026, 11, 8, 0, 5);
    countDone(1, monday);
    expect(doneToday(monday)).toBe(1);
    expect(doneToday(tuesday)).toBe(0);
    expect(localStorage.getItem(dayKey(monday))).toBeNull();
  });
});

describe('ring arcs', () => {
  it('draws one segment per thing, the done ones first', () => {
    const arcs = ringArcs(2, 3);
    expect(arcs).toHaveLength(5);
    expect(arcs.map((a) => a.filled)).toEqual([true, true, false, false, false]);
  });

  it('draws one arc over a track when there are too many to count', () => {
    const arcs = ringArcs(3, MAX_SEGMENTS);
    expect(arcs).toHaveLength(2);
    expect(arcs[0]?.filled).toBe(false);
    expect(arcs[1]?.filled).toBe(true);
  });

  it('draws nothing when there is nothing', () => {
    expect(ringArcs(0, 0)).toEqual([]);
  });
});

describe('the ring on Today', () => {
  it('shows the round, and Start before anything is done', async () => {
    await openApp('/today', { today: TWO_OPENINGS });
    expect((await screen.findByRole('img', { name: '0 of 2 done today' })).tagName.toLowerCase()).toBe('svg');
    expect(screen.getByRole('link', { name: /Start/ })).toBeTruthy();
  });

  it('counts what was cleared today, and says Keep going', async () => {
    countDone(1);
    countDone(1);
    await openApp('/today', { today: TWO_OPENINGS });
    expect(await screen.findByRole('img', { name: '2 of 4 done today' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Keep going/ })).toBeTruthy();
  });

  it('is full when everything is cleared, and absent when nothing was there', async () => {
    countDone(1);
    await openApp('/today');
    expect(await screen.findByRole('img', { name: '1 of 1 done today' })).toBeTruthy();
    cleanup();
    localStorage.clear();
    await openApp('/today');
    await screen.findByText('Nothing needs you today. Tomorrow starts fresh.');
    expect(screen.queryByRole('img', { name: /done today/ })).toBeNull();
  });
});
