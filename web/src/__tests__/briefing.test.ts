/** The briefing's logic: what needs the owner, in plain words, from what the API returned. */
import { describe, expect, it } from 'vitest';
import { buildBriefing, countWord, dayPart, shoreLines, tide, timeEstimate } from '@/app/briefing';
import { application as entry, EMPTY_TODAY, EMPTY_TRACKER, opening as job } from './harness';

const NOW = new Date('2026-12-09T10:00:00Z');
const followUp = (company: string, dueAt: string) => ({
  jobId: company,
  company,
  title: 'Support Engineer',
  dueAt,
  overdue: new Date(dueAt) < NOW,
  stage: 'applied' as const,
});

describe('buildBriefing', () => {
  it('is empty when nothing needs the owner', () => {
    expect(buildBriefing(EMPTY_TODAY, EMPTY_TRACKER, NOW)).toEqual({ lines: [], total: 0 });
  });

  it('lists openings to decide with the match, and names at most two', () => {
    const openings = [
      job({ id: 'a', title: 'Platform Engineer', company: 'Example Cloud', matchScore: 82.4 }),
      job({ id: 'b', title: 'Support Engineer', company: 'Sample Systems', matchScore: null }),
      job({ id: 'c', title: 'Cloud Support', company: 'Mock Networks' }),
    ];
    const { lines, total } = buildBriefing({ ...EMPTY_TODAY, openings }, EMPTY_TRACKER, NOW);
    expect(total).toBe(3);
    expect(lines).toEqual([
      {
        kind: 'decide',
        title: 'Three openings to decide',
        detail: 'Platform Engineer at Example Cloud, match 82. Support Engineer at Sample Systems. And 1 more.',
      },
    ]);
  });

  it('counts every waiting opening, not just the five Today names', () => {
    const openings = [job({ id: 'a' }), job({ id: 'b' }), job({ id: 'c' }), job({ id: 'd' }), job({ id: 'e' })];
    const { lines, total } = buildBriefing({ ...EMPTY_TODAY, openings, openingsTotal: 49 }, EMPTY_TRACKER, NOW);
    expect(total).toBe(49);
    expect(lines[0].title).toBe('49 openings to decide');
    expect(lines[0].detail).toMatch(/\. And 47 more\.$/);
  });

  it('says one opening in the singular', () => {
    const { lines } = buildBriefing({ ...EMPTY_TODAY, openings: [job()] }, EMPTY_TRACKER, NOW);
    expect(lines[0].title).toBe('One opening to decide');
  });

  it('counts only shortlisted applications as ones to send', () => {
    const tracker = {
      entries: [
        entry({ jobId: '1', stage: 'shortlisted', title: 'Cloud Engineer', company: 'Fixture Labs' }),
        entry({ jobId: '2', stage: 'applied' }),
        entry({ jobId: '3', stage: 'interviewing' }),
      ],
    };
    const { lines, total } = buildBriefing(EMPTY_TODAY, tracker, NOW);
    expect(total).toBe(1);
    expect(lines).toEqual([
      { kind: 'send', title: 'One application to send', detail: 'Cloud Engineer at Fixture Labs.' },
    ]);
  });

  it('words a follow-up by how overdue it is', () => {
    const followUpsDue = [
      followUp('Mock Networks', '2026-12-06T08:00:00Z'),
      followUp('Sample Systems', '2026-12-08T08:00:00Z'),
      followUp('Demo Data', '2026-12-09T20:00:00Z'),
    ];
    const { lines } = buildBriefing({ ...EMPTY_TODAY, followUpsDue }, EMPTY_TRACKER, NOW);
    expect(lines[0].title).toBe('Three follow-ups due');
    expect(lines[0].detail).toBe('Mock Networks, 3 days overdue. Sample Systems, 1 day overdue. And 1 more.');
    const one = buildBriefing({ ...EMPTY_TODAY, followUpsDue: [followUpsDue[2]] }, EMPTY_TRACKER, NOW);
    expect(one.lines[0].title).toBe('One follow-up due');
    expect(one.lines[0].detail).toBe('Demo Data, due today.');
  });

  it('puts the lines in the order decide, send, follow up, and totals them', () => {
    const { lines, total } = buildBriefing(
      { ...EMPTY_TODAY, openings: [job()], followUpsDue: [followUp('Mock Networks', '2026-12-08T08:00:00Z')] },
      { entries: [entry()] },
      NOW,
    );
    expect(lines.map((l) => l.kind)).toEqual(['decide', 'send', 'follow']);
    expect(total).toBe(3);
  });
});

describe('headline and time', () => {
  it('counts in words up to ten, then digits', () => {
    expect(countWord(1)).toBe('one');
    expect(countWord(10)).toBe('ten');
    expect(countWord(12)).toBe('12');
  });

  it('reads the water calmly: still when empty, busy past six, never louder', () => {
    expect(tide(0, 9)).toEqual({ say: 'Still water.', sub: 'Nothing needs you today.' });
    expect(tide(1, 9)).toEqual({ say: 'Calm water.', sub: 'One thing today.' });
    expect(tide(3, 14)).toEqual({ say: 'Calm water.', sub: 'Three things today.' });
    expect(tide(12, 18)).toEqual({ say: 'Busy water.', sub: '12 things today.' });
  });

  it('goes still late at night, whatever is waiting', () => {
    expect(tide(0, 23)).toEqual({ say: 'Still water.', sub: 'Nothing that needs you tonight.' });
    expect(tide(3, 2)).toEqual({ say: 'Still water.', sub: 'Three things can wait for the morning.' });
    expect([4, 5, 12, 17, 21, 22].map(dayPart)).toEqual(['night', 'morning', 'afternoon', 'evening', 'evening', 'night']);
  });

  it('washes up the newest replies first, two at most, and nothing that only waits', () => {
    const entries = [
      entry({ jobId: '1', stage: 'applied', company: 'Fixture Labs' }),
      entry({ jobId: '2', stage: 'recruiter', company: 'Sample Systems', lastActivityAt: '2026-12-07T08:00:00Z' }),
      entry({ jobId: '3', stage: 'interviewing', company: 'Mock Networks', lastActivityAt: '2026-12-09T08:00:00Z' }),
      entry({ jobId: '4', stage: 'offer', company: 'Demo Data', lastActivityAt: '2026-12-01T08:00:00Z' }),
    ];
    expect(shoreLines(entries)).toEqual(['Interviewing with Mock Networks', 'Sample Systems wrote back']);
    expect(shoreLines(entries, 3)[2]).toBe('An offer from Demo Data');
    expect(shoreLines([entry({ stage: 'shortlisted' })])).toEqual([]);
  });

  it('estimates half a minute a thing, never under a minute', () => {
    expect(timeEstimate(1)).toBe('about a minute');
    expect(timeEstimate(2)).toBe('about a minute');
    expect(timeEstimate(4)).toBe('about 2 minutes');
    expect(timeEstimate(10)).toBe('about 5 minutes');
  });
});
