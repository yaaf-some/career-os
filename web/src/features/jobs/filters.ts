/**
 * The job list's state as it lives in the URL (and in saved views), plus the
 * filtering and sorting over every loaded job. Everything read from a URL or a
 * saved view goes through `parseJobsSearch`.
 */
import type { JobSummary, PipelineStage } from '@/api/types';
import { STAGES } from '@/lib/stages';

export const STATUS_FILTERS = ['waiting', 'pipeline', 'skipped'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const WORKPLACES = ['remote', 'hybrid', 'onsite', 'unknown'] as const;
export type Workplace = (typeof WORKPLACES)[number];

export const SORTS = ['score', 'newest', 'company', 'followup'] as const;
export type JobSort = (typeof SORTS)[number];

export const SORT_LABELS: Record<JobSort, string> = {
  score: 'Best fit',
  newest: 'Newest',
  company: 'Company',
  followup: 'Follow-up date',
};

export const WORKPLACE_LABELS: Record<Workplace, string> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
  unknown: 'Not stated',
};

const SOURCE_LABELS: Record<string, string> = {
  ats_board: 'Job boards',
  manual: 'Added by you',
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source.replace(/_/g, ' ');
}

export interface JobsSearch {
  view?: 'pipeline';
  q?: string;
  status?: StatusFilter;
  stage?: PipelineStage;
  source?: string;
  min?: number;
  max?: number;
  remote?: Workplace;
  loc?: string;
  tags?: string[];
  sort?: Exclude<JobSort, 'score'>;
  archived?: true;
}

function text(v: unknown): string | undefined {
  const s = typeof v === 'number' ? String(v) : v;
  return typeof s === 'string' && s !== '' ? s.slice(0, 200) : undefined;
}

function score(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : undefined;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  return allowed.find((a) => a === v);
}

/** Keeps only known, well-formed values. Defaults are left out. */
export function parseJobsSearch(raw: Record<string, unknown>): JobsSearch {
  const tags = (Array.isArray(raw.tags) ? raw.tags : [raw.tags])
    .map(text)
    .filter((t): t is string => t !== undefined)
    .slice(0, 30);
  const sort = oneOf(raw.sort, SORTS);
  const out: JobsSearch = {
    view: raw.view === 'pipeline' ? 'pipeline' : undefined,
    q: text(raw.q),
    status: oneOf(raw.status, STATUS_FILTERS),
    stage: oneOf(
      raw.stage,
      STAGES.map((s) => s.id),
    ),
    source: text(raw.source),
    min: score(raw.min),
    max: score(raw.max),
    remote: oneOf(raw.remote, WORKPLACES),
    loc: text(raw.loc),
    tags: tags.length ? tags : undefined,
    sort: sort === 'score' ? undefined : sort,
    archived: raw.archived === true || raw.archived === 'true' ? true : undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as JobsSearch;
}

/** The same string for two searches that show the same thing. */
export function searchKey(search: JobsSearch): string {
  const clean = parseJobsSearch({ ...search });
  if (clean.tags) clean.tags = [...clean.tags].sort();
  return JSON.stringify(
    Object.entries(clean).sort(([a], [b]) => a.localeCompare(b)),
  );
}

/** Filters chosen in the filter sheet (search, status tile and sort show themselves). */
export const SHEET_FILTERS = [
  'stage',
  'source',
  'min',
  'max',
  'remote',
  'loc',
  'tags',
  'archived',
] as const;

export function workplaceOf(job: JobSummary): Workplace {
  const stated = oneOf(job.remotePolicy.toLowerCase(), WORKPLACES);
  if (stated && stated !== 'unknown') return stated;
  return /\bremote\b/i.test(job.location) ? 'remote' : 'unknown';
}

export function matchesStatus(job: JobSummary, status: StatusFilter | undefined): boolean {
  if (status === 'waiting') return job.triageStatus === 'pending' && !job.inPipeline;
  if (status === 'pipeline') return job.inPipeline;
  if (status === 'skipped') {
    return (job.triageStatus === 'skipped' || job.triageStatus === 'rejected') && !job.inPipeline;
  }
  return true;
}

/** Every filter except the status tiles, which count the result of this one. */
export function matchesFilters(job: JobSummary, search: JobsSearch): boolean {
  const { q, stage, source, min, max, remote, loc, tags } = search;
  if (q) {
    const haystack = `${job.title} ${job.company} ${job.location} ${job.tags.join(' ')}`.toLowerCase();
    if (!q.toLowerCase().split(/\s+/).every((term) => haystack.includes(term))) return false;
  }
  if (stage && !(job.inPipeline && job.stage === stage)) return false;
  if (source && job.source !== source) return false;
  if (min !== undefined && (job.matchScore === null || job.matchScore < min)) return false;
  if (max !== undefined && (job.matchScore === null || job.matchScore > max)) return false;
  if (remote && workplaceOf(job) !== remote) return false;
  if (loc && !job.location.toLowerCase().includes(loc.trim().toLowerCase())) return false;
  if (tags) {
    const own = new Set(job.tags.map((t) => t.toLowerCase()));
    if (!tags.every((t) => own.has(t.toLowerCase()))) return false;
  }
  return true;
}

function byScore(a: JobSummary, b: JobSummary): number {
  return (
    (b.matchScore ?? -1) - (a.matchScore ?? -1) ||
    b.discoveredAt.localeCompare(a.discoveredAt) ||
    a.id.localeCompare(b.id)
  );
}

const COMPARE: Record<JobSort, (a: JobSummary, b: JobSummary) => number> = {
  score: byScore,
  newest: (a, b) => b.discoveredAt.localeCompare(a.discoveredAt) || byScore(a, b),
  company: (a, b) =>
    a.company.localeCompare(b.company, undefined, { sensitivity: 'base' }) ||
    a.title.localeCompare(b.title) ||
    a.id.localeCompare(b.id),
  // Soonest first; jobs without a follow-up go last.
  followup: (a, b) =>
    (a.nextFollowUpAt ?? '￿').localeCompare(b.nextFollowUpAt ?? '￿') || byScore(a, b),
};

export function sortJobs(jobs: readonly JobSummary[], sort: JobSort = 'score'): JobSummary[] {
  return [...jobs].sort(COMPARE[sort]);
}
