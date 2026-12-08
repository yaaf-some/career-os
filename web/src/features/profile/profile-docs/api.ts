import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, request } from '@/api/core';
import { queryKeys } from '@/api/queries';

export interface LegacySqliteOverride {
  file_key: string;
  title: string;
  status: string;
  markdown: string;
  synced_at: string;
}

export interface ProfileDocItem {
  key: string;
  title: string;
  category: string;
  slug: string | null;
  filename: string;
  path: string;
  status: string;
  markdown: string;
  frontmatter_yaml: string | null;
  body_markdown: string;
  content_sha256: string;
  updated_at: string | null;
  exists_on_disk: boolean;
  editable: boolean;
  docs_writable: boolean;
  docs_writable_reason: string | null;
  tbd_count: number;
  never_in_resumes: boolean;
  legacy_sqlite_override: LegacySqliteOverride | null;
}

export interface ProfileRulesView {
  kind: 'targeting' | 'skills';
  source: 'file' | 'app';
  data: Record<string, unknown>;
}

export interface ProfileDocsResponse {
  documents: ProfileDocItem[];
  rules: ProfileRulesView[];
  docs_writable: boolean;
  docs_writable_reason: string | null;
  warnings: string[];
}

export interface DocConflictPayload {
  error: string;
  code: 'DOC_CONFLICT';
  current_hash: string;
  body_markdown: string;
  frontmatter_yaml: string | null;
  updated_at: string | null;
}

export class DocConflictError extends Error {
  constructor(readonly conflict: DocConflictPayload) {
    super(conflict.error);
    this.name = 'DocConflictError';
  }
}

export interface DigestProjectDocResponse {
  slug: string;
  title: string;
  source_sha256: string;
  digest_md: string;
  triage_digest: string;
  ai_generated: boolean;
  updated_at: string;
}

export type EditableStatus = 'verified' | 'draft' | 'tbd';

const docsKey = ['profile', 'docs'] as const;

export function useProfileDocsQuery() {
  return useQuery({
    queryKey: docsKey,
    queryFn: () => request<ProfileDocsResponse>('/api/profile/docs'),
  });
}

function useInvalidateProfile() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: docsKey }),
      qc.invalidateQueries({ queryKey: queryKeys.profileStatus }),
    ]);
}

export function useSaveProfileDocMutation() {
  const invalidate = useInvalidateProfile();
  return useMutation({
    mutationFn: async (vars: {
      key: string;
      body_markdown: string;
      frontmatter_yaml?: string | null;
      status?: EditableStatus | string;
      expected_hash?: string | null;
    }): Promise<ProfileDocItem> => {
      const { key, ...payload } = vars;
      let res: Response;
      try {
        res = await fetch(`/api/profile/docs/${encodeURIComponent(key)}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-CareerOS-Client': 'web',
          },
          body: JSON.stringify(payload),
        });
      } catch {
        throw new ApiError(
          'Cannot reach Career OS. Check your connection, or sign in again.',
          0,
          'NETWORK_ERROR',
        );
      }

      const text = await res.text();
      if (res.status === 409) {
        try {
          const parsed = JSON.parse(text) as Partial<DocConflictPayload> & { error?: string; code?: string };
          if (parsed.code === 'DOC_CONFLICT' && typeof parsed.current_hash === 'string') {
            throw new DocConflictError({
              error: parsed.error ?? 'Document changed on disk.',
              code: 'DOC_CONFLICT',
              current_hash: parsed.current_hash,
              body_markdown: parsed.body_markdown ?? '',
              frontmatter_yaml: parsed.frontmatter_yaml ?? null,
              updated_at: parsed.updated_at ?? null,
            });
          }
          throw new ApiError(
            parsed.error ?? 'Conflict saving document.',
            409,
            parsed.code ?? null,
          );
        } catch (err) {
          if (err instanceof DocConflictError || err instanceof ApiError) throw err;
        }
      }
      if (!res.ok) {
        try {
          const errBody = JSON.parse(text) as { error?: string; code?: string };
          throw new ApiError(
            errBody.error ?? `Save failed (${res.status})`,
            res.status,
            errBody.code ?? null,
          );
        } catch (err) {
          if (err instanceof ApiError) throw err;
          throw new ApiError(text || `Save failed (${res.status})`, res.status, null);
        }
      }
      return JSON.parse(text) as ProfileDocItem;
    },
    onSuccess: () => invalidate(),
  });
}

export function useCreateProjectDocMutation() {
  const invalidate = useInvalidateProfile();
  return useMutation({
    mutationFn: (vars: { slug: string; title?: string; body_markdown?: string }) =>
      request<ProfileDocItem>('/api/profile/projects', {
        method: 'POST',
        body: JSON.stringify(vars),
      }),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteProjectDocMutation() {
  const invalidate = useInvalidateProfile();
  return useMutation({
    mutationFn: (slug: string) =>
      request<{ deleted: boolean; slug: string }>(
        `/api/profile/projects/${encodeURIComponent(slug)}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => invalidate(),
  });
}

export function useDigestProjectDocMutation() {
  const invalidate = useInvalidateProfile();
  return useMutation({
    mutationFn: (slug: string) =>
      request<DigestProjectDocResponse>(
        `/api/profile/projects/${encodeURIComponent(slug)}/digest`,
        { method: 'POST', body: JSON.stringify({}) },
      ),
    onSuccess: () => invalidate(),
  });
}

export function useDismissLegacyDocMutation() {
  const invalidate = useInvalidateProfile();
  return useMutation({
    mutationFn: (key: string) =>
      request<ProfileDocItem>(`/api/profile/docs/${encodeURIComponent(key)}/legacy`, {
        method: 'DELETE',
      }),
    onSuccess: () => invalidate(),
  });
}
