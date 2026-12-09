import type { Application, Job, JobDetail, JobList, Opening, Today, Tracker } from './api';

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
  ],
  total: 10,
};

const DEMO_TEXT =
  'Example Cloud is hiring an engineer to keep its platform running and help product teams ship.\n\n' +
  'You will run Kubernetes clusters, write Terraform, own CI pipelines and take a share of on-call.\n\n' +
  'About two years of experience with a public cloud is expected. This is sample text, not a real posting.';

/** One demo job with sample text; an unknown id gets a placeholder. */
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
    application('d-8', 'Site Reliability Engineer', 'Mock Networks', 'applied'),
  ],
};
