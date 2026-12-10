/** The board's grouping and the posting-link check. */
import { describe, expect, it } from 'vitest';
import { buildBoard, host, matchMark, place, safeLink, showsCoverNote, zones } from '@/app/board';
import { job } from './harness';

describe('place', () => {
  it.each([
    [{ triageStatus: 'pending_triage' as const }, 'needs', 'To decide'],
    [{ triageStatus: 'pending_scoring' as const }, 'needs', 'To decide'],
    [{ triageStatus: 'shortlisted' as const }, 'needs', 'To send'],
    [{ triageStatus: 'shortlisted' as const, stage: 'shortlisted' as const }, 'needs', 'To send'],
    [{ triageStatus: 'shortlisted' as const, stage: 'applied' as const }, 'waiting', 'Applied'],
    [{ triageStatus: 'shortlisted' as const, stage: 'interviewing' as const }, 'waiting', 'Interviewing'],
    [{ triageStatus: 'shortlisted' as const, stage: 'offer' as const }, 'waiting', 'Offer'],
    [{ triageStatus: 'shortlisted' as const, stage: 'closed' as const }, 'closed', 'Closed'],
    [{ triageStatus: 'skipped' as const }, 'closed', 'Passed'],
    [{ triageStatus: 'blacklisted' as const }, 'closed', 'Blocked'],
    [{ triageStatus: 'pending_triage' as const, archivedAt: '2026-12-01T00:00:00Z' }, 'closed', 'Archived'],
  ])('%o goes to %s as %s', (over, group, status) => {
    expect(place(job(over))).toEqual({ group, status });
  });
});

describe('buildBoard', () => {
  it('puts every job in exactly one group, to send before to decide, furthest along first', () => {
    const jobs = [
      job({ id: 'decide-1' }),
      job({ id: 'send-1', triageStatus: 'shortlisted', stage: 'shortlisted' }),
      job({ id: 'applied-1', triageStatus: 'shortlisted', stage: 'applied' }),
      job({ id: 'offer-1', triageStatus: 'shortlisted', stage: 'offer' }),
      job({ id: 'decide-2' }),
      job({ id: 'passed-1', triageStatus: 'skipped' }),
    ];
    const board = buildBoard(jobs);
    expect(board.needs.map((r) => r.job.id)).toEqual(['send-1', 'decide-1', 'decide-2']);
    expect(board.waiting.map((r) => r.job.id)).toEqual(['offer-1', 'applied-1']);
    expect(board.closed.map((r) => r.job.id)).toEqual(['passed-1']);
  });
});

describe('matchMark', () => {
  it('rounds a score, reads 0 as filtered, and null as not read yet', () => {
    expect(matchMark(job({ matchScore: 81.6 }))).toEqual({ kind: 'score', n: 82 });
    expect(matchMark(job({ matchScore: 0 }))).toEqual({ kind: 'filtered' });
    expect(matchMark(job({ matchScore: null }))).toEqual({ kind: 'unread' });
  });
});

describe('buildBoard match order', () => {
  it('keeps the status order, then sorts by match within each status; ties keep the API order', () => {
    const jobs = [
      job({ id: 'dec-filtered', matchScore: 0 }),
      job({ id: 'dec-unread', matchScore: null }),
      job({ id: 'send-low', triageStatus: 'shortlisted', stage: 'shortlisted', matchScore: 40 }),
      job({ id: 'dec-low', matchScore: 40 }),
      job({ id: 'dec-high', matchScore: 90 }),
      job({ id: 'dec-high-2', matchScore: 90 }),
      job({ id: 'send-unread', triageStatus: 'shortlisted', stage: 'shortlisted', matchScore: null }),
    ];
    const board = buildBoard(jobs);
    expect(board.needs.map((r) => r.job.id)).toEqual([
      'send-low',
      'send-unread',
      'dec-high',
      'dec-high-2',
      'dec-low',
      'dec-unread',
      'dec-filtered',
    ]);
  });

  it('sorts the waiting group by match within each stage, and the closed group by match', () => {
    const board = buildBoard([
      job({ id: 'app-low', triageStatus: 'shortlisted', stage: 'applied', matchScore: 30 }),
      job({ id: 'app-high', triageStatus: 'shortlisted', stage: 'applied', matchScore: 70 }),
      job({ id: 'off-filtered', triageStatus: 'skipped', matchScore: 0 }),
      job({ id: 'off-scored', triageStatus: 'skipped', matchScore: 55 }),
    ]);
    expect(board.waiting.map((r) => r.job.id)).toEqual(['app-high', 'app-low']);
    expect(board.closed.map((r) => r.job.id)).toEqual(['off-scored', 'off-filtered']);
  });
});

describe('showsCoverNote', () => {
  it('is on for a job being pursued and for an applied one, never for one waiting to be decided', () => {
    expect(showsCoverNote(job({ triageStatus: 'shortlisted' }))).toBe(true);
    expect(showsCoverNote(job({ triageStatus: 'shortlisted', stage: 'shortlisted' }))).toBe(true);
    expect(showsCoverNote(job({ triageStatus: 'shortlisted', stage: 'applied' }))).toBe(true);
    expect(showsCoverNote(job({ triageStatus: 'pending_triage' }))).toBe(false);
    expect(showsCoverNote(job({ triageStatus: 'skipped' }))).toBe(false);
    expect(showsCoverNote(job({ triageStatus: 'shortlisted', stage: 'applied', archivedAt: '2026-12-01T00:00:00Z' }))).toBe(false);
  });
});

describe('safeLink', () => {
  it.each([
    ['https://boards.example.com/acme/jobs/1', 'https://boards.example.com/acme/jobs/1'],
    ['http://example.com/j', 'http://example.com/j'],
    ['javascript:alert(1)', null],
    ['data:text/html,hi', null],
    ['https://user:pass@example.com/j', null],
    ['not a url', null],
    ['', null],
  ])('%s → %s', (raw, expected) => {
    expect(safeLink(raw)).toBe(expected);
  });

  it('gives the host without www', () => {
    expect(host('https://www.example.com/jobs/1')).toBe('example.com');
    expect(host('javascript:alert(1)')).toBeNull();
  });
});

describe('zones', () => {
  const ids = (rows: { job: { id: string } }[]) => rows.map((r) => r.job.id);
  it('splits what needs the owner by depth against the line', () => {
    const { needs } = buildBoard([
      job({ id: 'send', triageStatus: 'shortlisted', matchScore: 40 }),
      job({ id: 'over', matchScore: 65 }),
      job({ id: 'just', matchScore: 64.4 }),
      job({ id: 'edge', matchScore: 55 }),
      job({ id: 'low', matchScore: 54 }),
      job({ id: 'drop', matchScore: 0 }),
      job({ id: 'new', matchScore: null }),
    ]);
    const z = zones(needs, 65, 10);
    expect(ids(z.surface)).toEqual(['send', 'over']);
    expect(ids(z.shallows)).toEqual(['just', 'edge']);
    expect(ids(z.reading)).toEqual(['new']);
    expect(ids(z.deep)).toEqual(['low', 'drop']);
  });
});
