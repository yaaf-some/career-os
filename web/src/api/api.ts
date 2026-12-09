import { useQuery } from '@tanstack/react-query';
import { DEMO_JOBS, DEMO_TODAY, DEMO_TRACKER } from './demo';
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
};

export const useToday = () => useQuery({ queryKey: ['today'], queryFn: () => api.today() });
export const useTracker = () => useQuery({ queryKey: ['tracker'], queryFn: () => api.tracker() });
export const useJobs = () => useQuery({ queryKey: ['jobs'], queryFn: () => api.jobs() });
