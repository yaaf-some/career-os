/** Which steps go into a session, and the follow-up and nudge helpers. */
import { describe, expect, it } from 'vitest';
import { buildQueue, followUpFrom, nudgeText, SESSION_SIZE, waiting } from '@/app/queue';
import { application, EMPTY_TODAY, EMPTY_TRACKER, opening } from './harness';

const openings = (n: number) =>
  Array.from({ length: n }, (_, i) => opening({ id: `o${i}`, title: `Role ${i}` }));
const toSend = (n: number) =>
  Array.from({ length: n }, (_, i) => application({ jobId: `s${i}`, stage: 'shortlisted' }));
const due = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    jobId: `f${i}`,
    company: 'Mock Networks',
    title: 'Cloud Support',
    dueAt: '2026-12-08T09:00:00Z',
    stage: 'applied' as const,
    overdue: true,
  }));

describe('buildQueue', () => {
  it('is empty when nothing waits', () => {
    expect(buildQueue(EMPTY_TODAY, EMPTY_TRACKER)).toEqual([]);
  });

  it('takes a short batch: three to decide, one to send, one follow-up, in briefing order', () => {
    const q = buildQueue(
      { ...EMPTY_TODAY, openings: openings(5), openingsTotal: 49, followUpsDue: due(3) },
      { entries: toSend(6) },
    );
    expect(q.map((s) => s.kind)).toEqual(['decide', 'decide', 'decide', 'send', 'follow']);
    expect(q).toHaveLength(SESSION_SIZE);
  });

  it('fills free places from the other kinds when one runs short', () => {
    const q = buildQueue({ ...EMPTY_TODAY, openings: openings(1) }, { entries: toSend(6) });
    expect(q.map((s) => s.kind)).toEqual(['decide', 'send', 'send', 'send', 'send']);
  });

  it('only shortlisted applications are ones to send, and carries their follow-up for undo', () => {
    const q = buildQueue(EMPTY_TODAY, {
      entries: [
        application({ jobId: 'a', stage: 'applied' }),
        application({ jobId: 'b', stage: 'shortlisted', nextFollowUpAt: null }),
      ],
    });
    expect(q).toEqual([
      { kind: 'send', jobId: 'b', title: 'Cloud Engineer', company: 'Fixture Labs', followUpAt: null },
    ]);
  });

  it('counts everything waiting, using the total of openings', () => {
    expect(
      waiting(
        { ...EMPTY_TODAY, openings: openings(5), openingsTotal: 49, followUpsDue: due(1) },
        { entries: toSend(6) },
      ),
    ).toBe(56);
  });
});

describe('helpers', () => {
  it('sets the follow-up a week out', () => {
    expect(followUpFrom(new Date('2026-12-09T10:00:00Z'))).toBe('2026-12-16T10:00:00.000Z');
  });

  it('fills the nudge from the role, company and applied date', () => {
    expect(nudgeText('SRE', 'Example Cloud', '2026-11-30T12:00:00Z')).toBe(
      'Hello, I applied for the SRE role at Example Cloud on 30 November and wanted to check where things stand. I am still very interested. Thank you for your time.',
    );
    expect(nudgeText('SRE', 'Example Cloud', null)).toContain('the SRE role at Example Cloud and wanted');
  });
});
