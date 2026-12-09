/** The board's grouping and the posting-link check. */
import { describe, expect, it } from 'vitest';
import { buildBoard, host, place, safeLink } from '@/app/board';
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
