import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { confirmedWrite, request } from '@/api/core';
import { queryKeys } from '@/api/queries';

export interface ProfileDocItem {
  key: string;
  name: string;
  path: string;
  source: 'file' | 'google_doc';
  status: string;
  neverInResumes: boolean;
  content: string;
  heldBackLines: number;
  fileExists: boolean;
  fileStatus: string | null;
  driveUrl: string | null;
  syncedAt: string | null;
  lastError: string | null;
  canAcceptNewVersion: boolean;
  moveTitle: string | null;
}

export interface ProfileRulesView {
  kind: 'targeting' | 'skills';
  source: 'file' | 'app';
  data: Record<string, unknown>;
}

export interface DocDestination {
  label: string;
  folderUrl: string | null;
}

export interface ProfileDocsResponse {
  documents: ProfileDocItem[];
  rules: ProfileRulesView[];
  destination: DocDestination;
  warnings: string[];
}

export type MoveOutcome =
  | 'created'
  | 'already_linked'
  | 'skipped'
  | 'failed'
  | 'created_not_linked'
  | 'not_attempted';

export interface MoveResult {
  key: string;
  outcome: MoveOutcome;
  message: string | null;
  driveUrl: string | null;
}

export interface SyncDocsResult {
  updated: number;
  unchanged: number;
  failed: number;
}

export type EditableStatus = 'verified' | 'draft' | 'tbd';

const docsKey = ['profile', 'docs'] as const;

const send = <T>(path: string, method: string, body: unknown) =>
  request<T>(path, { method, body: JSON.stringify(body) });

export function useProfileDocsQuery() {
  return useQuery({
    queryKey: docsKey,
    queryFn: () => request<ProfileDocsResponse>('/api/profile/docs'),
  });
}

function useDocsMutation<Vars, Result>(mutationFn: (vars: Vars) => Promise<Result>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: docsKey }),
        qc.invalidateQueries({ queryKey: queryKeys.profileStatus }),
      ]),
  });
}

export function useMoveDocsMutation() {
  return useDocsMutation((keys: string[]) =>
    request<{ results: MoveResult[] }>(
      '/api/profile/docs/move',
      confirmedWrite({ method: 'POST', body: JSON.stringify({ keys }) }),
    ),
  );
}

export function useSyncDocsMutation() {
  return useDocsMutation((vars: { key?: string; acceptNewVersion?: boolean }) =>
    send<SyncDocsResult>('/api/profile/docs/sync', 'POST', vars),
  );
}

export function useDocStatusMutation() {
  return useDocsMutation((vars: { key: string; status: EditableStatus }) =>
    send<ProfileDocsResponse>('/api/profile/docs/status', 'PUT', vars),
  );
}

export function useUnlinkDocMutation() {
  return useDocsMutation((key: string) =>
    send<ProfileDocsResponse>('/api/profile/docs/unlink', 'POST', { key }),
  );
}
