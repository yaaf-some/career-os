import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { request } from '@/api/core';
import { careerApi } from '@/api/client';
import { jobsListFromApi, type ApiListJobsResponse } from '@/api/jobs';
import { queryKeys } from '@/api/queries';
import type { JobsListResponse, PipelineStage, TrackerResponse } from '@/api/types';
import { parseJobsSearch, type JobsSearch } from './filters';

export function refreshJobData(qc: QueryClient) {
  // `jobs` is a prefix of every job detail and of the archived list.
  void qc.invalidateQueries({ queryKey: queryKeys.jobs });
  void qc.invalidateQueries({ queryKey: queryKeys.tracker });
  void qc.invalidateQueries({ queryKey: queryKeys.today });
}

// ---- Archived jobs ----

async function listArchivedJobs(): Promise<JobsListResponse> {
  const rows: ApiListJobsResponse['jobs'] = [];
  for (;;) {
    const page = await request<ApiListJobsResponse>(
      `/api/jobs?archived_only=true&limit=200&offset=${rows.length}`,
    );
    rows.push(...page.jobs);
    if (page.jobs.length === 0 || rows.length >= page.total) break;
  }
  return jobsListFromApi({ jobs: rows, total: rows.length });
}

export function useArchivedJobsQuery(enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.jobs, 'list', 'archived'],
    queryFn: listArchivedJobs,
    enabled,
  });
}

// ---- Saved views ----

export interface SavedView {
  id: string;
  name: string;
  query: JobsSearch;
}

interface ApiSavedViews {
  views: { id: string; name: string; query: Record<string, unknown> }[];
}

const savedViewsKey = ['saved-views'] as const;

function viewsFromApi(res: ApiSavedViews): SavedView[] {
  return res.views.map((v) => ({ id: v.id, name: v.name, query: parseJobsSearch(v.query) }));
}

export function useSavedViewsQuery() {
  return useQuery({
    queryKey: savedViewsKey,
    queryFn: async () => viewsFromApi(await request<ApiSavedViews>('/api/saved-views')),
  });
}

export type SavedViewChange =
  | { type: 'create'; name: string; query: JobsSearch }
  | { type: 'update'; id: string; name?: string; query?: JobsSearch }
  | { type: 'delete'; id: string };

function sendViewChange(change: SavedViewChange): Promise<ApiSavedViews> {
  if (change.type === 'create') {
    return request('/api/saved-views', {
      method: 'POST',
      body: JSON.stringify({ name: change.name, query: change.query }),
    });
  }
  const path = `/api/saved-views/${encodeURIComponent(change.id)}`;
  if (change.type === 'delete') return request(path, { method: 'DELETE' });
  return request(path, {
    method: 'PATCH',
    body: JSON.stringify({ name: change.name, query: change.query }),
  });
}

export function useSavedViewMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (change: SavedViewChange) => viewsFromApi(await sendViewChange(change)),
    onSuccess: (views) => qc.setQueryData(savedViewsKey, views),
  });
}

// ---- Bulk changes ----

export type BulkOp =
  | { type: 'save' }
  | { type: 'skip' }
  | { type: 'restore' }
  | { type: 'archive' }
  | { type: 'unarchive' }
  | { type: 'stage'; stage: PipelineStage }
  | { type: 'tag'; tag: string };

export interface BulkFailure {
  id: string;
  error: string;
}

export interface BulkOutcome {
  updated: string[];
  failed: BulkFailure[];
}

const API_STAGE: Record<PipelineStage, string> = {
  saved: 'shortlisted',
  applied: 'applied',
  screen: 'recruiter',
  interview: 'interviewing',
  offer: 'offer',
  archived: 'closed',
};

const TRIAGE_ACTION = { save: 'shortlist', skip: 'skip', restore: 'restore' } as const;

/** The server takes at most this many jobs per request. */
export const BULK_CHUNK = 100;

async function sendChunk(op: BulkOp, ids: string[]): Promise<BulkOutcome> {
  if (op.type === 'save' || op.type === 'skip' || op.type === 'restore') {
    const res = await request<{
      results: { job_id: string }[];
      failed: { job_id: string; error: string }[];
    }>('/api/triage/batch', {
      method: 'POST',
      body: JSON.stringify({ job_ids: ids, action: TRIAGE_ACTION[op.type] }),
    });
    return {
      updated: res.results.map((r) => r.job_id),
      failed: res.failed.map((f) => ({ id: f.job_id, error: f.error })),
    };
  }
  const res = await request<{ updated: string[]; failed: { job_id: string; error: string }[] }>(
    '/api/jobs/bulk',
    {
      method: 'POST',
      body: JSON.stringify({
        job_ids: ids,
        action: op.type,
        stage: op.type === 'stage' ? API_STAGE[op.stage] : undefined,
        tag: op.type === 'tag' ? op.tag : undefined,
      }),
    },
  );
  return {
    updated: res.updated,
    failed: res.failed.map((f) => ({ id: f.job_id, error: f.error })),
  };
}

/**
 * Applies one change to many jobs. Never throws: when a request fails, its jobs
 * are reported as unconfirmed (the server may have changed some) and nothing
 * further is sent.
 */
export async function runBulk(op: BulkOp, ids: string[]): Promise<BulkOutcome> {
  const outcome: BulkOutcome = { updated: [], failed: [] };
  for (let at = 0; at < ids.length; at += BULK_CHUNK) {
    const chunk = ids.slice(at, at + BULK_CHUNK);
    try {
      const res = await sendChunk(op, chunk);
      outcome.updated.push(...res.updated);
      outcome.failed.push(...res.failed);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'request failed';
      outcome.failed.push(...chunk.map((id) => ({ id, error: `Not confirmed: ${reason}` })));
      outcome.failed.push(
        ...ids.slice(at + BULK_CHUNK).map((id) => ({ id, error: 'Not sent' })),
      );
      break;
    }
  }
  return outcome;
}

export function useBulkMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ op, ids }: { op: BulkOp; ids: string[] }) => runBulk(op, ids),
    onSettled: () => refreshJobData(qc),
  });
}

// ---- Moving between stages ----

function withStage(qc: QueryClient, jobId: string, stage: PipelineStage) {
  qc.setQueryData<TrackerResponse>(queryKeys.tracker, (data) =>
    data
      ? { entries: data.entries.map((e) => (e.jobId === jobId ? { ...e, stage } : e)) }
      : data,
  );
}

export interface StageMove {
  jobId: string;
  from: PipelineStage;
  to: PipelineStage;
}

/**
 * Moves a card at once and puts that card (only) back if the server refuses.
 * `moving` holds the jobs with a move in flight.
 */
export function useStageMove(onFailure: (move: StageMove, error: Error) => void) {
  const qc = useQueryClient();
  const inFlight = useRef(new Set<string>());
  const [moving, setMoving] = useState<ReadonlySet<string>>(new Set());

  const move = useCallback(
    async (next: StageMove, onSuccess?: () => void) => {
      if (next.from === next.to || inFlight.current.has(next.jobId)) return;
      inFlight.current.add(next.jobId);
      setMoving(new Set(inFlight.current));
      // A refetch that started earlier must not undo the optimistic move.
      await qc.cancelQueries({ queryKey: queryKeys.tracker });
      withStage(qc, next.jobId, next.to);
      try {
        await careerApi.updateTracker({ jobId: next.jobId, stage: next.to });
        onSuccess?.();
      } catch (err) {
        withStage(qc, next.jobId, next.from);
        onFailure(next, err instanceof Error ? err : new Error('request failed'));
      } finally {
        inFlight.current.delete(next.jobId);
        setMoving(new Set(inFlight.current));
        // Wait for the last move, so a refetch cannot show a half-finished state.
        if (inFlight.current.size === 0) refreshJobData(qc);
      }
    },
    [qc, onFailure],
  );

  return { move, moving };
}
