/** A row's match mark, its cover note rule and the posting-link check. */
import { describe, expect, it } from 'vitest';
import { host, matchMark, safeLink, showsCoverNote } from '@/app/board';
import { job } from './harness';

describe('matchMark', () => {
  it('rounds a score, reads 0 as filtered, and null as not read yet', () => {
    expect(matchMark(job({ matchScore: 81.6 }))).toEqual({ kind: 'score', n: 82 });
    expect(matchMark(job({ matchScore: 0 }))).toEqual({ kind: 'filtered' });
    expect(matchMark(job({ matchScore: null }))).toEqual({ kind: 'unread' });
  });
});

describe('showsCoverNote', () => {
  it('is on for a job being pursued and for an applied one, never for one waiting to be decided', () => {
    expect(showsCoverNote(job({ triageStatus: 'shortlisted' }))).toBe(true);
    expect(showsCoverNote(job({ triageStatus: 'shortlisted', stage: 'shortlisted' }))).toBe(true);
    expect(showsCoverNote(job({ triageStatus: 'shortlisted', stage: 'applied' }))).toBe(true);
    expect(showsCoverNote(job({ triageStatus: 'pending_triage' }))).toBe(false);
    expect(showsCoverNote(job({ triageStatus: 'skipped' }))).toBe(false);
    expect(
      showsCoverNote(
        job({ triageStatus: 'shortlisted', stage: 'applied', archivedAt: '2026-12-01T00:00:00Z' }),
      ),
    ).toBe(false);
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
