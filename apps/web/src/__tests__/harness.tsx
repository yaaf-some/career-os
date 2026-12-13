/** Shared test setup: the app's router, a query client, and the API answered from test data. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import {
  type Application,
  api,
  type Cv,
  type CvSection,
  DEFAULT_SETTINGS,
  type Draft,
  type FactList,
  type Job,
  type JobDetail,
  type JobFit,
  type JobList,
  type JobRecord,
  type Opening,
  type Policy,
  type SourceList,
  type TailorSettings,
  type Template,
  type Today,
  type Tracker,
  type Usage,
  type Week,
} from '@/api/api';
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

export const job = (over: Partial<Job> = {}): Job => ({
  id: 'job-3',
  url: 'https://www.example.com/jobs/3',
  company: 'Sample Systems',
  title: 'Site Reliability Engineer',
  location: null,
  workplaceType: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  source: 'manual',
  triageStatus: 'pending_triage',
  matchScore: null,
  createdAt: '2026-12-08T09:00:00Z',
  postedAt: null,
  archivedAt: null,
  removedReason: null,
  stage: null,
  nextFollowUpAt: null,
  ...over,
});

/** A single-job read: the job with posting text, and its application if given. */
export const detail = (
  over: Partial<JobRecord> = {},
  application: JobDetail['application'] = null,
): JobDetail => {
  const { stage: _stage, nextFollowUpAt: _next, ...rest } = job();
  return {
    job: { ...rest, description: 'First paragraph of the posting.\n\nSecond paragraph.', ...over },
    application,
  };
};

export const EMPTY_TODAY: Today = { date: '2026-12-09', followUpsDue: [], openings: [], openingsTotal: 0 };
export const EMPTY_TRACKER: Tracker = { entries: [] };

interface Data {
  today?: Today | Promise<Today>;
  tracker?: Tracker | Promise<Tracker>;
  jobs?: JobList | Promise<JobList>;
  /** Make the first jobs call fail with this error. */
  jobsError?: Error;
  /** What `GET /api/jobs/:id` answers; by default a job with that id and two paragraphs of text. */
  detail?: (id: string) => JobDetail;
  /** The fit per job; by default no profile is loaded, so no strip shows. */
  fit?: (id: string) => JobFit;
  /** Make the first Today call fail with this error. */
  todayError?: Error;
  /** You: controls. Defaults: no boards, every provider off and its terms unclear (as it ships), zero usage. */
  sources?: SourceList | Promise<SourceList>;
  sourcesError?: Error;
  policy?: Policy | Promise<Policy>;
  policyError?: Error;
  usage?: Usage | Promise<Usage>;
  usageError?: Error;
  /** You: your facts. Default: no facts (the count line reads "No facts yet."). */
  facts?: FactList | Promise<FactList>;
  factsError?: Error;
  /** Tailoring: the owner's templates. Default: none, so the cover note asks for one. */
  templates?: Template[];
  templatesError?: Error;
  /** The job's cover note, or null (none written yet, which is the default). */
  draft?: Draft | null;
  /** Tailoring settings. Default: nothing saved (DEFAULT_SETTINGS). */
  settings?: TailorSettings;
  settingsError?: Error;
  /** The tailored CV's templates. Default: none, so the CV asks for one. */
  cvTemplates?: Template[];
  /** The job's CV, or null (none written yet, the default). */
  cv?: Cv | null;
  /** The CV sections. Default: none saved. */
  cvSections?: CvSection[];
  /** The week so far. Default: nothing decided or sent, so Today shows no "Your week" row. */
  week?: Omit<Week, 'since'>;
}

export const EMPTY_FACTS: FactList = {
  facts: [],
  total: 0,
  counts: { production: 0, project: 0, lab: 0, wip: 0 },
  untagged: 0,
};

/** The policy as it ships: every provider off, its terms not yet read. */
export const SHIPPED_POLICY: Policy = {
  policies: [
    { provider: 'ashby', enabled: false, terms_status: 'unclear' },
    { provider: 'greenhouse', enabled: false, terms_status: 'unclear' },
    { provider: 'lever', enabled: false, terms_status: 'unclear' },
  ],
};

export const EMPTY_USAGE: Usage = {
  day: '2026-12-10',
  freePlan: [
    {
      key: 'worker_requests',
      label: 'Worker requests',
      limit: 100000,
      value: null,
      source: null,
      percent: null,
    },
    {
      key: 'd1_rows_read',
      label: 'Database rows read',
      limit: 5000000,
      value: null,
      source: null,
      percent: null,
    },
    {
      key: 'd1_rows_written',
      label: 'Database rows written',
      limit: 100000,
      value: null,
      source: null,
      percent: null,
    },
    {
      key: 'workers_ai_neurons',
      label: 'AI neurons',
      limit: 10000,
      value: null,
      source: null,
      percent: null,
    },
  ],
  pauseAt: 0.8,
  pausedFor: [],
  boards: [],
  scans: { rowsWritten: 0 },
  ai: { calls: 0, tokens: 0, refused: 0 },
  costs: {
    neuronMicroUsd: 11,
    freeNeuronsPerDay: 10000,
    extraction: {
      from: '2026-12-04',
      to: '2026-12-10',
      calls: 0,
      refused: 0,
      unreported: 0,
      neurons: 0,
      outcomes: 0,
      shadowMicroUsd: 0,
      perOutcomeMicroUsd: null,
    },
  },
};

/**
 * Opens the app at `href` with the Today and Tracker calls answered from `data`. Returns the two
 * spies so a test can change what the next call answers.
 */
export async function openApp(href: string, data: Data = {}) {
  const today = vi.spyOn(api, 'today').mockImplementation(() => Promise.resolve(data.today ?? EMPTY_TODAY));
  if (data.todayError) today.mockRejectedValueOnce(data.todayError);
  const tracker = vi
    .spyOn(api, 'tracker')
    .mockImplementation(() => Promise.resolve(data.tracker ?? EMPTY_TRACKER));
  const jobs = vi
    .spyOn(api, 'jobs')
    .mockImplementation(() => Promise.resolve(data.jobs ?? { jobs: [], total: 0 }));
  if (data.jobsError) jobs.mockRejectedValueOnce(data.jobsError);
  vi.spyOn(api, 'job').mockImplementation((id) => Promise.resolve(data.detail?.(id) ?? detail({ id })));
  vi.spyOn(api, 'fit').mockImplementation((id) =>
    Promise.resolve(data.fit?.(id) ?? { profileLoaded: false, overriddenRule: null, fit: null, strip: [] }),
  );
  const sources = vi
    .spyOn(api, 'sources')
    .mockImplementation(() => Promise.resolve(data.sources ?? { sources: [], filtered_audit: [] }));
  if (data.sourcesError) sources.mockRejectedValueOnce(data.sourcesError);
  const policy = vi
    .spyOn(api, 'policy')
    .mockImplementation(() => Promise.resolve(data.policy ?? SHIPPED_POLICY));
  if (data.policyError) policy.mockRejectedValueOnce(data.policyError);
  const usage = vi.spyOn(api, 'usage').mockImplementation(() => Promise.resolve(data.usage ?? EMPTY_USAGE));
  if (data.usageError) usage.mockRejectedValueOnce(data.usageError);
  const facts = vi.spyOn(api, 'facts').mockImplementation(() => Promise.resolve(data.facts ?? EMPTY_FACTS));
  if (data.factsError) facts.mockRejectedValueOnce(data.factsError);
  const templates = vi
    .spyOn(api, 'templates')
    .mockImplementation(() => Promise.resolve({ templates: data.templates ?? [] }));
  if (data.templatesError) templates.mockRejectedValueOnce(data.templatesError);
  vi.spyOn(api, 'draft').mockImplementation(() => Promise.resolve(data.draft ?? null));
  const settings = vi
    .spyOn(api, 'settings')
    .mockImplementation(() => Promise.resolve(data.settings ?? DEFAULT_SETTINGS));
  if (data.settingsError) settings.mockRejectedValueOnce(data.settingsError);
  vi.spyOn(api, 'cvTemplates').mockImplementation(() =>
    Promise.resolve({ templates: data.cvTemplates ?? [] }),
  );
  vi.spyOn(api, 'cv').mockImplementation(() => Promise.resolve(data.cv ?? null));
  vi.spyOn(api, 'cvSettings').mockImplementation(() => Promise.resolve({ sections: data.cvSections ?? [] }));
  const week = vi
    .spyOn(api, 'week')
    .mockImplementation((since) => Promise.resolve({ since, decided: [], sent: [], ...data.week }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [href] }) });
  await router.load();
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, today, tracker, jobs, sources, policy, usage, facts, templates, settings, week };
}
