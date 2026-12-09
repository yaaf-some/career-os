import { useQuery } from '@tanstack/react-query';
import { DEMO_TODAY, DEMO_TRACKER } from './demo';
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
  openings: Opening[];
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
};

export const useToday = () => useQuery({ queryKey: ['today'], queryFn: () => api.today() });
export const useTracker = () => useQuery({ queryKey: ['tracker'], queryFn: () => api.tracker() });
