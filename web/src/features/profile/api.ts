import { useQuery } from '@tanstack/react-query';
import { request } from '@/api/core';

export interface FilesDoc {
  artifact_id: string;
  kind: 'resume_doc' | 'cover_doc' | 'jd_doc' | 'resume_pdf';
  title: string;
  url: string;
  created_at: string;
}

export interface FilesVersion {
  run_id: string;
  number: number;
  label: string | null;
  tier: string;
  created_at: string;
  resume: FilesDoc;
  cover_letter: FilesDoc;
}

export interface FilesJob {
  job_id: string;
  company: string;
  title: string;
  archived: boolean;
  latest_at: string;
  versions: FilesVersion[];
  loose_docs: FilesDoc[];
}

export interface FilesIndex {
  jobs: FilesJob[];
  folders: { output_folder_url: string | null; projects_folder_url: string | null };
}

export function useFilesIndexQuery() {
  return useQuery({
    queryKey: ['files', 'index'],
    queryFn: () => request<FilesIndex>('/api/files'),
    // Documents are made on job pages, so the list is read again on each visit.
    staleTime: 0,
  });
}
