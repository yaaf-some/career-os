/** Shared setup for the rebuild's tests: a router at /next, a query client, and a mocked API. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { vi } from 'vitest';
import { careerApi } from '@/api/client';
import type { JobSummary, TodayResponse, TrackerEntry, TrackerResponse } from '@/api/types';
import { routeTree } from '@/routes/router';

export function job(over: Partial<JobSummary> = {}): JobSummary {
  return {
    id: 'job-1',
    title: 'Platform Engineer',
    company: 'Example Cloud',
    location: 'Remote',
    remotePolicy: 'remote',
    compensation: null,
    source: 'example board',
    url: 'https://example.com/jobs/1',
    triageStatus: 'pending',
    stage: 'saved',
    inPipeline: false,
    tags: [],
    postedAt: null,
    archivedAt: null,
    matchScore: 82,
    scoreBreakdown: null,
    matchSummary: '',
    hasDescription: true,
    hasDeepEval: false,
    mailStatus: 'none',
    nextFollowUpAt: null,
    discoveredAt: '2026-12-08T09:00:00Z',
    ...over,
  };
}

export function entry(over: Partial<TrackerEntry> = {}): TrackerEntry {
  return {
    jobId: 'job-2',
    company: 'Fixture Labs',
    title: 'Cloud Engineer',
    stage: 'saved',
    matchScore: 70,
    mailStatus: 'none',
    threadSubject: null,
    lastActivityAt: '2026-12-08T09:00:00Z',
    nextFollowUpAt: null,
    notes: '',
    ...over,
  };
}

export const EMPTY_TODAY: TodayResponse = {
  dateLabel: 'Wednesday 9 December',
  unreadReplies: [],
  agenda: [],
  followUpsDue: [],
  topMatches: [],
};
export const EMPTY_TRACKER: TrackerResponse = { entries: [] };

interface Data {
  today?: TodayResponse | Promise<TodayResponse>;
  tracker?: TrackerResponse | Promise<TrackerResponse>;
  /** Make the first Today call fail with this error. */
  todayError?: Error;
}

/**
 * Opens the rebuild at `href` with the Today and Tracker calls answered from `data`. Returns
 * the two spies so a test can change what the next call answers.
 */
export async function openRebuild(href: string, data: Data = {}) {
  const today = vi
    .spyOn(careerApi, 'getToday')
    .mockImplementation(() => Promise.resolve(data.today ?? EMPTY_TODAY));
  if (data.todayError) today.mockRejectedValueOnce(data.todayError);
  const tracker = vi
    .spyOn(careerApi, 'getTracker')
    .mockImplementation(() => Promise.resolve(data.tracker ?? EMPTY_TRACKER));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [href] }) });
  await router.load();
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, today, tracker };
}
