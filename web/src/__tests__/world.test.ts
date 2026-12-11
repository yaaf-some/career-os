import { describe, expect, it } from 'vitest';
import type { Application, Job, JobFit, StripItem } from '@/api/api';
import {
  bottleOf,
  fitRows,
  furthest,
  headFor,
  holdCount,
  iceBlocks,
  lineJobs,
  pickClock,
  shallowJobs,
  shoreCounts,
  stoneOf,
  type HeadInput,
} from '../app/world/world';

const job = (id: string, matchScore: number | null, more: Partial<Job> = {}) =>
  ({ id, title: `Role ${id}`, matchScore, triageStatus: 'pending_triage', archivedAt: null, ...more }) as Job;

const app = (stage: Application['stage'], lastActivityAt = '2026-12-01T00:00:00Z', company = 'Acme') =>
  ({ stage, lastActivityAt, company }) as Application;

const item = (skill: string, level: StripItem['level'], coverage: StripItem['coverage']) => ({ skill, level, coverage }) as StripItem;

describe('the light follows the clock', () => {
  it('picks dawn, day, dusk and night by the hour', () => {
    expect(pickClock(5)).toBe('dawn');
    expect(pickClock(8)).toBe('day');
    expect(pickClock(16)).toBe('day');
    expect(pickClock(17)).toBe('dusk');
    expect(pickClock(20)).toBe('night');
    expect(pickClock(2)).toBe('night');
  });
});

describe('who floats where', () => {
  const jobs = [
    job('a', 90),
    job('b', 70),
    job('c', 80),
    job('d', 66),
    job('e', 65),
    job('f', 64),
    job('g', 50),
    job('h', 49),
    job('i', 95, { triageStatus: 'shortlisted' } as Partial<Job>),
    job('j', 99, { archivedAt: '2026-12-01T00:00:00Z' }),
    job('k', null),
  ];

  it('floats four open jobs at or over the line, best first, and counts the rest below', () => {
    const line = lineJobs(jobs);
    expect(line.floats.map((j) => j.id)).toEqual(['a', 'c', 'b', 'd']);
    expect(line.below).toBe(1);
    expect(line.total).toBe(5);
  });

  it('keeps the shallows for jobs just under the line', () => {
    const s = shallowJobs(jobs);
    expect(s.near.map((j) => j.id)).toEqual(['f', 'g']);
    expect(s.total).toBe(2);
  });
});

describe('the stone that holds a job under', () => {
  const fit = (strip: StripItem[]) => ({ strip }) as JobFit;

  it('is the first must-have you miss, then a stretch, then any miss', () => {
    expect(stoneOf(fit([item('Go', 'nice', 'missing'), item('K8s', 'must', 'missing')]))?.skill).toBe('K8s');
    expect(stoneOf(fit([item('Go', 'nice', 'missing'), item('AWS', 'must', 'stretch')]))?.skill).toBe('AWS');
    expect(stoneOf(fit([item('Go', 'nice', 'missing'), item('AWS', 'must', 'covered')]))?.skill).toBe('Go');
  });

  it('is nothing when every item is covered or unknown, or the fit has not loaded', () => {
    expect(stoneOf(fit([item('AWS', 'must', 'covered'), item('Rust', 'must', 'unknown')]))).toBeNull();
    expect(stoneOf(null)).toBeNull();
  });

  it('splits what your facts cover from what they miss', () => {
    const rows = fitRows(fit([item('AWS', 'must', 'covered'), item('K8s', 'must', 'stretch'), item('Go', 'nice', 'stretch'), item('Rust', 'nice', 'missing')]));
    expect(rows.covered.map((s) => s.skill)).toEqual(['AWS']);
    expect(rows.gaps.map((s) => s.skill)).toEqual(['K8s', 'Rust']);
  });
});

describe('the shore and the hold', () => {
  const entries = [app('shortlisted'), app('shortlisted'), app('applied'), app('applied'), app('recruiter', '2026-12-02T00:00:00Z', 'Older'), app('recruiter', '2026-12-05T00:00:00Z', 'Newer'), app('interviewing'), app('closed')];

  it('counts the hold and how far applications reached', () => {
    expect(holdCount(entries)).toBe(2);
    expect(shoreCounts(entries)).toEqual([5, 3, 1, 0]);
    expect(furthest(shoreCounts(entries))).toBe(2);
    expect(furthest([0, 0, 0, 0])).toBe(-1);
  });

  it('washes in the newest reply as the bottle', () => {
    expect(bottleOf(entries)?.company).toBe('Newer');
    expect(bottleOf([app('applied')])).toBeNull();
  });
});

describe('the ice house', () => {
  it('fills five blocks from the share left', () => {
    expect(iceBlocks(1)).toEqual([1, 1, 1, 1, 1]);
    expect(iceBlocks(0.5)).toEqual([1, 1, 0.5, 0, 0]);
    expect(iceBlocks(null)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('the heading', () => {
  const base: HeadInput = { lineTotal: 3, hold: 1, nearTotal: 0, sent: 4, replied: 1, bottle: null, bottleRead: false, loading: false };

  it('says what is at each place in counts', () => {
    expect(headFor('surface', base).title).toBe('3 on your line');
    expect(headFor('surface', base).sub).toContain('1 in the hold');
    expect(headFor('shore', base).title).toBe('4 sent, 1 replied');
    expect(headFor('shallows', base).title).toBe('Nothing just under your line');
    expect(headFor('port', base).title).toBe('Your gear');
  });

  it('points to an unread bottle and waits while loading', () => {
    expect(headFor('shore', { ...base, bottle: app('recruiter') }).title).toBe('A bottle washed in');
    expect(headFor('shore', { ...base, bottle: app('recruiter'), bottleRead: true }).title).toBe('4 sent, 1 replied');
    expect(headFor('surface', { ...base, loading: true }).title).toBe('Reading the water');
  });
});
