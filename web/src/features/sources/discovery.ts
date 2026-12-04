import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';
import { queryKeys } from '@/api/queries';

export type SuggestionKind = 'job' | 'board' | 'query';

export interface DiscoveryCredit {
  label: string;
  url: string;
}

export interface DiscoveryQuote {
  field: string;
  quote: string;
}

export interface JobProposal {
  url: string;
  company: string;
  title: string;
  location: string | null;
  workplace_type: string | null;
  posted_at: string | null;
  guard_flags_json: string | null;
}

export interface BoardProposal {
  company: string;
  provider: string;
  board_name: string;
  careers_url: string;
  postings: number;
  matches: number;
}

export interface QueryProposal {
  query_id: string;
  source: string;
  text: string;
}

export interface SuggestionView {
  id: string;
  kind: SuggestionKind;
  source: string;
  credit: DiscoveryCredit | null;
  job: JobProposal | null;
  has_description: boolean;
  board: BoardProposal | null;
  query: QueryProposal | null;
  quotes: DiscoveryQuote[];
  reason: string | null;
  possible_duplicate_job_id: string | null;
  created_at: string;
}

export interface DiscoverySourceCounts {
  requests: number;
  rows: number;
  new: number;
  duplicate: number;
  filtered: number;
  model_calls: number;
  model_seconds: number;
  suggestions: number;
}

export interface DiscoveryRunRecord {
  id: string;
  status: string;
  stop_reason: string | null;
  counts: Record<string, DiscoverySourceCounts>;
  started_at: string;
  ended_at: string | null;
}

export interface DiscoverySourceState {
  source: string;
  last_success_at: string | null;
  last_error: string | null;
  backoff_until: string | null;
  off_reason: string | null;
}

export interface DiscoveryResponse {
  suggestions: SuggestionView[];
  last_run: DiscoveryRunRecord | null;
  sources: DiscoverySourceState[];
}

export interface SuggestionDecision {
  id: string;
  status: string;
  job_id: string | null;
  source_id: string | null;
}

export const discoveryKeys = {
  all: ['discovery'] as const,
};

export function useDiscoveryQuery() {
  return useQuery({
    queryKey: discoveryKeys.all,
    queryFn: () => request<DiscoveryResponse>('/api/discovery'),
  });
}

export function useDecideSuggestionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      request<SuggestionDecision>(
        `/api/discovery/suggestions/${encodeURIComponent(id)}/${decision}`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: discoveryKeys.all });
      void qc.invalidateQueries({ queryKey: queryKeys.sources });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
    },
  });
}
