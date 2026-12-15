/**
 * Golden set for the scoring engine. Every posting, company and number here is
 * SYNTHETIC. Real stored postings are personal data and never enter git
 * (AGENTS.md rule 1, ADR-022). Add a case here whenever a real mistake is found,
 * rewritten so nothing identifies a real posting.
 */
import type { Fact, PostingFacts, ScoringConfig } from '../../src/scoring/types';

export const CONFIG: ScoringConfig = {
  version: 'test-1',
  weights: { stack: 60, level: 25, logistics: 15 },
  maxRequiredYears: 3,
  ownerYears: 1,
  baseFloor: 70000,
  seniorTitleTerms: ['senior', 'staff', 'principal', 'lead', 'manager', 'director'],
  workTitleTerms: [
    'platform',
    'site reliability',
    'sre',
    'devops',
    'cloud',
    'solutions engineer',
    'engineer',
  ],
  clearanceHeld: false,
  degreeHeld: false,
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
  place: null,
  clearanceRequired: false,
  years: { min: 1, hard: true },
  degreeRequired: false,
  comp: { baseMin: 90000, commissionOnly: false },
  dealbreakerHits: [],
  requirements: [],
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
    name: 'outside-the-vocabulary',
    expect: 'scores: a requirement no tag names counts at half credit and is flagged, not a gap',
    posting: make({
      requirements: [
        { key: 'linux', weight: 3 },
        { key: 'other:mainframe batch scheduling', weight: 3 },
      ],
    }),
  },
  {
    name: 'no-requirements',
    expect: 'neutral stack half credit and a flag, not a drop',
    posting: make({}),
  },
  {
    name: 'not-the-kind-of-work',
    expect: 'drops on kind: the title names none of the work terms',
    posting: make({ title: 'Account Executive' }),
  },
  {
    name: 'senior-title',
    expect: 'drops on level_title',
    posting: make({ title: 'Senior Site Reliability Engineer' }),
  },
  {
    name: 'years-hard-over',
    expect: 'scores as a stretch: 5 required is over the limit of 3, so a flag and a low level part',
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
    expect: 'scores with flags: pay, years, remote policy all unknown, at half credit not full',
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
    expect: 'scores as a stretch: a strict degree the owner lacks costs level credit',
    posting: make({ degreeRequired: true }),
  },
  {
    name: 'onsite-elsewhere',
    expect: 'drops on location',
    posting: make({ remotePolicy: 'onsite', place: 'elsewhere' }),
  },
  {
    name: 'remote-limited-to-another-region',
    expect: 'drops on location: remote, but only for a region that leaves the owner out',
    posting: make({ remotePolicy: 'remote', place: 'elsewhere' }),
  },
  {
    name: 'hybrid-in-the-area',
    expect: 'scores: hybrid where the owner lives',
    posting: make({ remotePolicy: 'hybrid', place: 'fits' }),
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
    expect: 'scores the same as the platform twin; travel is information only',
    posting: make({
      family: 'customer_facing',
      title: 'Solutions Engineer I',
      requirements: [{ key: 'linux', weight: 2 }],
      travelPercent: 40,
    }),
  },
  {
    name: 'platform-twin',
    expect: 'scores the same as the customer-facing case',
    posting: make({
      title: 'Platform Engineer I',
      requirements: [{ key: 'linux', weight: 2 }],
      travelPercent: 40,
    }),
  },
];
