/**
 * Golden set for the scoring engine. Every posting, company and number here is
 * SYNTHETIC. Real stored postings are personal data and never enter git
 * (AGENTS.md rule 1, ADR-022). Add a case here whenever a real mistake is found,
 * rewritten so nothing identifies a real posting.
 */
import type { Fact, PostingFacts, ScoringConfig } from '../../src/scoring/types';

export const CONFIG: ScoringConfig = {
  version: 'test-1',
  weights: { stack: 35, level: 25, culture: 25, logistics: 15 },
  maxRequiredYears: 3,
  ownerYears: 1,
  baseFloor: 70000,
  seniorTitleTerms: ['senior', 'staff', 'principal', 'lead', 'manager', 'director'],
  dropOnRequiredDegree: true,
  dropOnClearance: true,
  cultureUp: ['runbooks', 'mentoring'],
  cultureDown: ['on_call_heavy', 'quota'],
};

export const BANK: Fact[] = [
  {
    id: 'f1',
    tags: ['linux', 'bash'],
    kind: 'production',
    status: 'verified',
    allowedUses: ['scoring', 'resume'],
  },
  {
    id: 'f2',
    tags: ['terraform', 'iac'],
    kind: 'project',
    status: 'verified',
    allowedUses: ['scoring', 'resume'],
  },
  { id: 'f3', tags: ['kubernetes'], kind: 'lab', status: 'draft', allowedUses: ['scoring'] },
  { id: 'f4', tags: ['observability'], kind: 'wip', status: 'wip', allowedUses: ['scoring'] },
  // Present in the bank but not allowed to back a score.
  { id: 'f5', tags: ['golang'], kind: 'production', status: 'tbd', allowedUses: ['scoring'] },
  { id: 'f6', tags: ['python'], kind: 'production', status: 'verified', allowedUses: ['resume'] },
];

const base: PostingFacts = {
  title: 'Platform Engineer I',
  family: 'platform',
  remotePolicy: 'remote',
  commuteOk: null,
  clearanceRequired: false,
  years: { min: 1, hard: true },
  degreeRequired: false,
  comp: { baseMin: 90000, commissionOnly: false },
  dealbreakerHits: [],
  requirements: [],
  signals: [],
  travelPercent: null,
};

const make = (over: Partial<PostingFacts>): PostingFacts => ({ ...base, ...over });

/** name, posting, and what a person would say it should do. */
export const GOLDEN: { name: string; posting: PostingFacts; expect: string }[] = [
  {
    name: 'strong-fit',
    expect: 'scores high: every requirement backed, within years, remote, pay clears',
    posting: make({
      requirements: [
        { key: 'linux', weight: 3 },
        { key: 'terraform', weight: 2 },
      ],
      signals: [{ kind: 'runbooks', phrase: 'maintain runbooks' }],
    }),
  },
  {
    name: 'partial-fit-with-gaps',
    expect: 'scores middling: kubernetes is only a lab, rust has no fact',
    posting: make({
      requirements: [
        { key: 'linux', weight: 3 },
        { key: 'kubernetes', weight: 2 },
        { key: 'rust', weight: 1 },
      ],
    }),
  },
  {
    name: 'tbd-fact-does-not-count',
    expect: 'golang is a tbd fact and python is not allowed for scoring: both are gaps',
    posting: make({
      requirements: [
        { key: 'golang', weight: 2 },
        { key: 'python', weight: 2 },
      ],
    }),
  },
  {
    name: 'no-requirements',
    expect: 'neutral stack half credit and a flag, not a drop',
    posting: make({}),
  },
  {
    name: 'senior-title',
    expect: 'drops on level_title',
    posting: make({ title: 'Senior Site Reliability Engineer' }),
  },
  {
    name: 'years-hard-over',
    expect: 'drops on level_years (5 required, limit 3)',
    posting: make({ years: { min: 5, hard: true } }),
  },
  {
    name: 'years-preferred-over',
    expect: 'scores: preferred years never gate; level part loses credit',
    posting: make({ years: { min: 5, hard: false } }),
  },
  {
    name: 'commission-only',
    expect: 'drops on pay',
    posting: make({ comp: { baseMin: null, commissionOnly: true } }),
  },
  {
    name: 'base-under-floor',
    expect: 'drops on pay',
    posting: make({ comp: { baseMin: 50000, commissionOnly: false } }),
  },
  {
    name: 'unknown-never-drops',
    expect: 'scores with flags: pay, years, remote policy all unknown',
    posting: make({
      remotePolicy: 'unknown',
      years: { min: null, hard: false },
      comp: { baseMin: null, commissionOnly: false },
      clearanceRequired: null,
      degreeRequired: null,
    }),
  },
  {
    name: 'degree-required',
    expect: 'drops on degree',
    posting: make({ degreeRequired: true }),
  },
  {
    name: 'out-of-radius-onsite',
    expect: 'drops on location',
    posting: make({ remotePolicy: 'onsite', commuteOk: false }),
  },
  {
    name: 'out-of-radius-but-remote',
    expect: 'scores: remote postings are not location-gated',
    posting: make({ remotePolicy: 'remote', commuteOk: false }),
  },
  {
    name: 'several-gates',
    expect: 'drops; primary is the first in order (clearance), all are recorded',
    posting: make({
      clearanceRequired: true,
      title: 'Lead Engineer',
      dealbreakerHits: ['unpaid trial'],
      comp: { baseMin: 40000, commissionOnly: false },
    }),
  },
  {
    name: 'customer-facing-with-travel',
    expect: 'scores; travel is information only and changes nothing',
    posting: make({
      family: 'customer_facing',
      title: 'Solutions Engineer I',
      requirements: [{ key: 'linux', weight: 2 }],
      signals: [
        { kind: 'mentoring', phrase: 'paired onboarding' },
        { kind: 'quota', phrase: 'quota' },
      ],
      travelPercent: 40,
    }),
  },
];
