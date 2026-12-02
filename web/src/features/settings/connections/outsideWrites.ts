import { useQuery } from '@tanstack/react-query';
import { request } from '@/api/core';

/** External account writes kept in SQLite audit log (Gmail drafts, Calendar events, historical Docs). */
export interface OutsideWrite {
  id: string;
  created_at: string;
  kind: 'doc' | 'draft' | 'event';
  job_id: string | null;
  title: string;
  status: 'started' | 'done' | 'failed';
  target_url: string | null;
  error: string | null;
}

export interface OutsideWriteUsage {
  kind: OutsideWrite['kind'];
  used: number;
  /** 0 means turned off. */
  limit: number;
}

export interface OutsideWritesResponse {
  usage: OutsideWriteUsage[];
  writes: OutsideWrite[];
}

export const outsideWritesKey = ['outside-writes'] as const;

export function useOutsideWritesQuery() {
  return useQuery({
    queryKey: outsideWritesKey,
    queryFn: () => request<OutsideWritesResponse>('/api/outside-writes?limit=50'),
  });
}

export const KIND_LABELS: Record<OutsideWrite['kind'], string> = {
  doc: 'Google Docs (historical)',
  draft: 'Gmail drafts',
  event: 'Calendar events',
};
