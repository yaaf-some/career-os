import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';
import { jobSummaryFromApi, type ApiTodayResponse } from '@/api/jobs';
import { queryKeys } from '@/api/queries';
import type { JobSummary } from '@/api/types';
import { endOfDay } from './time';

export interface ReplyItem {
  threadId: string;
  gmailThreadId: string;
  jobId: string;
  company: string;
  role: string;
  sender: string;
  subject: string;
  snippet: string;
  receivedAt: string;
}

export interface FollowUpItem {
  jobId: string;
  company: string;
  role: string;
  /** Exactly as stored; sent back to mark it done. */
  dueAt: string;
  overdue: boolean;
  stage: string;
  followupCount: number;
  calendarStartsAt: string | null;
  calendarLink: string | null;
}

export interface AgendaItem {
  id: string;
  jobId: string | null;
  kind: string;
  title: string;
  startsAt: string;
  endsAt: string;
  htmlLink: string | null;
}

export interface ToApplyItem {
  jobId: string;
  company: string;
  role: string;
  score: number | null;
}

export interface MoveItem {
  jobId: string;
  company: string;
  role: string;
  fromStage: string | null;
  toStage: string;
  movedAt: string;
}

export interface TodayBoard {
  unreadReplies: ReplyItem[];
  agenda: AgendaItem[];
  followUpsDue: FollowUpItem[];
  followUpsUpcoming: FollowUpItem[];
  topMatches: JobSummary[];
  triageWaiting: number;
  toApply: ToApplyItem[];
  toApplyTotal: number;
  recentMoves: MoveItem[];
}

export type ApiTodayBoard = Omit<TodayBoard, 'topMatches'> & {
  topMatches: ApiTodayResponse['topMatches'];
};

export interface Momentum {
  weeklyGoal: number | null;
  applications: { jobId: string; company: string; role: string; appliedAt: string }[];
  actions: { kind: string; at: string }[];
  milestones: {
    jobId: string;
    company: string;
    role: string;
    stage: string;
    reachedAt: string;
  }[];
  funnel: { stage: string; count: number }[];
}

// Both keys start with `today`, so every change that refreshes Today refreshes them.
export function useTodayBoardQuery() {
  // The server doesn't know the time zone, so the browser says when today ends.
  const dayEnd = endOfDay(new Date()).toISOString();
  return useQuery({
    queryKey: [...queryKeys.today, 'board', dayEnd],
    queryFn: async (): Promise<TodayBoard> => {
      const res = await request<ApiTodayBoard>(`/api/today?dayEnd=${encodeURIComponent(dayEnd)}`);
      return { ...res, topMatches: res.topMatches.map((job) => jobSummaryFromApi(job)) };
    },
    staleTime: 0,
  });
}

export function useMomentumQuery() {
  return useQuery({
    queryKey: [...queryKeys.today, 'momentum'],
    queryFn: () => request<Momentum>('/api/momentum'),
    staleTime: 0,
  });
}

function useRefreshFollowUps() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.today }),
      qc.invalidateQueries({ queryKey: queryKeys.jobs }),
      qc.invalidateQueries({ queryKey: queryKeys.tracker }),
    ]);
}

/** Refreshes even on failure: a conflict means the list on screen is old. */
export function useCompleteFollowUpMutation() {
  const refresh = useRefreshFollowUps();
  return useMutation({
    mutationFn: ({ jobId, dueAt }: { jobId: string; dueAt: string }) =>
      request<unknown>(`/api/jobs/${encodeURIComponent(jobId)}/follow-up/done`, {
        method: 'POST',
        body: JSON.stringify({ dueAt }),
      }),
    onSettled: refresh,
  });
}

/** Moves the follow-up date in the app only; Google Calendar is not touched. */
export function useSnoozeMutation() {
  const refresh = useRefreshFollowUps();
  return useMutation({
    mutationFn: ({ jobId, until }: { jobId: string; until: string }) =>
      request<unknown>('/api/tracker', {
        method: 'PATCH',
        body: JSON.stringify({ jobId, nextFollowUpAt: until }),
      }),
    onSettled: refresh,
  });
}

export function useWeeklyGoalMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value: number) =>
      request<{ weeklyGoal: number | null }>('/api/goals/weekly-applications', {
        method: 'PUT',
        body: JSON.stringify({ value }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...queryKeys.today, 'momentum'] }),
  });
}
