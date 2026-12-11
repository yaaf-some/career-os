import type {
  Application,
  ExtractionSummary,
  Fact,
  FactList,
  Job,
  JobDetail,
  JobFit,
  JobList,
  Opening,
  Policy,
  Prep,
  Reach,
  SourceList,
  Today,
  Tracker,
  Usage,
  Week,
} from './api';

/** Fixed, fictional data for `VITE_DEMO_MODE=true` builds only (screenshots, WebKit checks). */

const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const opening = (id: string, title: string, company: string, matchScore: number | null): Opening => ({
  id,
  url: `https://jobs.example.com/${id}`,
  company,
  title,
  location: 'Remote',
  matchScore,
  createdAt: at(-1),
});

const application = (jobId: string, title: string, company: string, stage: Application['stage']): Application => ({
  applicationId: `app-${jobId}`,
  jobId,
  company,
  title,
  stage,
  matchScore: 80,
  lastActivityAt: at(-2),
  nextFollowUpAt: null,
  notes: '',
});

export const DEMO_TODAY: Today = {
  date: at(0).slice(0, 10),
  followUpsDue: [
    { jobId: 'd-7', company: 'Sample Systems', title: 'Cloud Support Engineer', dueAt: at(0.2), stage: 'applied', overdue: false },
    { jobId: 'd-8', company: 'Mock Networks', title: 'Site Reliability Engineer', dueAt: at(-1.2), stage: 'applied', overdue: true },
  ],
  openings: [
    opening('d-1', 'Platform Engineer', 'Example Cloud', 91),
    opening('d-2', 'Junior DevOps Engineer', 'Fixture Labs', 84),
    opening('d-3', 'Cloud Engineer', 'Demo Data Co', 77),
    opening('d-4', 'Infrastructure Engineer', 'Placeholder Inc', null),
  ],
  openingsTotal: 4,
};

const job = (o: Opening, triageStatus: Job['triageStatus'], stage: Job['stage'] = null): Job => ({
  ...o,
  workplaceType: null,
  source: 'manual',
  triageStatus,
  postedAt: null,
  archivedAt: null,
  stage,
  nextFollowUpAt: null,
});

export const DEMO_JOBS: JobList = {
  jobs: [
    ...DEMO_TODAY.openings.map((o) => job(o, 'pending_triage')),
    job(opening('d-5', 'Associate SRE', 'Sample Systems', 80), 'shortlisted', 'shortlisted'),
    job(opening('d-6', 'Customer Success Engineer', 'Example Cloud', 80), 'shortlisted', 'shortlisted'),
    job(opening('d-7', 'Cloud Support Engineer', 'Sample Systems', 80), 'shortlisted', 'applied'),
    job(opening('d-8', 'Site Reliability Engineer', 'Mock Networks', 80), 'shortlisted', 'interviewing'),
    job(opening('d-9', 'Solutions Engineer', 'Fixture Labs', 60), 'skipped'),
    job(opening('d-10', 'Senior Staff Architect', 'Demo Data Co', null), 'skipped'),
    job(opening('d-11', 'Cloud Operations Engineer', 'Sample Systems', 61), 'pending_triage'),
    job(opening('d-12', 'Junior SRE', 'Mock Networks', 63), 'pending_triage'),
    job(opening('d-13', 'Solutions Engineer', 'Fixture Labs', 58), 'pending_triage'),
  ],
  total: 13,
};

const DEMO_TEXT =
  'Example Cloud is hiring an engineer to keep its platform running and help product teams ship.\n\n' +
  'You will run Kubernetes clusters, write Terraform, own CI pipelines and take a share of on-call.\n\n' +
  'About two years of experience with a public cloud is expected. This is sample text, not a real posting.';

/** One demo job with sample text; an unknown id gets a placeholder. */
/** A demo strip, quoting the demo posting above; the one filtered demo job says why it was dropped. */
export function demoFit(id: string): JobFit {
  if (id === 'd-10') {
    return {
      profileLoaded: true,
      fit: { verdict: 'drop', score: null, primaryRule: 'level_title', matchedRules: [], gaps: [], flags: [], createdAt: '2026-12-01T00:00:00.000Z' },
      strip: [],
    };
  }
  return {
    profileLoaded: true,
    fit: { verdict: 'score', score: 71, primaryRule: null, matchedRules: [], gaps: ['on-call'], flags: [], createdAt: '2026-12-01T00:00:00.000Z' },
    strip: [
      { skill: 'Kubernetes', level: 'must', quote: 'run Kubernetes clusters', tags: ['kubernetes'], coverage: 'covered' },
      { skill: 'Terraform', level: 'must', quote: 'write Terraform', tags: ['iac', 'terraform'], coverage: 'stretch' },
      { skill: 'CI pipelines', level: 'must', quote: 'own CI pipelines', tags: ['ci-cd'], coverage: 'covered' },
      { skill: 'On-call', level: 'nice', quote: 'take a share of on-call', tags: ['on-call'], coverage: 'missing' },
      { skill: 'Public cloud', level: 'must', quote: 'experience with a public cloud', tags: ['cloud'], coverage: 'covered' },
    ],
  };
}

/** "One skill away" over the demo jobs: one skill opens two, one only raises a match. */
export const DEMO_REACH: Reach = {
  profileLoaded: true,
  floor: 65,
  considered: 12,
  skills: [
    {
      skill: 'on-call',
      coverage: 'missing',
      opens: 2,
      lifts: 3,
      points: 31.5,
      jobs: [
        { id: 'd-11', title: 'Cloud Operations Engineer', company: 'Sample Systems', from: 61, to: 72.5, must: true },
        { id: 'd-12', title: 'Junior SRE', company: 'Mock Networks', from: 63, to: 69, must: false },
        { id: 'd-1', title: 'Platform Engineer', company: 'Example Cloud', from: 91, to: 95, must: false },
      ],
    },
    {
      skill: 'terraform',
      coverage: 'stretch',
      opens: 0,
      lifts: 2,
      points: 7,
      jobs: [
        { id: 'd-3', title: 'Cloud Engineer', company: 'Demo Data Co', from: 77, to: 81, must: true },
        { id: 'd-13', title: 'Solutions Engineer', company: 'Fixture Labs', from: 58, to: 61, must: true },
      ],
    },
  ],
};

export function demoJob(id: string): JobDetail {
  const row = DEMO_JOBS.jobs.find((j) => j.id === id) ?? job(opening(id, 'Platform Engineer', 'Example Cloud', null), 'pending_triage');
  const { stage, nextFollowUpAt, ...rest } = row;
  return {
    job: { ...rest, description: DEMO_TEXT },
    application: stage ? { stage, appliedAt: null, nextFollowUpAt, notes: null } : null,
  };
}

export const DEMO_TRACKER: Tracker = {
  entries: [
    application('d-5', 'Associate SRE', 'Sample Systems', 'shortlisted'),
    application('d-6', 'Customer Success Engineer', 'Example Cloud', 'shortlisted'),
    application('d-7', 'Cloud Support Engineer', 'Sample Systems', 'applied'),
    application('d-8', 'Site Reliability Engineer', 'Mock Networks', 'interviewing'),
  ],
};

/** You: controls. Fictional boards; every provider is off, as it ships. */
export const DEMO_SOURCES: SourceList = {
  sources: [
    {
      id: 'd-src-1',
      company: 'Example Cloud',
      provider: 'greenhouse',
      careers_url: 'https://boards.greenhouse.io/example-co',
      enabled: true,
      last_scanned_at: null,
      last_error: null,
      matched_count: 0,
    },
    {
      id: 'd-src-2',
      company: 'Fixture Labs',
      provider: 'lever',
      careers_url: 'https://jobs.lever.co/fixture-labs',
      enabled: false,
      last_scanned_at: null,
      last_error: null,
      matched_count: 0,
    },
  ],
  filtered_audit: [],
};

export const DEMO_POLICY: Policy = {
  policies: [
    { provider: 'ashby', enabled: false, terms_status: 'unclear' },
    { provider: 'greenhouse', enabled: false, terms_status: 'unclear' },
    { provider: 'lever', enabled: false, terms_status: 'unclear' },
  ],
};

export const DEMO_USAGE: Usage = {
  day: at(0).slice(0, 10),
  freePlan: [
    { key: 'worker_requests', label: 'Worker requests', limit: 100000, value: null },
    { key: 'd1_rows_read', label: 'Database rows read', limit: 5000000, value: null },
    { key: 'd1_rows_written', label: 'Database rows written', limit: 100000, value: null },
    { key: 'workers_ai_neurons', label: 'AI neurons', limit: 10000, value: 2140 },
  ],
  boards: [
    { provider: 'ashby', requests: 0, dailyCap: 200 },
    { provider: 'greenhouse', requests: 0, dailyCap: 200 },
    { provider: 'lever', requests: 0, dailyCap: 200 },
  ],
  scans: { rowsWritten: 0 },
  ai: { calls: 0, tokens: 0 },
};

/** Fictional facts for the facts screen. Statements are invented; nothing here is the owner's. */
const DEMO_FACT_LIST: Fact[] = [
  {
    id: 'demo-fact-1',
    statement: 'Ran Kubernetes clusters for Example Cloud',
    kind: 'production',
    status: 'verified',
    sourceRef: null,
    allowedUses: ['scoring'],
    tags: ['cloud', 'containers', 'kubernetes'],
  },
  {
    id: 'demo-fact-2',
    statement: 'Built a lab with Terraform modules for Sample Systems',
    kind: 'lab',
    status: 'verified',
    sourceRef: null,
    allowedUses: ['scoring'],
    tags: ['iac', 'terraform'],
  },
  {
    id: 'demo-fact-3',
    statement: 'Wrote internal guides for the example team',
    kind: 'project',
    status: 'draft',
    sourceRef: null,
    allowedUses: [],
    tags: [],
  },
  {
    id: 'demo-fact-4',
    statement: 'Learning Rust for build tooling',
    kind: 'wip',
    status: 'wip',
    sourceRef: null,
    allowedUses: [],
    tags: ['rust'],
  },
];

/** A demo build's facts: the fixed list above, with its counts. */
export const DEMO_FACTS: FactList = {
  facts: DEMO_FACT_LIST,
  total: DEMO_FACT_LIST.length,
  counts: { production: 1, project: 1, lab: 1, wip: 1 },
  untagged: 1,
};

/**
 * A demo build's week: a few decisions and two sends spread over the days since `since`
 * (the start of the viewer's week), never in the future.
 */
export function demoWeek(since: string): Week {
  const start = new Date(since).getTime();
  const now = Date.now();
  const when = (days: number, hours: number) => new Date(Math.min(start + days * DAY + hours * 60 * 60 * 1000, now - 60_000)).toISOString();
  const decided = [0, 0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3].map((d, i) => ({ jobId: `w-${i}`, at: when(d, 9 + i) }));
  return {
    since,
    decided: decided.filter((d) => new Date(d.at).getTime() >= start),
    sent: [
      { jobId: 'd-7', at: when(2, 15), title: 'Cloud Support Engineer', company: 'Sample Systems' },
      { jobId: 'd-8', at: when(0, 14), title: 'Site Reliability Engineer', company: 'Mock Networks' },
    ].filter((s) => new Date(s.at).getTime() >= start),
  };
}

/** A demo build answers an extraction run with a small, fixed batch. */
export const DEMO_EXTRACTION: ExtractionSummary = {
  processed: 2,
  signalRows: 14,
  aiCalls: 2,
  requirementsKept: 7,
  droppedMalformed: 1,
  droppedUnsupported: 1,
  failed: 0,
  stoppedFor: null,
};

/** A demo interview prep: one requirement to talk to, one near, one to prepare. Sample text only. */
export function demoPrep(_id: string): Prep {
  return {
    company: 'Mock Networks',
    title: 'Site Reliability Engineer',
    counts: { talk: 1, near: 1, prepare: 1 },
    items: [
      {
        skill: 'Kubernetes',
        level: 'must',
        quote: 'run Kubernetes clusters',
        state: 'talk',
        why: null,
        facts: [{ factId: 'demo-fact-1', versionId: 'demo-fact-1-v1', statement: 'Ran a Kubernetes cluster for a sample service' }],
      },
      {
        skill: 'Terraform',
        level: 'must',
        quote: 'write Terraform',
        state: 'near',
        why: null,
        facts: [{ factId: 'demo-fact-2', versionId: 'demo-fact-2-v1', statement: 'Built a lab with Terraform modules for Sample Systems' }],
      },
      { skill: 'On-call', level: 'nice', quote: 'take a share of on-call', state: 'prepare', why: 'missing', facts: [] },
    ],
  };
}
