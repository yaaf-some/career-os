import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { describeItem } from '@/features/job/activity/kinds';
import type { ApiTodayBoard, Momentum } from '@/features/today/api';
import { Funnel } from '@/features/today/Charts';
import { CELEBRATED_KEY, GoalCard } from '@/features/today/GoalCard';
import { calendarLink, gmailLink } from '@/features/today/links';
import {
  addDays,
  dayKey,
  endOfDay,
  isAllDay,
  parseInstant,
  startOfWeek,
  streak,
  weeklyCounts,
} from '@/features/today/time';
import { TodayView } from '@/features/today/TodayView';
// Written by the API's `workspace_fixtures_match_web` test.
import todayFixture from './fixtures/today.json';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.localStorage.clear();
});

describe('days and weeks in the local time zone', () => {
  it('starts weeks on Monday at local midnight', () => {
    // Sunday 29 November 2026 belongs to the week of Monday the 23rd.
    expect(dayKey(startOfWeek(new Date(2026, 10, 29, 23, 59)))).toBe('2026-11-23');
    const monday = startOfWeek(new Date(2026, 10, 23, 0, 0));
    expect(dayKey(monday)).toBe('2026-11-23');
    expect(monday.getHours()).toBe(0);
    expect(endOfDay(new Date(2026, 10, 29, 1)).getHours()).toBe(23);
  });

  it('counts a late Sunday evening in its own week, whatever UTC says', () => {
    // US clocks change on 1 November 2026, which must not move a boundary.
    vi.stubEnv('TZ', 'America/New_York');
    const now = new Date(2026, 10, 4, 12);
    const weeks = weeklyCounts(
      [
        '2026-11-02T04:30:00Z', // Sunday 1 Nov, 23:30 local
        '2026-11-02T05:30:00Z', // Monday 2 Nov, 00:30 local
        'not a time',
      ],
      now,
      2,
    );
    expect(weeks.map((w) => [dayKey(w.start), w.count])).toEqual([
      ['2026-10-26', 1],
      ['2026-11-02', 1],
    ]);
  });

  it('keeps a streak alive until the day is over', () => {
    const now = new Date(2026, 10, 27, 9);
    const on = (daysAgo: number) => addDays(now, -daysAgo).toISOString();
    expect(streak([], now)).toEqual({ days: 0, activeToday: false });
    expect(streak([on(1), on(2), on(4)], now)).toEqual({ days: 2, activeToday: false });
    expect(streak([on(0), on(0), on(1)], now)).toEqual({ days: 2, activeToday: true });
    expect(streak([on(2)], now).days).toBe(0);
  });

  it('reads a bare date as that local day and spots all-day events', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    expect(dayKey(parseInstant('2026-11-27') as Date)).toBe('2026-11-27');
    expect(isAllDay('2026-11-27T00:00:00Z', '2026-11-28T00:00:00Z')).toBe(true);
    expect(isAllDay('2026-11-27T09:00:00Z', '2026-11-27T09:30:00Z')).toBe(false);
  });
});

describe('Google links', () => {
  it('opens the stored Gmail thread as the connected account', () => {
    expect(gmailLink('18abc', null)).toBe('https://mail.google.com/mail/u/0/#all/18abc');
    expect(gmailLink('18abc', 'you@example.com')).toBe(
      'https://mail.google.com/mail/?authuser=you%40example.com#all/18abc',
    );
    expect(gmailLink('../x?y', null)).toBeNull();
  });

  it('only offers https Google Calendar links', () => {
    expect(calendarLink('https://www.google.com/calendar/event?eid=1', 'you@example.com')).toBe(
      'https://www.google.com/calendar/event?eid=1&authuser=you%40example.com',
    );
    expect(calendarLink('https://calendar.google.com/event?eid=1', null)).not.toBeNull();
    for (const bad of [
      null,
      'javascript:alert(1)',
      'http://www.google.com/calendar/event?eid=1',
      'https://www.google.com/url?q=https://example.com',
      'https://calendar.google.com.example.com/event',
      'https://user@calendar.google.com/event',
      'https://calendar.example.com/event/1',
    ]) {
      expect(calendarLink(bad, null), String(bad)).toBeNull();
    }
  });
});

describe('funnel', () => {
  const steps = (counts: number[]) =>
    ['found', 'saved', 'applied', 'recruiter', 'interviewing', 'offer'].map((stage, i) => ({
      stage,
      count: counts[i],
    }));

  it('writes every value as text and never divides by zero', () => {
    render(<Funnel steps={steps([0, 0, 0, 0, 0, 0])} />);
    const list = screen.getByRole('list', { name: 'Funnel' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(6);
    expect(list.textContent).not.toContain('%');
    expect(screen.getByText(/No jobs yet/)).toBeTruthy();
    cleanup();
    render(<Funnel steps={steps([8, 4, 2, 1, 0, 0])} />);
    expect(screen.getByRole('list', { name: 'Funnel' }).textContent).toContain('50% of found');
  });
});

describe('weekly goal', () => {
  const card = (applied: number, week = '2026-11-23') => (
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <GoalCard goal={2} applied={applied} week={week} streak={{ days: 3, activeToday: true }} />
      </QueryClientProvider>
    </StrictMode>
  );
  const confetti = (el: HTMLElement) => el.querySelectorAll('.confetti-piece').length;

  it('celebrates once, when the goal is first seen reached that week', () => {
    const open = render(card(1));
    expect(confetti(open.container)).toBe(0);
    expect(screen.getByText('1 to go before Monday.')).toBeTruthy();
    open.rerender(card(2));
    expect(confetti(open.container)).toBeGreaterThan(0);
    expect(window.localStorage.getItem(CELEBRATED_KEY)).toBe('2026-11-23');
    cleanup();

    // A later visit shows the win without the confetti.
    const again = render(card(3));
    expect(confetti(again.container)).toBe(0);
    expect(screen.getByText('Goal reached. Nice work.')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe(
      '3 of 2 applications',
    );
  });

  it('stays still for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(confetti(render(card(2, '2026-11-30')).container)).toBe(0);
  });
});

describe('Today', () => {
  const board = todayFixture as unknown as ApiTodayBoard;
  const momentum: Momentum = {
    weeklyGoal: null,
    applications: [],
    actions: [],
    milestones: [],
    funnel: [{ stage: 'found', count: 0 }],
  };

  function mockApi(overrides: Partial<ApiTodayBoard> = {}, doneStatus = 200) {
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';
        calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : undefined });
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'Content-Type': 'application/json' },
          });
        if (url.startsWith('/api/today')) return json({ ...board, ...overrides });
        if (url === '/api/momentum') return json(momentum);
        if (url.endsWith('/follow-up/done')) {
          return doneStatus === 200
            ? json({})
            : json({ error: 'This follow-up was already done or moved' }, doneStatus);
        }
        if (url === '/api/tracker') return json({ entries: [] });
        if (url === '/api/goals/weekly-applications') return json({ weeklyGoal: 4 });
        return json({ error: 'not found' }, 404);
      }),
    );
    return calls;
  }

  function renderToday(onSelectRole = vi.fn(), onOpenTriage = vi.fn()) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <TodayView onSelectRole={onSelectRole} onOpenTriage={onOpenTriage} />
        </ToastProvider>
      </QueryClientProvider>,
    );
    return { onSelectRole, onOpenTriage };
  }

  it('asks for the local day and opens jobs on the right tab', async () => {
    const calls = mockApi();
    const { onSelectRole, onOpenTriage } = renderToday();
    await screen.findByText('Are you free Tuesday?');
    const url = calls.find((c) => c.url.startsWith('/api/today'))!.url;
    expect(url).toBe(`/api/today?dayEnd=${encodeURIComponent(endOfDay(new Date()).toISOString())}`);

    const replies = document.getElementById('today-replies')!;
    fireEvent.click(within(replies).getByRole('button', { name: /Staff Platform Engineer/ }));
    expect(onSelectRole).toHaveBeenLastCalledWith('job-1', 'activity');
    expect(
      within(replies).getByRole('link', { name: /Open in Gmail/ }).getAttribute('href'),
    ).toBe('https://mail.google.com/mail/u/0/#all/g1');
    // The fixture's calendar link is not a Google address, so it isn't offered.
    expect(screen.queryByRole('link', { name: /Calendar/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Open triage' }));
    expect(onOpenTriage).toHaveBeenCalled();
  });

  it('renders email text as text', async () => {
    mockApi({
      unreadReplies: [{ ...board.unreadReplies[0], snippet: '&lt;img src=x onerror=1&gt;' }],
    });
    renderToday();
    await screen.findByText('<img src=x onerror=1>');
    expect(document.querySelector('img')).toBeNull();
  });

  it('marks a follow-up done with the stored date', async () => {
    const calls = mockApi();
    renderToday();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark Example Co follow-up done' }));
    await screen.findByText('Follow-up with Example Co marked done');
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      url: '/api/jobs/job-1/follow-up/done',
      body: { dueAt: '2026-11-27T09:00:00Z' },
    });
  });

  it('says why when a follow-up was already handled', async () => {
    mockApi({}, 409);
    renderToday();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark Example Co follow-up done' }));
    await screen.findByText('This follow-up was already done or moved');
  });

  it('snoozes to 9:00 local and is honest about the calendar reminder', async () => {
    const calls = mockApi({
      followUpsDue: [
        {
          ...board.followUpsDue[0],
          calendarStartsAt: '2026-11-27T09:00:00Z',
          calendarLink: 'https://www.google.com/calendar/event?eid=1',
        },
      ],
    });
    renderToday();
    await screen.findByText(/Done and Snooze don’t change it/);
    fireEvent.click(screen.getByRole('button', { name: 'Snooze Example Co follow-up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    await screen.findByText(/The Calendar reminder did not move/);
    const tomorrow = addDays(new Date(), 1);
    tomorrow.setHours(9, 0, 0, 0);
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      jobId: 'job-1',
      nextFollowUpAt: tomorrow.toISOString(),
    });
  });

  it('round-trips a custom snooze time and refuses a past one', async () => {
    const calls = mockApi();
    renderToday();
    fireEvent.click(await screen.findByRole('button', { name: 'Snooze Example Co follow-up' }));
    const input = screen.getByLabelText('Or pick a time');
    const set = screen.getByRole('button', { name: 'Set' }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: '2020-01-01T10:00' } });
    expect(set.disabled).toBe(true);
    const later = addDays(new Date(), 5);
    later.setHours(14, 30, 0, 0);
    fireEvent.change(input, { target: { value: `${dayKey(later)}T14:30` } });
    fireEvent.click(set);
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        jobId: 'job-1',
        nextFollowUpAt: later.toISOString(),
      }),
    );
  });

  it('saves a weekly goal', async () => {
    const calls = mockApi();
    renderToday();
    fireEvent.change(await screen.findByLabelText('Applications each week'), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ value: 4 }),
    );
  });
});

describe('job timeline', () => {
  it('reads a finished follow-up as one, not as a triage verdict', () => {
    const line = describeItem({
      id: 'e1',
      source: 'event',
      kind: 'followup',
      title: '',
      toValue: 'done',
      occurredAt: '2026-11-27T09:00:00Z',
    } as Parameters<typeof describeItem>[0]);
    expect(line.title).toBe('Follow-up done');
  });
});
