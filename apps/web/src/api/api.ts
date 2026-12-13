import { useQuery } from '@tanstack/react-query';
import type { InferResponseType } from 'hono/client';
import {
  DEMO_EXTRACTION,
  DEMO_FACTS,
  DEMO_JOBS,
  DEMO_POLICY,
  DEMO_SOURCES,
  DEMO_TODAY,
  DEMO_TRACKER,
  DEMO_USAGE,
  demoFit,
  demoJob,
  demoPrep,
  demoWeek,
} from './demo';
import { ApiError, request } from './request';
import { json, rpc } from './rpc';

/** Application stages, as the Worker stores them. */
export type Stage = 'shortlisted' | 'applied' | 'recruiter' | 'interviewing' | 'offer' | 'closed';

/** A job still waiting for a decision. */
export interface Opening {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
  matchScore: number | null;
  createdAt: string;
}

export interface FollowUp {
  jobId: string;
  company: string;
  title: string;
  dueAt: string;
  stage: Stage;
  overdue: boolean;
}

/** `GET /api/today`. */
export interface Today {
  date: string;
  followUpsDue: FollowUp[];
  /** The best five openings. */
  openings: Opening[];
  /** How many openings are waiting for a decision in all. */
  openingsTotal: number;
}

/** Where a job stands on its own: still to decide, passed on, or picked. */
export type TriageStatus = 'pending_scoring' | 'pending_triage' | 'shortlisted' | 'skipped' | 'blacklisted';

/** One row of `GET /api/jobs`: a job, with its application's stage once it has one. */
export interface Job {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
  workplaceType: string | null;
  source: string;
  triageStatus: TriageStatus;
  matchScore: number | null;
  createdAt: string;
  postedAt: string | null;
  archivedAt: string | null;
  stage: Stage | null;
  nextFollowUpAt: string | null;
}

/** `GET /api/jobs`. */
export interface JobList {
  jobs: Job[];
  total: number;
}

/** One job as `GET /api/jobs/:id` and `POST /api/jobs` return it: with its posting text, without the stage. */
export type JobRecord = Omit<Job, 'stage' | 'nextFollowUpAt'> & { description: string | null };

/** `GET /api/jobs/:id`. */
export interface JobDetail {
  job: JobRecord;
  application: {
    stage: Stage;
    appliedAt: string | null;
    nextFollowUpAt: string | null;
    notes: string | null;
  } | null;
}

export type Coverage = 'covered' | 'stretch' | 'missing' | 'unknown';

/** One stated requirement: the posting's own words and how well your facts cover it. */
export interface StripItem {
  skill: string;
  level: 'must' | 'nice';
  /** Verbatim from the posting: external data, shown as text only. */
  quote: string;
  tags: string[];
  /** `unknown`: the label names no skill the app knows, so it is not scored. */
  coverage: Coverage;
}

export type FitRule =
  | 'clearance'
  | 'location'
  | 'dealbreakers'
  | 'level_title'
  | 'level_years'
  | 'degree'
  | 'pay';

/** `GET /api/jobs/:id/fit`: the newest fit result and the strip. */
export interface JobFit {
  profileLoaded: boolean;
  /** The gate you overruled ("the filter was wrong") for this job, or null. */
  overriddenRule?: FitRule | null;
  fit: {
    verdict: 'drop' | 'score';
    /** 0 to 100, null when dropped. */
    score: number | null;
    primaryRule: FitRule | null;
    matchedRules: FitRule[];
    gaps: string[];
    flags: string[];
    createdAt: string;
  } | null;
  strip: StripItem[];
}

/** `POST /api/jobs`: what to add. Only the link is required. */
/** Add a job: a link, the posting's text, or its role and company (the Worker needs one of the three). */
export interface NewJob {
  url?: string;
  title?: string;
  company?: string;
  location?: string;
  description?: string;
  /** Where it was found (`linkedin`, `indeed`), for its tag. */
  via?: string;
  /** The owner saw the close match and says this is a different job. */
  addAnyway?: boolean;
}

/** How the Worker knew a job was already there: the same link, the same board posting, the same role and place, or close. */
export type MatchHow = 'link' | 'ats' | 'title' | 'similar';

/**
 * `POST /api/jobs`: the new job (201), the one already there (`duplicate`), or, when a job close
 * to it is there, no job and the `similar` match to ask about.
 */
export interface AddedJob {
  job: JobRecord | null;
  duplicate: boolean;
  descriptionResult: 'saved' | 'kept_existing' | null;
  match?: { how: MatchHow; score?: number; job: JobRecord | null };
  /** It was on a job board the scanners read, and saved from there. */
  foundOn?: { provider: string; company: string; url: string; text: boolean } | null;
  /** Its reading and match started at once. */
  reading?: boolean;
}

export type TriageAction = 'shortlist' | 'skip' | 'blacklist' | 'restore';

/** `PATCH /api/tracker`: change one application. `null` clears the follow-up. */
export interface ApplicationChange {
  jobId: string;
  stage?: Stage;
  nextFollowUpAt?: string | null;
  notes?: string;
}

export interface Application {
  applicationId: string;
  jobId: string;
  company: string;
  title: string;
  stage: Stage;
  matchScore: number | null;
  lastActivityAt: string;
  nextFollowUpAt: string | null;
  notes: string;
}

/** `GET /api/tracker`. */
export interface Tracker {
  entries: Application[];
}

/** A job board the owner has added (`GET /api/sources`), in the Worker's own shape. */
export interface Source {
  id: string;
  company: string;
  provider: string;
  careers_url: string;
  enabled: boolean;
  last_scanned_at: string | null;
  last_error: string | null;
  matched_count: number;
}

/** `GET /api/sources`. */
export interface SourceList {
  sources: Source[];
  filtered_audit: unknown[];
}

/** One provider's switch and terms (`GET /api/sources/policy`). Read-only in the app. */
export interface ProviderPolicy {
  provider: string;
  enabled: boolean;
  terms_status: 'read' | 'unclear' | 'forbidden';
}

/** `GET /api/sources/policy`. */
export interface Policy {
  policies: ProviderPolicy[];
}

/** `POST /api/sources/scan`: how many scans were queued. They run on the next 15-minute ticks. */
export interface ScanResult {
  queued: number;
  status: 'queued';
}

export type ExtractionStop =
  | 'budget'
  | 'kill_switch'
  | 'no_ai_binding'
  | 'model_unavailable'
  | 'allowance_used_up'
  | 'backoff';

/** `POST /api/extract/run`: what one batch did. */
export interface ExtractionSummary {
  processed: number;
  signalRows: number;
  aiCalls: number;
  requirementsKept: number;
  droppedMalformed: number;
  droppedUnsupported: number;
  failed: number;
  stoppedFor: ExtractionStop | null;
  /** Postings kept from the model by the posting guard (docs/trust.md §2). */
  guarded?: number;
  /** Postings whose title your filters already drop: no model call spent on them. */
  prefiltered?: number;
  /** The scoring run that follows each extraction. */
  scoring?: { scored: number; dropped: number; stoppedFor: 'no_config' | 'no_facts' | null };
}

/** Mirrors `worker/src/usage/costs.ts`. Amounts are micro-dollars (1,000,000 = $1). */
export interface ExtractionCost {
  from: string;
  to: string;
  calls: number;
  refused: number;
  unreported: number;
  neurons: number;
  outcomes: number;
  shadowMicroUsd: number;
  perOutcomeMicroUsd: number | null;
}

/** `GET /api/usage`: today's counts. `value` is null where the Worker does not count the metric yet. */
export interface Usage {
  day: string;
  /** `source`: the whole account's analytics, or only this Worker's own count. */
  freePlan: {
    key: string;
    label: string;
    limit: number;
    value: number | null;
    source?: 'account' | 'worker' | null;
  }[];
  /** The allowances at 80% or more today; while any is listed, the background scans wait. */
  pausedFor?: string[];
  boards: { provider: string; requests: number; dailyCap: number | null }[];
  scans: { rowsWritten: number };
  ai: { calls: number; tokens: number; refused?: number };
  /** The last 7 days of extraction priced at Cloudflare's list price; nothing is charged on the free plan. */
  costs?: { neuronMicroUsd: number; freeNeuronsPerDay: number; extraction: ExtractionCost };
}

/**
 * `GET /api/week?since=`: what was decided and sent since the start of the owner's week. Read from
 * the Worker's own route (`rpc.ts`), so the demo data below must match it to compile. `sent` is
 * newest first; title and company are the posting's text: shown as text only.
 */
export type Week = InferResponseType<typeof rpc.week.$get>;

/** A fact's kind, as the Worker stores it. `wip` is shown as "In progress". */
export type FactKind = 'production' | 'project' | 'lab' | 'wip';

/** One current fact (`GET /api/facts`): the statement is the owner's text, shown as text only. */
export interface Fact {
  id: string;
  statement: string;
  kind: FactKind;
  status: 'verified' | 'draft' | 'wip' | 'tbd';
  sourceRef: string | null;
  allowedUses: string[];
  /** The skill tags the scorer computes for it, sorted. Empty: no skill the app knows. */
  tags: string[];
}

/** `GET /api/facts`: the current, unretired facts, with the counts the You sheet shows. */
export interface FactList {
  facts: Fact[];
  total: number;
  counts: Record<FactKind, number>;
  /** Facts with no tag: they do not count toward a match. */
  untagged: number;
}

/** `POST /api/facts/:id/retire`: the fact's new version, which is retired. */
export interface RetiredFact {
  id: string;
  version: number;
  retired: true;
}

/** A template family. `default` is used for every job whose family has no template of its own. */
export type TemplateFamily = 'default' | 'platform' | 'customer_facing';

/** One current template (`GET /api/tailor/templates`). Its text is the owner's words: shown as text only. */
export interface Template {
  id: string;
  family: TemplateFamily;
  version: number;
  text: string;
  createdAt: string;
}

/** `GET /api/tailor/templates`: the current version of each family that has one. */
export interface TemplateList {
  templates: Template[];
}

/** `PUT /api/tailor/templates` answers with the version it appended. */
export interface TemplateSaved {
  id: string;
  family: TemplateFamily;
  version: number;
}

/** The owner's tailoring settings (`GET`/`PUT /api/tailor/settings`, the whole object each time). */
export interface TailorSettings {
  bannedPhrases: string[];
  baselineFactIds: string[];
  maxBullets: number;
}

/** The settings as the Worker has them when nothing is saved yet (docs/runbooks/tailoring.md). */
export const DEFAULT_SETTINGS: TailorSettings = { bannedPhrases: [], baselineFactIds: [], maxBullets: 4 };

/** A requirement a draft points at: the posting's skill and level, and its quote (posting text: data). */
export interface DraftRequirement {
  skill: string;
  level: 'must' | 'nice';
  quote: string;
}

/** One bullet: a fact's statement, copied byte for byte. `answers` is null for an owner baseline bullet. */
export interface DraftBullet {
  factId: string;
  versionId: string;
  statement: string;
  answers: DraftRequirement | null;
}

export interface DraftGap extends DraftRequirement {
  reason: 'missing' | 'unknown' | 'no_citable_fact';
  /** Why each supporting fact could not be cited ("fact id: reason"). */
  reasons: string[];
}

/** A cover note (`GET` and `POST /api/jobs/:id/draft`, and its approval). */
export interface Draft {
  id: string;
  jobId: string;
  kind: 'cover';
  status: 'draft' | 'approved' | 'frozen';
  text: string;
  templateId: string;
  templateVersion: number;
  templateFamily: TemplateFamily;
  bullets: DraftBullet[];
  near: DraftRequirement[];
  gaps: DraftGap[];
  unused: unknown[];
  createdAt: string;
  approvedAt: string | null;
  frozenAt: string | null;
}

/** One fact to talk about: the owner's own statement, copied byte for byte. */
export interface PrepFact {
  factId: string;
  versionId: string;
  statement: string;
}

/** One requirement in the interview prep (ADR-028). `quote` is posting text: shown as text only. */
export interface PrepItem extends DraftRequirement {
  state: 'talk' | 'near' | 'prepare';
  why: 'missing' | 'unknown' | 'unverified' | null;
  facts: PrepFact[];
}

/** `GET /api/jobs/:id/prep`. */
export interface Prep {
  company: string;
  title: string;
  items: PrepItem[];
  counts: { talk: number; near: number; prepare: number };
}

/** One section of the owner's CV (ADR-027): its key, the facts that may go in it in order, and its limit. */
export interface CvSection {
  key: string;
  factIds: string[];
  maxBullets: number;
}

/** `GET`/`PUT /api/tailor/cv/settings`: the whole list of sections each time. */
export interface CvSettings {
  sections: CvSection[];
}

/** A covered requirement that got no bullet on the CV, and why. */
export interface CvUnused extends DraftRequirement {
  reason: 'not_in_cv' | 'fact_already_cited' | 'over_limit';
}

/** A tailored CV (`GET` and `POST /api/jobs/:id/cv`, and its approval). Shown as text only. */
export interface Cv {
  id: string;
  jobId: string;
  kind: 'cv';
  status: 'draft' | 'approved' | 'frozen';
  text: string;
  templateId: string;
  templateVersion: number;
  templateFamily: TemplateFamily;
  sections: { key: string; bullets: DraftBullet[] }[];
  near: DraftRequirement[];
  gaps: DraftGap[];
  unused: CvUnused[];
  createdAt: string;
  approvedAt: string | null;
  frozenAt: string | null;
}

/** The owner's own words for one note, typed for each job. */
export interface DraftInput {
  whyCompany: string;
  closing: string;
}

/** Demo builds (`VITE_DEMO_MODE=true`) answer from fixed data; a live build never does, even on failure. */
const demo = () => import.meta.env.VITE_DEMO_MODE === 'true';

/** The calls the app makes. Tests replace these with `vi.spyOn`. */
export const api = {
  today: (): Promise<Today> => (demo() ? Promise.resolve(DEMO_TODAY) : request<Today>('/api/today')),
  version: (): Promise<{ commit: string; environment: string }> =>
    demo()
      ? Promise.resolve({ commit: 'demo', environment: 'demo' })
      : request<{ commit: string; environment: string }>('/api/version'),
  tracker: (): Promise<Tracker> =>
    demo() ? Promise.resolve(DEMO_TRACKER) : request<Tracker>('/api/tracker'),
  /** Every job in one read (the Worker allows up to 500 a page). */
  jobs: (): Promise<JobList> =>
    demo() ? Promise.resolve(DEMO_JOBS) : request<JobList>('/api/jobs?limit=500'),
  job: (id: string): Promise<JobDetail> =>
    demo() ? Promise.resolve(demoJob(id)) : request<JobDetail>(`/api/jobs/${encodeURIComponent(id)}`),
  fit: (id: string): Promise<JobFit> =>
    demo() ? Promise.resolve(demoFit(id)) : request<JobFit>(`/api/jobs/${encodeURIComponent(id)}/fit`),
  /** "The filter was wrong": score this job with its gates off. */
  unfilter: (id: string): Promise<{ unfiltered: boolean }> =>
    demo()
      ? Promise.resolve({ unfiltered: true })
      : request(`/api/jobs/${encodeURIComponent(id)}/unfilter`, { method: 'POST', body: '{}' }),
  /** Undo it: the gates apply again. */
  refilter: (id: string): Promise<{ unfiltered: boolean }> =>
    demo()
      ? Promise.resolve({ unfiltered: false })
      : request(`/api/jobs/${encodeURIComponent(id)}/unfilter`, { method: 'DELETE' }),

  // Writes. A demo build changes nothing and answers as if it had.
  triage: (id: string, action: TriageAction): Promise<{ status: string }> =>
    demo()
      ? Promise.resolve({ status: action })
      : request(`/api/triage/${encodeURIComponent(id)}`, {
          method: 'POST',
          body: JSON.stringify({ action }),
        }),
  /** Take a job off the list. The row stays in D1, so `unremoveJob` brings it back. */
  removeJob: (id: string): Promise<{ removed: boolean }> =>
    demo()
      ? Promise.resolve({ removed: true })
      : request(`/api/jobs/${encodeURIComponent(id)}/remove`, { method: 'POST', body: '{}' }),
  unremoveJob: (id: string): Promise<{ removed: boolean }> =>
    demo()
      ? Promise.resolve({ removed: false })
      : request(`/api/jobs/${encodeURIComponent(id)}/unremove`, { method: 'POST', body: '{}' }),
  updateApplication: (change: ApplicationChange): Promise<Tracker> =>
    demo()
      ? Promise.resolve(DEMO_TRACKER)
      : request<Tracker>('/api/tracker', { method: 'PATCH', body: JSON.stringify(change) }),
  addJob: (job: NewJob): Promise<AddedJob> =>
    demo()
      ? Promise.resolve({
          job: {
            ...demoJob('d-new').job,
            ...(job.title ? { title: job.title } : {}),
            ...(job.company ? { company: job.company } : {}),
          },
          duplicate: false,
          descriptionResult: job.description ? 'saved' : null,
          reading: Boolean(job.description),
        })
      : request<AddedJob>('/api/jobs', { method: 'POST', body: JSON.stringify(job) }),

  // You: controls. Every call goes through request(), so the client header is always sent.
  sources: (): Promise<SourceList> =>
    demo() ? Promise.resolve(DEMO_SOURCES) : request<SourceList>('/api/sources'),
  policy: (): Promise<Policy> =>
    demo() ? Promise.resolve(DEMO_POLICY) : request<Policy>('/api/sources/policy'),
  usage: (): Promise<Usage> => (demo() ? Promise.resolve(DEMO_USAGE) : request<Usage>('/api/usage')),
  week: (since: string): Promise<Week> =>
    demo() ? Promise.resolve(demoWeek(since)) : json(rpc.week.$get({ query: { since } })),
  setSourceEnabled: (id: string, enabled: boolean): Promise<Source> =>
    demo()
      ? Promise.resolve({
          ...(DEMO_SOURCES.sources.find((s) => s.id === id) ?? DEMO_SOURCES.sources[0]),
          enabled,
        })
      : request<Source>(`/api/sources/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled }),
        }),
  /** "Scan now": queues the scans; they run on the next ticks. A demo build queues nothing. */
  scanNow: (): Promise<ScanResult> =>
    demo()
      ? Promise.resolve({ queued: 0, status: 'queued' })
      : request<ScanResult>('/api/sources/scan', { method: 'POST', body: '{}' }),
  runExtraction: (): Promise<ExtractionSummary> =>
    demo()
      ? Promise.resolve({ ...DEMO_EXTRACTION })
      : request<ExtractionSummary>('/api/extract/run', { method: 'POST', body: '{}' }),

  /** Your facts: the current, unretired bank. */
  facts: (): Promise<FactList> => (demo() ? Promise.resolve(DEMO_FACTS) : request<FactList>('/api/facts')),
  /** Retire one fact with a reason. A demo build changes nothing and answers as if it had. */
  retireFact: (id: string, reason: string): Promise<RetiredFact> =>
    demo()
      ? Promise.resolve({ id, version: 2, retired: true })
      : request<RetiredFact>(`/api/facts/${encodeURIComponent(id)}/retire`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        }),

  /** Tailoring: the templates. A demo build has none, so the cover note asks for one. */
  templates: (): Promise<TemplateList> =>
    demo() ? Promise.resolve({ templates: [] }) : request<TemplateList>('/api/tailor/templates'),
  /** Appends the next version of one family's template. The Worker parses it first; a refusal is a 400 and nothing is saved. */
  saveTemplate: (family: TemplateFamily, text: string): Promise<TemplateSaved> =>
    demo()
      ? Promise.resolve({ id: 'demo', family, version: 1 })
      : request<TemplateSaved>('/api/tailor/templates', {
          method: 'PUT',
          body: JSON.stringify({ family, text }),
        }),
  /** The owner's settings: banned phrases, the baseline fact ids in order, and the bullet limit. */
  settings: (): Promise<TailorSettings> =>
    demo() ? Promise.resolve(DEFAULT_SETTINGS) : request<TailorSettings>('/api/tailor/settings'),
  /** Saves the whole settings object. A demo build changes nothing and answers as if it had. */
  saveSettings: (settings: TailorSettings): Promise<TailorSettings> =>
    demo()
      ? Promise.resolve(settings)
      : request<TailorSettings>('/api/tailor/settings', { method: 'PUT', body: JSON.stringify(settings) }),
  /** The job's current cover note, or null when none has been written yet (the Worker answers 404). */
  draft: (jobId: string): Promise<Draft | null> =>
    demo()
      ? Promise.resolve(null)
      : request<Draft>(`/api/jobs/${encodeURIComponent(jobId)}/draft`).catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        }),
  /** The interview prep for a job: each requirement with the facts to talk about and what to prepare. */
  prep: (jobId: string): Promise<Prep> =>
    demo() ? Promise.resolve(demoPrep(jobId)) : request<Prep>(`/api/jobs/${encodeURIComponent(jobId)}/prep`),
  /** Writes a cover note from the owner's two paragraphs. A new note replaces the job's unsent one. */
  composeDraft: (jobId: string, input: DraftInput): Promise<Draft> =>
    demo()
      ? Promise.reject(
          new ApiError(
            'no default template yet; add one with PUT /api/tailor/templates',
            409,
            'TEMPLATE_MISSING',
          ),
        )
      : request<Draft>(`/api/jobs/${encodeURIComponent(jobId)}/draft`, {
          method: 'POST',
          body: JSON.stringify(input),
        }),
  /** Approves the current note after the Worker re-checks it against D1. */
  approveDraft: (jobId: string): Promise<Draft> =>
    demo()
      ? Promise.reject(new ApiError('there is no cover note for this job yet', 404, 'NO_DRAFT'))
      : request<Draft>(`/api/jobs/${encodeURIComponent(jobId)}/draft/approve`, {
          method: 'POST',
          body: '{}',
        }),

  /** The tailored CV's templates (ADR-027). A demo build has none, so the CV asks for one. */
  cvTemplates: (): Promise<TemplateList> =>
    demo() ? Promise.resolve({ templates: [] }) : request<TemplateList>('/api/tailor/cv/templates'),
  /** Appends the next version of one family's CV template. A refusal is a 400 and nothing is saved. */
  saveCvTemplate: (family: TemplateFamily, text: string): Promise<TemplateSaved> =>
    demo()
      ? Promise.resolve({ id: 'demo', family, version: 1 })
      : request<TemplateSaved>('/api/tailor/cv/templates', {
          method: 'PUT',
          body: JSON.stringify({ family, text }),
        }),
  /** The owner's CV sections. */
  cvSettings: (): Promise<CvSettings> =>
    demo() ? Promise.resolve({ sections: [] }) : request<CvSettings>('/api/tailor/cv/settings'),
  /** Saves the whole list of sections. A demo build changes nothing and answers as if it had. */
  saveCvSettings: (settings: CvSettings): Promise<CvSettings> =>
    demo()
      ? Promise.resolve(settings)
      : request<CvSettings>('/api/tailor/cv/settings', { method: 'PUT', body: JSON.stringify(settings) }),
  /** The job's current CV, or null when none has been written yet. */
  cv: (jobId: string): Promise<Cv | null> =>
    demo()
      ? Promise.resolve(null)
      : request<Cv>(`/api/jobs/${encodeURIComponent(jobId)}/cv`).catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        }),
  /** Writes the job's CV from the CV template and sections. A new CV replaces the job's unsent one. */
  composeCv: (jobId: string): Promise<Cv> =>
    demo()
      ? Promise.reject(
          new ApiError(
            'no default CV template yet; add one with PUT /api/tailor/cv/templates',
            409,
            'TEMPLATE_MISSING',
          ),
        )
      : request<Cv>(`/api/jobs/${encodeURIComponent(jobId)}/cv`, { method: 'POST', body: '{}' }),
  /** Approves the current CV after the Worker re-checks it against D1. */
  approveCv: (jobId: string): Promise<Cv> =>
    demo()
      ? Promise.reject(new ApiError('there is no CV for this job yet', 404, 'NO_DRAFT'))
      : request<Cv>(`/api/jobs/${encodeURIComponent(jobId)}/cv/approve`, { method: 'POST', body: '{}' }),
};

export const useToday = () => useQuery({ queryKey: ['today'], queryFn: () => api.today() });
export const useSources = () => useQuery({ queryKey: ['sources'], queryFn: () => api.sources() });
export const usePolicy = () => useQuery({ queryKey: ['policy'], queryFn: () => api.policy() });
export const useUsage = () => useQuery({ queryKey: ['usage'], queryFn: () => api.usage() });
export const useFacts = () => useQuery({ queryKey: ['facts'], queryFn: () => api.facts() });
export const useTemplates = () => useQuery({ queryKey: ['templates'], queryFn: () => api.templates() });
export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: () => api.settings() });
export const useDraft = (jobId: string) =>
  useQuery({ queryKey: ['draft', jobId], queryFn: () => api.draft(jobId) });
export const usePrep = (jobId: string) =>
  useQuery({ queryKey: ['prep', jobId], queryFn: () => api.prep(jobId) });
export const useCvTemplates = () =>
  useQuery({ queryKey: ['cv-templates'], queryFn: () => api.cvTemplates() });
export const useCvSettings = () => useQuery({ queryKey: ['cv-settings'], queryFn: () => api.cvSettings() });
export const useCv = (jobId: string) => useQuery({ queryKey: ['cv', jobId], queryFn: () => api.cv(jobId) });
export const useTracker = () => useQuery({ queryKey: ['tracker'], queryFn: () => api.tracker() });
export const useJobs = () => useQuery({ queryKey: ['jobs'], queryFn: () => api.jobs() });
export const useJob = (id: string | null) =>
  useQuery({ queryKey: ['job', id], queryFn: () => api.job(id as string), enabled: id !== null });

export const useFit = (id: string | null) =>
  useQuery({ queryKey: ['fit', id], queryFn: () => api.fit(id as string), enabled: id !== null });

export const useWeek = (since: string) =>
  useQuery({ queryKey: ['week', since], queryFn: () => api.week(since) });

/** Every write changes what Today, the tracker, the board and the week show; refetch them after one. */
export const WRITE_KEYS = [['today'], ['tracker'], ['jobs'], ['week']] as const;
