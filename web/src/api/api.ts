import { useQuery } from '@tanstack/react-query';
import { DEMO_JOBS, DEMO_TODAY, DEMO_TRACKER, demoJob } from './demo';
import { request } from './request';

/** Application stages, as the Worker stores them. */
export type Stage = 'shortlisted' | 'applied' | 'recruiter' | 'interviewing' | 'offer' | 'closed';

/** A job still waiting for a decision. */
export interface Opening {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
  matchScore: number | null;
  createdAt: string;
}

export interface FollowUp {
  jobId: string;
  company: string;
  title: string;
  dueAt: string;
  stage: Stage;
  overdue: boolean;
}

/** `GET /api/today`. */
export interface Today {
  date: string;
  followUpsDue: FollowUp[];
  /** The best five openings. */
  openings: Opening[];
  /** How many openings are waiting for a decision in all. */
  openingsTotal: number;
}

/** Where a job stands on its own: still to decide, passed on, or picked. */
export type TriageStatus = 'pending_scoring' | 'pending_triage' | 'shortlisted' | 'skipped' | 'blacklisted';

/** One row of `GET /api/jobs`: a job, with its application's stage once it has one. */
export interface Job {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
  workplaceType: string | null;
  source: string;
  triageStatus: TriageStatus;
  matchScore: number | null;
  createdAt: string;
  postedAt: string | null;
  archivedAt: string | null;
  stage: Stage | null;
  nextFollowUpAt: string | null;
}

/** `GET /api/jobs`. */
export interface JobList {
  jobs: Job[];
  total: number;
}

/** One job as `GET /api/jobs/:id` and `POST /api/jobs` return it: with its posting text, without the stage. */
export type JobRecord = Omit<Job, 'stage' | 'nextFollowUpAt'> & { description: string | null };

/** `GET /api/jobs/:id`. */
export interface JobDetail {
  job: JobRecord;
  application: { stage: Stage; appliedAt: string | null; nextFollowUpAt: string | null; notes: string | null } | null;
}

/** `POST /api/jobs`: what to add. Only the link is required. */
export interface NewJob {
  url: string;
  title?: string;
  company?: string;
  location?: string;
  description?: string;
}

/** `POST /api/jobs`: the job, and whether it was already there. */
export interface AddedJob {
  job: JobRecord;
  duplicate: boolean;
  descriptionResult: 'saved' | 'kept_existing' | null;
}

export type TriageAction = 'shortlist' | 'skip' | 'blacklist' | 'restore';

/** `PATCH /api/tracker`: change one application. `null` clears the follow-up. */
export interface ApplicationChange {
  jobId: string;
  stage?: Stage;
  nextFollowUpAt?: string | null;
  notes?: string;
}

export interface Application {
  applicationId: string;
  jobId: string;
  company: string;
  title: string;
  stage: Stage;
  matchScore: number | null;
  lastActivityAt: string;
  nextFollowUpAt: string | null;
  notes: string;
}

/** `GET /api/tracker`. */
export interface Tracker {
  entries: Application[];
}

/** Demo builds (`VITE_DEMO_MODE=true`) answer from fixed data; a live build never does, even on failure. */
const demo = () => import.meta.env.VITE_DEMO_MODE === 'true';

/** The calls the app makes. Tests replace these with `vi.spyOn`. */
export const api = {
  today: (): Promise<Today> => (demo() ? Promise.resolve(DEMO_TODAY) : request<Today>('/api/today')),
  tracker: (): Promise<Tracker> => (demo() ? Promise.resolve(DEMO_TRACKER) : request<Tracker>('/api/tracker')),
  /** Every job in one read (the Worker allows up to 500 a page). */
  jobs: (): Promise<JobList> => (demo() ? Promise.resolve(DEMO_JOBS) : request<JobList>('/api/jobs?limit=500')),
  job: (id: string): Promise<JobDetail> =>
    demo() ? Promise.resolve(demoJob(id)) : request<JobDetail>(`/api/jobs/${encodeURIComponent(id)}`),

  // Writes. A demo build changes nothing and answers as if it had.
  triage: (id: string, action: TriageAction): Promise<{ status: string }> =>
    demo()
      ? Promise.resolve({ status: action })
      : request(`/api/triage/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ action }) }),
  updateApplication: (change: ApplicationChange): Promise<Tracker> =>
    demo() ? Promise.resolve(DEMO_TRACKER) : request<Tracker>('/api/tracker', { method: 'PATCH', body: JSON.stringify(change) }),
  addJob: (job: NewJob): Promise<AddedJob> =>
    demo()
      ? Promise.resolve({ job: demoJob('d-new').job, duplicate: false, descriptionResult: null })
      : request<AddedJob>('/api/jobs', { method: 'POST', body: JSON.stringify(job) }),
};

export const useToday = () => useQuery({ queryKey: ['today'], queryFn: () => api.today() });
export const useTracker = () => useQuery({ queryKey: ['tracker'], queryFn: () => api.tracker() });
export const useJobs = () => useQuery({ queryKey: ['jobs'], queryFn: () => api.jobs() });
export const useJob = (id: string | null) =>
  useQuery({ queryKey: ['job', id], queryFn: () => api.job(id as string), enabled: id !== null });

/** Every write changes what Today, the tracker and the board show; refetch them after one. */
export const WRITE_KEYS = [['today'], ['tracker'], ['jobs']] as const;
