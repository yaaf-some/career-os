import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';
import { queryKeys } from '@/api/queries';

/** The server's limits, counted in characters. */
export const MAX_INSTRUCTION_CHARS = 2000;
export const MAX_LABEL_CHARS = 80;

export const charCount = (text: string) => [...text.trim()].length;

/** A claim the grounding check could not trace to the facts it cites. */
export interface GroundingFlag {
  /** `resume` or `cover_letter`. */
  doc: string;
  item: string;
  reason: string;
}

export interface TailorVersion {
  id: string;
  number: number;
  /** `local`; older versions keep their historical tier. */
  tier: string;
  provider: string;
  model: string;
  prompt_version: string | null;
  created_at: string;
  updated_at: string | null;
  label: string | null;
  instructions: string | null;
  standing_instructions: string | null;
  resume_title: string;
  cover_letter_title: string;
  has_resume_edits: boolean;
  has_cover_letter_edits: boolean;
  grounding_flags: GroundingFlag[];
}

export interface TailorVersions {
  versions: TailorVersion[];
  /** A run for this job is still working on the server. */
  generating: boolean;
}

const POLL_MS = 5000;

export interface TailorVersionDetail extends TailorVersion {
  resume_markdown: string;
  cover_letter_markdown: string;
  ai_resume_markdown: string;
  ai_cover_letter_markdown: string;
  grounded_bullets: {
    id: string;
    source_file: string;
    section: string;
    text: string;
    relevance_note: string;
  }[];
}

export interface UpdateTailorVersionInput {
  runId: string;
  label?: string | null;
  resume_title?: string;
  cover_letter_title?: string;
  edited_resume_md?: string;
  edited_cover_letter_md?: string;
  revert_resume?: boolean;
  revert_cover_letter?: boolean;
}

export interface CreateManualVersionInput {
  label?: string;
  resume_title?: string;
  cover_letter_title?: string;
  source_run_id?: string;
  seed_from_profile?: boolean;
}

export interface TailorPreferences {
  standing_instructions: string;
  updated_at: string | null;
}

const jobTailorPath = (jobId: string) => `/api/jobs/${encodeURIComponent(jobId)}/tailor`;
const versionsKey = (jobId: string) => [...queryKeys.jobDetail(jobId), 'tailor-runs'] as const;
const preferencesKey = ['tailor', 'preferences'] as const;

export function useTailorVersionsQuery(jobId: string, watch: boolean) {
  return useQuery({
    queryKey: versionsKey(jobId),
    queryFn: () => request<TailorVersions>(`${jobTailorPath(jobId)}/runs`),
    refetchInterval: (query) => (watch || query.state.data?.generating ? POLL_MS : false),
  });
}

export function useTailorVersionQuery(jobId: string, runId: string | null) {
  return useQuery({
    queryKey: [...versionsKey(jobId), runId],
    queryFn: () =>
      request<TailorVersionDetail>(
        `${jobTailorPath(jobId)}/${encodeURIComponent(runId ?? '')}`,
      ),
    enabled: runId !== null,
  });
}

export function useGenerateVersionMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { instructions: string }) =>
      request<{
        tailor_run_id: string;
        grounding_flags: GroundingFlag[];
      }>(jobTailorPath(jobId), {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId) });
      void qc.invalidateQueries({ queryKey: versionsKey(jobId) });
      void qc.invalidateQueries({ queryKey: queryKeys.aiStatus });
      void qc.invalidateQueries({ queryKey: ['files', 'index'] });
    },
  });
}

export function useCreateManualVersionMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateManualVersionInput) =>
      request<TailorVersionDetail>(
        `/api/jobs/${encodeURIComponent(jobId)}/versions`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (created) => {
      qc.setQueryData([...versionsKey(jobId), created.id], created);
      void qc.invalidateQueries({ queryKey: versionsKey(jobId) });
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId) });
      void qc.invalidateQueries({ queryKey: ['files', 'index'] });
    },
  });
}

export function useUpdateTailorVersionMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, ...payload }: UpdateTailorVersionInput) =>
      request<TailorVersionDetail>(
        `${jobTailorPath(jobId)}/${encodeURIComponent(runId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (updated) => {
      qc.setQueryData([...versionsKey(jobId), updated.id], updated);
      void qc.invalidateQueries({ queryKey: versionsKey(jobId), exact: true });
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId), exact: true });
      void qc.invalidateQueries({ queryKey: ['files', 'index'] });
    },
  });
}

export function useDeleteVersionMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      request<{ deleted: boolean; id: string }>(
        `${jobTailorPath(jobId)}/${encodeURIComponent(runId)}`,
        { method: 'DELETE' },
      ),
    onSuccess: (_res, runId) => {
      qc.setQueryData<TailorVersions>(versionsKey(jobId), (old) =>
        old ? { ...old, versions: old.versions.filter((v) => v.id !== runId) } : old,
      );
      void qc.cancelQueries({ queryKey: [...versionsKey(jobId), runId], exact: true });
      setTimeout(() => {
        qc.removeQueries({
          queryKey: [...versionsKey(jobId), runId],
          exact: true,
          type: 'inactive',
        });
      }, 0);
      void qc.invalidateQueries({ queryKey: versionsKey(jobId), exact: true });
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId), exact: true });
      void qc.invalidateQueries({ queryKey: ['files', 'index'] });
    },
  });
}

export function useRenameVersionMutation(jobId: string) {
  const update = useUpdateTailorVersionMutation(jobId);
  return {
    ...update,
    mutate: (vars: { runId: string; label: string }, opts?: { onSuccess?: () => void }) =>
      update.mutate({ runId: vars.runId, label: vars.label }, { onSuccess: () => opts?.onSuccess?.() }),
  };
}

export function useTailorPreferencesQuery() {
  return useQuery({
    queryKey: preferencesKey,
    queryFn: () => request<TailorPreferences>('/api/tailor/preferences'),
  });
}

export function useSavePreferencesMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (standing: string) =>
      request<TailorPreferences>('/api/tailor/preferences', {
        method: 'PUT',
        body: JSON.stringify({ standing_instructions: standing }),
      }),
    onSuccess: (saved) => qc.setQueryData(preferencesKey, saved),
  });
}

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
}

export const versionName = (version: TailorVersion) =>
  version.label ?? `Version ${version.number}`;
