import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';
import { queryKeys } from '@/api/queries';

export interface ScanCounts {
  fetched: number;
  ingested: number;
  duplicates: number;
  filtered: number;
}

export interface Source {
  id: string;
  company: string;
  provider: string;
  careers_url: string;
  board_id: string | null;
  enabled: boolean;
  notes: string | null;
  last_scanned_at: string | null;
  last_error: string | null;
  matched_count: number;
  ashby_embed: boolean;
  last_result: ScanCounts | null;
  board_url: string | null;
}

/** A posting the filters rejected. Every text field is untrusted board data. */
export interface FilteredPosting {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
  reason_code: string;
  reason_detail: string | null;
  created_at: string;
  job_id: string | null;
}

export interface SourcesData {
  sources: Source[];
  filtered_audit: FilteredPosting[];
}

export interface SourceInput {
  company: string;
  provider: string;
  careers_url: string;
  board_id?: string;
  enabled?: boolean;
  notes?: string;
  ashby_embed?: boolean;
}

export interface ScanOutcome {
  sources_scanned: number;
  items_fetched: number;
  items_ingested: number;
  items_filtered: number;
  items_errored: number;
  results: { source_id: string; company: string; counts: ScanCounts; error: string | null }[];
}

export interface SearchPreset {
  id: string;
  label: string;
  query: string;
}

const send = <T>(path: string, method: string, body?: unknown) =>
  request<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

const sourcePath = (id: string) => `/api/sources/${encodeURIComponent(id)}`;
const presetPath = (id: string) => `/api/search-presets/${encodeURIComponent(id)}`;

// Under `queryKeys.sources`, so invalidating that also refreshes these. The
// shape differs from the shared client's, so the key must differ too.
const managerKey = [...queryKeys.sources, 'manager'] as const;
const presetsKey = ['search-presets'] as const;
const scanKey = ['sources-scan'] as const;

export function useSources() {
  return useQuery({ queryKey: managerKey, queryFn: () => request<SourcesData>('/api/sources') });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.sources });
    void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    void qc.invalidateQueries({ queryKey: queryKeys.today });
  };
}

export function useCreateSource() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: SourceInput) => send<Source>('/api/sources', 'POST', input),
    onSuccess: refresh,
  });
}

export function useUpdateSource() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<SourceInput> }) =>
      send<Source>(sourcePath(id), 'PATCH', patch),
    onSuccess: refresh,
  });
}

export function useDeleteSource() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => send<{ jobs_kept: number }>(sourcePath(id), 'DELETE'),
    onSuccess: refresh,
  });
}

/** Scans one source, or with `null` every enabled one. */
export function useScan() {
  const refresh = useRefresh();
  return useMutation({
    mutationKey: scanKey,
    mutationFn: (sourceId: string | null) =>
      send<ScanOutcome>('/api/sources/scan', 'POST', sourceId ? { source_id: sourceId } : {}),
    // A failed scan is recorded on the source too.
    onSettled: refresh,
  });
}

/** Scans still running, including ones started before leaving this screen. */
export function useRunningScans(): (string | null)[] {
  return useMutationState({
    filters: { mutationKey: scanKey, status: 'pending' },
    select: (mutation) => (mutation.state.variables ?? null) as string | null,
  });
}

export function useAddFiltered() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) =>
      send<{ job_id: string; created: boolean }>(
        `/api/sources/filtered/${encodeURIComponent(id)}/add`,
        'POST',
      ),
    onSuccess: refresh,
  });
}

export function useSearchPresets() {
  return useQuery({
    queryKey: presetsKey,
    queryFn: () => request<{ presets: SearchPreset[] }>('/api/search-presets'),
  });
}

export function usePresetMutations() {
  const qc = useQueryClient();
  const onSettled = () => void qc.invalidateQueries({ queryKey: presetsKey });
  return {
    save: useMutation({
      mutationFn: ({ id, label, query }: { id?: string; label: string; query: string }) =>
        send<SearchPreset>(id ? presetPath(id) : '/api/search-presets', id ? 'PATCH' : 'POST', {
          label,
          query,
        }),
      onSettled,
    }),
    addMany: useMutation({
      mutationFn: async (presets: { label: string; query: string }[]) => {
        // One at a time keeps their order.
        for (const preset of presets) await send('/api/search-presets', 'POST', preset);
      },
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (id: string) => send(presetPath(id), 'DELETE'),
      onSettled,
    }),
  };
}
