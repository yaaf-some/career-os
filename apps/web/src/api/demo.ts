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
  SourceList,
  Today,
  Tracker,
  Usage,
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

const application = (
  jobId: string,
  title: string,
  company: string,
  stage: Application['stage'],
  lastActivityDays = -2,
  followUpDays: number | null = null,
): Application => ({
  applicationId: `app-${jobId}`,
  jobId,
  company,
  title,
  stage,
  matchScore: 80,
  lastActivityAt: at(lastActivityDays),
  nextFollowUpAt: followUpDays === null ? null : at(followUpDays),
  notes: '',
});

export const DEMO_TODAY: Today = {
  date: at(0).slice(0, 10),
  followUpsDue: [
    {
      jobId: 'd-7',
      company: 'Sample Systems',
      title: 'Cloud Support Engineer',
      dueAt: at(0.2),
      stage: 'applied',
      overdue: false,
    },
    {
      jobId: 'd-8',
      company: 'Mock Networks',
      title: 'Site Reliability Engineer',
      dueAt: at(-1.2),
      stage: 'applied',
      overdue: true,
    },
  ],
  openings: [
    opening('d-1', 'Platform Engineer', 'Example Cloud', 91),
    opening('d-2', 'Junior DevOps Engineer', 'Fixture Labs', 84),
    opening('d-3', 'Cloud Engineer', 'Demo Data Co', 77),
    opening('d-4', 'Infrastructure Engineer', 'Placeholder Inc', null),
  ],
  openingsTotal: 4,
  credentials: { checkedAt: at(-0.1), lines: [] },
};

/** Days ago each demo job arrived, spread over seven weeks so the Sky's tide almanac has a history. */
const ARRIVED: Record<string, number> = {
  'd-1': -1,
  'd-2': -2,
  'd-3': -3,
  'd-4': -0.5,
  'd-5': -12,
  'd-6': -20,
  'd-7': -26,
  'd-8': -33,
  'd-9': -40,
  'd-10': -47,
  'd-11': -9,
  'd-12': -16,
  'd-13': -30,
  'd-14': -36,
};

const job = (o: Opening, triageStatus: Job['triageStatus'], stage: Job['stage'] = null): Job => ({
  ...o,
  createdAt: o.id in ARRIVED ? at(ARRIVED[o.id]) : o.createdAt,
  workplaceType: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  source: 'manual',
  triageStatus,
  postedAt: null,
  archivedAt: null,
  removedReason: null,
  stage,
  nextFollowUpAt: null,
});

/** What a triage action leaves a job as, the same mapping the Worker makes. */
export const DEMO_TRIAGE = {
  shortlist: 'shortlisted',
  skip: 'skipped',
  blacklist: 'blacklisted',
  restore: 'pending_triage',
} as const;

export const DEMO_JOBS: JobList = {
  jobs: [
    ...DEMO_TODAY.openings.map((o) => job(o, 'pending_triage')),
    job(opening('d-5', 'Associate SRE', 'Sample Systems', 80), 'shortlisted', 'shortlisted'),
    job(opening('d-6', 'Customer Success Engineer', 'Example Cloud', 80), 'shortlisted', 'shortlisted'),
    job(opening('d-7', 'Cloud Support Engineer', 'Sample Systems', 80), 'shortlisted', 'applied'),
    job(opening('d-8', 'Site Reliability Engineer', 'Mock Networks', 80), 'shortlisted', 'interviewing'),
    job(opening('d-9', 'Solutions Engineer', 'Fixture Labs', 60), 'skipped'),
    job(opening('d-10', 'Senior Staff Architect', 'Demo Data Co', null), 'skipped'),
    // Just under your line: it floats in the Shallows over its stone.
    job(opening('d-15', 'Systems Administrator', 'Demo Data Co', 56), 'pending_triage'),
    // Under the Shallows: these three wait in the Deep.
    job(opening('d-11', 'Network Engineer', 'Mock Networks', 41), 'pending_triage'),
    job(opening('d-12', 'Database Administrator', 'Fixture Labs', 38), 'pending_triage'),
    job(opening('d-13', 'Release Manager', 'Placeholder Inc', 30), 'pending_triage'),
    // Sent and closed: it rests on the Seabed with the two passed on above.
    job(opening('d-14', 'Backend Engineer', 'Example Systems', 70), 'shortlisted', 'closed'),
  ],
  total: 15,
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
      overriddenRule: null,
      fit: {
        verdict: 'drop',
        score: null,
        primaryRule: 'level_title',
        matchedRules: [],
        parts: [],
        gaps: [],
        flags: [],
        engineVersion: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      strip: [],
      brief: { checked: 0, unchecked: [], point: null, gap: null, also: [], near: null, unquotable: false },
    };
  }
  const req = (
    skill: string,
    quote: string,
    coverage: JobFit['strip'][number]['coverage'],
  ): JobFit['strip'][number] => ({
    skill,
    level: 'must',
    years: null,
    quote,
    tags: [skill.toLowerCase()],
    coverage,
  });
  const scored = (strip: JobFit['strip'], brief: JobFit['brief']): JobFit => ({
    profileLoaded: true,
    overriddenRule: null,
    fit: {
      verdict: 'score',
      score: 71,
      primaryRule: null,
      matchedRules: [],
      parts: [],
      gaps: ['on-call'],
      flags: [],
      engineVersion: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
    },
    strip,
    brief,
  });
  // Three cases: a clear fit (d-1 and any other), only something close (d-2), no evidence (d-3).
  const asked = { level: 'must', years: null } as const;
  if (id === 'd-2') {
    return scored(
      [req('Terraform', 'write Terraform', 'close'), req('CI pipelines', 'own CI pipelines', 'close')],
      {
        checked: 2,
        unchecked: [],
        point: null,
        gap: { ...asked, skill: 'Terraform', quote: 'write Terraform', reason: 'close', fact: null },
        also: [{ skill: 'CI pipelines', reason: 'close' }],
        near: { skill: 'Terraform', fact: 'Maintained CloudFormation stacks for a sample project.' },
        unquotable: false,
      },
    );
  }
  if (id === 'd-3') {
    return scored(
      [
        req('Kubernetes', 'run Kubernetes clusters', 'missing'),
        req('Terraform', 'write Terraform', 'missing'),
      ],
      {
        checked: 2,
        unchecked: [],
        point: null,
        gap: {
          ...asked,
          skill: 'Kubernetes',
          quote: 'run Kubernetes clusters',
          reason: 'missing',
          fact: null,
        },
        also: [{ skill: 'Terraform', reason: 'missing' }],
        near: null,
        unquotable: false,
      },
    );
  }
  return scored(
    [
      req('Kubernetes', 'run Kubernetes clusters', 'covered'),
      req('Terraform', 'write Terraform', 'stretch'),
      req('CI pipelines', 'own CI pipelines', 'covered'),
      { ...req('On-call', 'take a share of on-call', 'missing'), level: 'nice' },
      req('Public cloud', 'experience with a public cloud', 'covered'),
    ],
    {
      checked: 5,
      unchecked: [],
      also: [{ skill: 'On-call', reason: 'missing' }],
      near: null,
      unquotable: false,
      point: {
        ...asked,
        skill: 'Kubernetes',
        quote: 'run Kubernetes clusters',
        fact: 'Ran a small Kubernetes cluster for a sample team project.',
        factId: 'demo-fact',
      },
      gap: {
        ...asked,
        skill: 'Terraform',
        quote: 'write Terraform',
        reason: 'stretch',
        fact: 'Wrote Terraform for a sample home lab.',
      },
    },
  );
}

export function demoJob(id: string): JobDetail {
  const row =
    DEMO_JOBS.jobs.find((j) => j.id === id) ??
    job(opening(id, 'Platform Engineer', 'Example Cloud', null), 'pending_triage');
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
    // The same follow-up dates as Today's follow-ups above: the one at Mock Networks is due.
    application('d-7', 'Cloud Support Engineer', 'Sample Systems', 'applied', -6.8, 0.2),
    application('d-8', 'Site Reliability Engineer', 'Mock Networks', 'applied', -8.2, -1.2),
    // Quiet for over four weeks with no follow-up set: it has reached the Horizon.
    application('d-9', 'Platform Engineer', 'Placeholder Labs', 'applied', -33),
    // Closed: it rests on the Seabed.
    application('d-14', 'Backend Engineer', 'Example Systems', 'closed', -6),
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
    {
      key: 'worker_requests',
      label: 'Worker requests',
      limit: 100000,
      value: null,
      source: null,
      percent: null,
    },
    {
      key: 'd1_rows_read',
      label: 'Database rows read',
      limit: 5000000,
      value: null,
      source: null,
      percent: null,
    },
    {
      key: 'd1_rows_written',
      label: 'Database rows written',
      limit: 100000,
      value: null,
      source: null,
      percent: null,
    },
    {
      key: 'workers_ai_neurons',
      label: 'AI neurons',
      limit: 10000,
      value: 2140,
      source: 'worker',
      percent: 21,
    },
  ],
  pauseAt: 0.8,
  pausedFor: [],
  boards: [
    { provider: 'ashby', requests: 0, dailyCap: 200 },
    { provider: 'greenhouse', requests: 0, dailyCap: 200 },
    { provider: 'lever', requests: 0, dailyCap: 200 },
  ],
  scans: { rowsWritten: 0 },
  ai: { calls: 0, tokens: 0, refused: 0 },
  costs: {
    neuronMicroUsd: 11,
    freeNeuronsPerDay: 10000,
    extraction: {
      from: at(-6).slice(0, 10),
      to: at(0).slice(0, 10),
      calls: 0,
      refused: 0,
      unreported: 0,
      neurons: 0,
      outcomes: 0,
      shadowMicroUsd: 0,
      perOutcomeMicroUsd: null,
    },
  },
  credentials: { checkedAt: at(-0.1), lines: [] },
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
  guarded: 0,
  prefiltered: 0,
  scoring: { scored: 0, dropped: 0, stoppedFor: null },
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
        facts: [
          {
            factId: 'demo-fact-1',
            versionId: 'demo-fact-1-v1',
            statement: 'Ran a Kubernetes cluster for a sample service',
          },
        ],
      },
      {
        skill: 'Terraform',
        level: 'must',
        quote: 'write Terraform',
        state: 'near',
        why: null,
        facts: [
          {
            factId: 'demo-fact-2',
            versionId: 'demo-fact-2-v1',
            statement: 'Built a lab with Terraform modules for Sample Systems',
          },
        ],
      },
      {
        skill: 'On-call',
        level: 'nice',
        quote: 'take a share of on-call',
        state: 'prepare',
        why: 'missing',
        facts: [],
      },
    ],
  };
}
