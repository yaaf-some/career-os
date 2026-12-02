import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { careerApi } from './client';
import type {
  CalendarReminder,
  CreateSourceRequest,
  GmailDraft,
  QuickAddJobRequest,
  RescoreRequest,
  TriageActionRequest,
  UpdateSettingsRequest,
  UpdateTrackerRequest,
} from './types';

export const queryKeys = {
  healthz: ['healthz'] as const,
  aiStatus: ['ai', 'status'] as const,
  googleAuthStatus: ['auth', 'google', 'status'] as const,
  today: ['today'] as const,
  jobs: ['jobs'] as const,
  jobDetail: (id: string) => ['jobs', id] as const,
  tracker: ['tracker'] as const,
  sources: ['sources'] as const,
  settings: ['settings'] as const,
  syncRuns: ['sync-runs'] as const,
  caldavStatus: ['caldav', 'status'] as const,
  profileStatus: ['profile', 'status'] as const,
};

export function useHealthQuery() {
  return useQuery({
    queryKey: queryKeys.healthz,
    queryFn: () => careerApi.healthz(),
    staleTime: 60_000,
  });
}

export function useAiStatusQuery() {
  return useQuery({
    queryKey: queryKeys.aiStatus,
    queryFn: () => careerApi.getAiStatus(),
    refetchInterval: 30_000,
  });
}

export function useTodayQuery() {
  return useQuery({
    queryKey: queryKeys.today,
    queryFn: () => careerApi.getToday(),
  });
}

export function useJobsQuery() {
  return useQuery({
    queryKey: queryKeys.jobs,
    queryFn: () => careerApi.listJobs(),
  });
}

export function useJobDetailQuery(jobId: string | null) {
  return useQuery({
    queryKey: queryKeys.jobDetail(jobId ?? 'none'),
    queryFn: () => careerApi.getJob(jobId as string),
    enabled: Boolean(jobId),
  });
}

export function useQuickAddJobMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: QuickAddJobRequest) => careerApi.quickAddJob(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
    },
  });
}

export function useTriageMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: TriageActionRequest }) =>
      careerApi.triageJob(id, payload),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
      void qc.invalidateQueries({ queryKey: queryKeys.tracker });
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(vars.id) });
    },
  });
}

function useRefreshJobs() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    void qc.invalidateQueries({ queryKey: queryKeys.today });
  };
}

export function useFetchDescriptionMutation() {
  const refresh = useRefreshJobs();
  return useMutation({
    mutationFn: (id: string) => careerApi.fetchDescription(id),
    onSuccess: refresh,
  });
}

export function useSetDescriptionMutation() {
  const refresh = useRefreshJobs();
  return useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => careerApi.setDescription(id, text),
    onSuccess: refresh,
  });
}

export function useBackfillDescriptionsMutation() {
  const refresh = useRefreshJobs();
  return useMutation({
    mutationFn: () => careerApi.backfillDescriptions(),
    onSuccess: refresh,
  });
}

export function useEvaluateJobMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => careerApi.evaluateJob(id),
    onSuccess: (_data, id) => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

export function useTailorJobMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => careerApi.tailorJob(id),
    onSuccess: (_data, id) => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(id) });
    },
  });
}

export function useSaveEmailDraftMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: Pick<GmailDraft, 'to' | 'subject' | 'body' | 'confirmed'>;
    }) => careerApi.saveEmailDraft(id, payload),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(vars.id) });
      void qc.invalidateQueries({ queryKey: queryKeys.tracker });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
    },
  });
}

export function useCalendarReminderMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: Pick<CalendarReminder, 'title' | 'startsAt' | 'notes'> & {
        location?: string | null;
        kind?: CalendarReminder['kind'];
      };
    }) => careerApi.addCalendarReminder(id, payload),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(vars.id) });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
      void qc.invalidateQueries({ queryKey: queryKeys.tracker });
      void qc.invalidateQueries({ queryKey: queryKeys.caldavStatus });
    },
  });
}

export function useDeleteCalendarReminderMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId }: { eventId: string; jobId?: string }) =>
      careerApi.deleteCalendarReminder(eventId),
    onSuccess: (_data, vars) => {
      if (vars.jobId) void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(vars.jobId) });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
      void qc.invalidateQueries({ queryKey: queryKeys.caldavStatus });
    },
  });
}

export function useTrackerQuery() {
  return useQuery({
    queryKey: queryKeys.tracker,
    queryFn: () => careerApi.getTracker(),
  });
}

export function useUpdateTrackerMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateTrackerRequest) => careerApi.updateTracker(payload),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: queryKeys.tracker });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(vars.jobId) });
    },
  });
}

export function useSourcesQuery() {
  return useQuery({
    queryKey: queryKeys.sources,
    queryFn: () => careerApi.getSources(),
  });
}

export function useCreateSourceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateSourceRequest) => careerApi.createSource(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.sources });
    },
  });
}

export function useSetSourceEnabledMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      careerApi.setSourceEnabled(id, enabled),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.sources });
    },
  });
}

export function useScanSourcesMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => careerApi.scanSources(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.sources });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
    },
  });
}

export function useSettingsQuery() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => careerApi.getSettings(),
  });
}

export function useUpdateSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateSettingsRequest) => careerApi.updateSettings(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings });
    },
  });
}

export function useGoogleAuthStatusQuery() {
  return useQuery({
    queryKey: queryKeys.googleAuthStatus,
    queryFn: () => careerApi.getGoogleAuthStatus(),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function useSyncRunsQuery() {
  return useQuery({
    queryKey: queryKeys.syncRuns,
    queryFn: () => careerApi.getSyncRuns(),
  });
}

export function useSyncGoogleMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => careerApi.syncGoogleNow(),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.syncRuns });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
      void qc.invalidateQueries({ queryKey: queryKeys.tracker });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

export function useCaldavStatusQuery() {
  return useQuery({
    queryKey: queryKeys.caldavStatus,
    queryFn: () => careerApi.getCaldavStatus(),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function useSyncCaldavMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => careerApi.syncCaldavNow(),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.caldavStatus });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
      void qc.invalidateQueries({ queryKey: queryKeys.tracker });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

export function useGoogleAuthMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => careerApi.startGoogleAuth(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.googleAuthStatus });
      void qc.invalidateQueries({ queryKey: queryKeys.settings });
    },
  });
}

export function useProfileStatusQuery() {
  return useQuery({
    queryKey: queryKeys.profileStatus,
    queryFn: () => careerApi.getProfileStatus(),
  });
}

export function useSyncProjectDocsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => careerApi.syncProjectDocs(),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.profileStatus });
    },
  });
}

export function useRescoreJobsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: RescoreRequest) => careerApi.rescoreJobs(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
    },
  });
}
