import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';

/** JOB-15: a write the app made outside itself, in your own account. */
export interface OutsideWrite {
  id: string;
  created_at: string;
  kind: 'doc' | 'draft' | 'event' | 'linear';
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

export interface DriveFolders {
  output_folder_id: string | null;
  /** EVO-2: the folder's name in Drive, when Google could tell us. */
  output_folder_name?: string | null;
  projects_folder_id: string | null;
  output_source: 'settings' | 'env' | 'none';
  projects_source: 'settings' | 'env' | 'none';
}

const driveFoldersKey = ['settings', 'drive-folders'] as const;

export function useDriveFoldersQuery() {
  return useQuery({
    queryKey: driveFoldersKey,
    queryFn: () => request<DriveFolders>('/api/settings/drive-folders'),
  });
}

export function useSaveDriveFoldersMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { output_folder?: string; projects_folder?: string }) =>
      request<DriveFolders>('/api/settings/drive-folders', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    onSuccess: (data) => {
      qc.setQueryData(driveFoldersKey, data);
      return qc.invalidateQueries({ queryKey: ['files'] });
    },
  });
}

export const KIND_LABELS: Record<OutsideWrite['kind'], string> = {
  doc: 'Google Docs',
  draft: 'Gmail drafts',
  event: 'Calendar events',
  linear: 'Linear issues',
};

export function folderUrl(id: string | null): string | null {
  return id ? `https://drive.google.com/drive/folders/${encodeURIComponent(id)}` : null;
}
