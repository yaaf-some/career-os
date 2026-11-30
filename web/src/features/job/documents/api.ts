import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { confirmedWrite, request } from '@/api/core';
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
  /** `local`; versions made before the local model keep their old tier. */
  tier: string;
  provider: string;
  model: string;
  prompt_version: string | null;
  created_at: string;
  label: string | null;
  instructions: string | null;
  standing_instructions: string | null;
  resume_title: string;
  resume_doc_url: string | null;
  cover_letter_title: string;
  cover_letter_doc_url: string | null;
  /** False while the version is held back without Docs. */
  exported: boolean;
  grounding_flags: GroundingFlag[];
}

export interface TailorLeftoverDoc {
  artifact_id: string;
  kind: string;
  title: string;
  url: string;
  created_at: string;
}

export interface TailorVersions {
  versions: TailorVersion[];
  leftovers: TailorLeftoverDoc[];
  /** A run for this job is still working on the server. */
  generating: boolean;
}

/** How often to look for the result of a run this page is not waiting on. */
const POLL_MS = 5000;

export interface TailorVersionDetail extends TailorVersion {
  resume_markdown: string;
  cover_letter_markdown: string;
  grounded_bullets: {
    id: string;
    source_file: string;
    section: string;
    text: string;
    relevance_note: string;
  }[];
}

export interface TailorPreferences {
  standing_instructions: string;
  updated_at: string | null;
}

const jobPath = (jobId: string) => `/api/jobs/${encodeURIComponent(jobId)}/tailor`;
/** Under the job's key, so refreshing a job also refreshes its versions. */
const versionsKey = (jobId: string) => [...queryKeys.jobDetail(jobId), 'tailor-runs'] as const;
const preferencesKey = ['tailor', 'preferences'] as const;

/** `watch` keeps looking after a request was lost, when the run may carry on. */
export function useTailorVersionsQuery(jobId: string, watch: boolean) {
  return useQuery({
    queryKey: versionsKey(jobId),
    queryFn: () => request<TailorVersions>(`${jobPath(jobId)}/runs`),
    refetchInterval: (query) => (watch || query.state.data?.generating ? POLL_MS : false),
  });
}

export function useTailorVersionQuery(jobId: string, runId: string | null) {
  return useQuery({
    queryKey: [...versionsKey(jobId), runId],
    queryFn: () =>
      request<TailorVersionDetail>(`${jobPath(jobId)}/runs/${encodeURIComponent(runId ?? '')}`),
    enabled: runId !== null,
  });
}

export function useGenerateVersionMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      idempotencyKey,
      ...payload
    }: {
      instructions: string;
      /** Made when the confirm dialog opened (JOB-16). */
      idempotencyKey: string;
    }) =>
      request<{ tailor_run_id: string; exported: boolean; grounding_flags: GroundingFlag[] }>(
        jobPath(jobId),
        confirmedWrite({ method: 'POST', body: JSON.stringify(payload) }, idempotencyKey),
      ),
    // A failed run can still have left Docs behind, so refresh either way.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId) });
      void qc.invalidateQueries({ queryKey: queryKeys.aiStatus });
    },
  });
}

/** Creates the Docs of a version the grounding check held back. */
export function useExportVersionMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, idempotencyKey }: { runId: string; idempotencyKey: string }) =>
      request<TailorVersion>(
        `${jobPath(jobId)}/runs/${encodeURIComponent(runId)}/export`,
        confirmedWrite({ method: 'POST' }, idempotencyKey),
      ),
    // A failed export can still have left a Doc behind.
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId) }),
  });
}

export function useRenameVersionMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, label }: { runId: string; label: string }) =>
      request<TailorVersion>(`${jobPath(jobId)}/runs/${encodeURIComponent(runId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ label }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: versionsKey(jobId) }),
  });
}

export function useForgetLeftoverMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (artifactId: string) =>
      request<TailorVersions>(`${jobPath(jobId)}/leftovers/${encodeURIComponent(artifactId)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId) }),
  });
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
