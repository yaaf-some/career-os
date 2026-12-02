import { useQuery } from '@tanstack/react-query';
import { request } from '@/api/core';

export interface FilesGroundingFlag {
  doc: string;
  item: string;
  reason: string;
}

export interface FilesVersion {
  run_id: string;
  number: number;
  label: string | null;
  tier: string;
  provider: string;
  model: string;
  resume_title: string;
  cover_letter_title: string;
  resume_markdown: string;
  cover_letter_markdown: string;
  has_resume_edits: boolean;
  has_cover_letter_edits: boolean;
  grounding_flags: FilesGroundingFlag[];
  created_at: string;
  updated_at: string | null;
}

export interface FilesJob {
  job_id: string;
  company: string;
  title: string;
  archived: boolean;
  latest_at: string;
  versions: FilesVersion[];
}

export interface FilesIndex {
  jobs: FilesJob[];
}

export function useFilesIndexQuery() {
  return useQuery({
    queryKey: ['files', 'index'],
    queryFn: () => request<FilesIndex>('/api/files'),
    staleTime: 0,
  });
}
