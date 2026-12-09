/** Shared test setup: the app's router, a query client, and the API answered from test data. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { vi } from 'vitest';
import { api, type Application, type Opening, type Today, type Tracker } from '@/api/api';
import { routeTree } from '@/routes/router';

export const opening = (over: Partial<Opening> = {}): Opening => ({
  id: 'job-1',
  url: 'https://example.com/jobs/1',
  company: 'Example Cloud',
  title: 'Platform Engineer',
  location: 'Remote',
  matchScore: 82,
  createdAt: '2026-12-08T09:00:00Z',
  ...over,
});

export const application = (over: Partial<Application> = {}): Application => ({
  applicationId: 'app-2',
  jobId: 'job-2',
  company: 'Fixture Labs',
  title: 'Cloud Engineer',
  stage: 'shortlisted',
  matchScore: 70,
  lastActivityAt: '2026-12-08T09:00:00Z',
  nextFollowUpAt: null,
  notes: '',
  ...over,
});

export const EMPTY_TODAY: Today = { date: '2026-12-09', followUpsDue: [], openings: [] };
export const EMPTY_TRACKER: Tracker = { entries: [] };

interface Data {
  today?: Today | Promise<Today>;
  tracker?: Tracker | Promise<Tracker>;
  /** Make the first Today call fail with this error. */
  todayError?: Error;
}

/**
 * Opens the app at `href` with the Today and Tracker calls answered from `data`. Returns the two
 * spies so a test can change what the next call answers.
 */
export async function openApp(href: string, data: Data = {}) {
  const today = vi.spyOn(api, 'today').mockImplementation(() => Promise.resolve(data.today ?? EMPTY_TODAY));
  if (data.todayError) today.mockRejectedValueOnce(data.todayError);
  const tracker = vi.spyOn(api, 'tracker').mockImplementation(() => Promise.resolve(data.tracker ?? EMPTY_TRACKER));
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
