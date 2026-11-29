/**
 * JOB-15: who is signed in, and the onboarding calls for invited household
 * users. Live API only: there is no demo data for these.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, confirmedWrite, request } from '@/api/core';
import { outsideWritesKey } from '@/features/settings/connections/outsideWrites';

export interface Me {
  login: string;
  display_name: string;
  role: 'admin' | 'user';
  status: 'invited' | 'active' | 'disabled';
  google_connected: boolean;
}

export interface OnboardingStatus {
  display_name: string;
  status: Me['status'];
  google_connected: boolean;
  output_folder_id: string | null;
  projects_folder_id: string | null;
  rules_saved: string[];
  profile_docs: number;
  sources: number;
  docs_left_today: number;
  can_finish: boolean;
}

export interface ProfileTemplates {
  keys: string[];
  titles: string[];
}

export interface MoveResult {
  key: string;
  outcome:
    'created' | 'already_linked' | 'skipped' | 'failed' | 'created_not_linked' | 'not_attempted';
  message: string | null;
  driveUrl: string | null;
}

export const meKey = ['me'] as const;
export const onboardingKey = ['onboarding'] as const;

/** Codes that mean this login can't use the app at all. */
export const LOCKED_OUT_CODES = ['NOT_A_USER', 'USER_DISABLED'] as const;

export function isLockedOut(err: unknown): err is ApiError {
  return (
    err instanceof ApiError &&
    (err.status === 401 || (LOCKED_OUT_CODES as readonly string[]).includes(err.code ?? ''))
  );
}

export function useMeQuery() {
  return useQuery({
    queryKey: meKey,
    queryFn: () => request<Me>('/api/me'),
    staleTime: 60_000,
    // A disabled user or a bad login shouldn't be retried three times.
    retry: (count, err) => !isLockedOut(err) && count < 2,
  });
}

export function useOnboardingQuery() {
  return useQuery({
    queryKey: onboardingKey,
    queryFn: () => request<OnboardingStatus>('/api/onboarding'),
  });
}

function useRefreshOnboarding() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: onboardingKey });
    void qc.invalidateQueries({ queryKey: outsideWritesKey });
    void qc.invalidateQueries({ queryKey: ['settings', 'drive-folders'] });
  };
}

export function useCreateFolderMutation() {
  const refresh = useRefreshOnboarding();
  return useMutation({
    mutationFn: () =>
      request<{ output_folder_id: string; folder_url: string }>(
        '/api/onboarding/folder',
        confirmedWrite({ method: 'POST' }),
      ),
    onSuccess: refresh,
  });
}

export function useProfileTemplatesMutation() {
  return useMutation({
    mutationFn: () =>
      request<ProfileTemplates>('/api/onboarding/profile-templates', {
        method: 'POST',
      }),
  });
}

export function useCreateProfileDocsMutation() {
  const refresh = useRefreshOnboarding();
  return useMutation({
    mutationFn: (keys: string[]) =>
      request<{ results: MoveResult[] }>(
        '/api/profile/docs/move',
        confirmedWrite({ method: 'POST', body: JSON.stringify({ keys }) }),
      ),
    onSettled: refresh,
  });
}

export function useFinishMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => request<OnboardingStatus>('/api/onboarding/finish', { method: 'POST' }),
    onSuccess: () => {
      // The app replaces the wizard once `me` says active.
      void qc.invalidateQueries();
    },
  });
}
