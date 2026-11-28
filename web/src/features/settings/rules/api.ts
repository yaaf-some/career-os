/** Scoring and search rules: types, calls and hooks for this folder. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/api/core';
import { queryKeys } from '@/api/queries';

export type RuleKind = 'targeting' | 'skills';

export interface ScoringWeights {
  role_stack: number;
  level_reachability: number;
  vibe_culture: number;
  logistics_comp: number;
}

/** `targeting.yml`. Settings the form does not edit are sent back unchanged. */
export interface Targeting {
  schema_version: number | null;
  status: string | null;
  updated_at: string | null;
  use_in: string[];
  candidate: {
    years_of_experience: number | null;
    authorized_in: string[];
    needs_sponsorship: boolean | null;
    home_location: string | null;
    timezone: string | null;
  };
  roles: {
    primary: string[];
    secondary: string[];
    level_band: { label: string | null; min_yoe: number | null; max_yoe: number | null };
  };
  compensation: {
    currency: string | null;
    target_range: string | null;
    minimum: number | null;
    status: string | null;
  };
  location_policy: {
    remote_us: boolean | null;
    metro_hybrid_or_onsite: string[];
    strict_5day_nonlocal_onsite: boolean | null;
    max_commute_minutes: number | null;
  };
  scoring_weights: ScoringWeights;
  scanner_filters: {
    max_yoe: number | null;
    max_posting_age_days: number | null;
    strict_location: boolean | null;
    target_title_keywords: string[];
    excluded_seniority: string[];
    excluded_domains: string[];
  };
  hard_dealbreakers: string[];
  positive_boosts: string[];
  tbd_topics: string[];
}

export interface SkillGroup {
  name: string;
  skills: string[];
}

export interface Skills {
  status: string | null;
  updated_at: string | null;
  use_in: string[];
  strong_production: SkillGroup[];
  working_hands_on: SkillGroup[];
  active_learning_wip: string[];
  not_my_lane: string[];
}

export interface RuleStatus {
  source: 'app' | 'files' | 'none';
  updatedAt: string | null;
  fileFound: boolean;
  problem: string | null;
}

export interface ScannerDefaults {
  maxYoe: number;
  maxPostingAgeDays: number;
  strictLocation: boolean;
  remoteUs: boolean;
  targetTitleKeywords: string[];
  excludedSeniority: string[];
  excludedDomains: string[];
  metroAreas: string[];
}

export interface RulesResponse {
  targeting: { status: RuleStatus; rules: Targeting };
  skills: { status: RuleStatus; rules: Skills };
  scannerDefaults: ScannerDefaults;
  defaultWeights: ScoringWeights;
}

export interface FileImport {
  found: boolean;
  error: string | null;
  issues: { level: 'lost' | 'changed'; path: string; message: string }[];
  invalid: string[];
}

export interface ImportPreview {
  targeting: { file: FileImport; rules: Targeting | null };
  skills: { file: FileImport; rules: Skills | null };
}

export interface RuleRevision {
  id: string;
  createdAt: string;
  summary: string;
  current: boolean;
}

export interface RescoreImpact {
  awaitingReview: number;
  aiSkipped: number;
  userSkipped: number;
  waiting: number;
}

export const rulesApi = {
  get: () => request<RulesResponse>('/api/rules'),
  save: (kind: RuleKind, rules: Targeting | Skills) =>
    request<RulesResponse>(`/api/rules/${kind}`, { method: 'PUT', body: JSON.stringify(rules) }),
  revert: (kind: RuleKind) =>
    request<RulesResponse>(`/api/rules/${kind}/saved`, { method: 'DELETE' }),
  revisions: (kind: RuleKind) => request<RuleRevision[]>(`/api/rules/${kind}/revisions`),
  restore: (kind: RuleKind, id: string) =>
    request<RulesResponse>(`/api/rules/${kind}/revisions/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    }),
  previewImport: () => request<ImportPreview>('/api/rules/import'),
  importFiles: (kinds: RuleKind[]) =>
    request<RulesResponse>('/api/rules/import', {
      method: 'POST',
      body: JSON.stringify({ kinds }),
    }),
  yaml: (kind: RuleKind) =>
    request<{ filename: string; yaml: string }>(`/api/rules/${kind}/yaml`),
  rescoreImpact: () => request<RescoreImpact>('/api/rules/rescore-impact'),
  scoreBatch: (limit: number) =>
    request<{ scored: number }>('/api/ai/score-pending', {
      method: 'POST',
      body: JSON.stringify({ limit }),
    }),
};

export const rulesKeys = {
  rules: ['rules'] as const,
  revisions: (kind: RuleKind) => ['rules', 'revisions', kind] as const,
  impact: ['rules', 'rescore-impact'] as const,
};

export function useRulesQuery() {
  return useQuery({ queryKey: rulesKeys.rules, queryFn: rulesApi.get, retry: false });
}

export function useRescoreImpactQuery() {
  return useQuery({
    queryKey: rulesKeys.impact,
    queryFn: rulesApi.rescoreImpact,
    retry: false,
    // Triage verdicts and scoring happen elsewhere; count again on every visit.
    refetchOnMount: 'always',
  });
}

export function useRevisionsQuery(kind: RuleKind, enabled: boolean) {
  return useQuery({
    queryKey: rulesKeys.revisions(kind),
    queryFn: () => rulesApi.revisions(kind),
    enabled,
  });
}

/** Any change to the rules: show the new ones and refresh what depends on them. */
export function useRulesMutation<T>(mutationFn: (input: T) => Promise<RulesResponse>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      qc.setQueryData(rulesKeys.rules, data);
      void qc.invalidateQueries({ queryKey: ['rules', 'revisions'] });
      void qc.invalidateQueries({ queryKey: queryKeys.profileStatus });
    },
  });
}

export function useScoreBatchMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => rulesApi.scoreBatch(10),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: rulesKeys.impact });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
    },
  });
}
