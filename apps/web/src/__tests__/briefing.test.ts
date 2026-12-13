/** The briefing's logic: what needs the owner, in plain words, from what the API returned. */
import { describe, expect, it } from 'vitest';
import { buildBriefing, countWord, headline, timeEstimate } from '@/app/briefing';
import { EMPTY_TODAY, EMPTY_TRACKER, application as entry, opening as job } from './harness';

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
        detail:
          'Platform Engineer at Example Cloud, match 82. Support Engineer at Sample Systems. And 1 more.',
      },
    ]);
  });

  it('counts every waiting opening, not just the five Today names', () => {
    const openings = [
      job({ id: 'a' }),
      job({ id: 'b' }),
      job({ id: 'c' }),
      job({ id: 'd' }),
      job({ id: 'e' }),
    ];
    const { lines, total } = buildBriefing(
      { ...EMPTY_TODAY, openings, openingsTotal: 49 },
      EMPTY_TRACKER,
      NOW,
    );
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
      {
        ...EMPTY_TODAY,
        openings: [job()],
        followUpsDue: [followUp('Mock Networks', '2026-12-08T08:00:00Z')],
      },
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

  it('puts the accent on the last word', () => {
    expect(headline(0)).toEqual({ lead: 'All', accent: 'clear.' });
    expect(headline(1)).toEqual({ lead: 'One thing', accent: 'today.' });
    expect(headline(3)).toEqual({ lead: 'Three things', accent: 'today.' });
    expect(headline(12)).toEqual({ lead: '12 things', accent: 'today.' });
  });

  it('estimates half a minute a thing, never under a minute', () => {
    expect(timeEstimate(1)).toBe('about a minute');
    expect(timeEstimate(2)).toBe('about a minute');
    expect(timeEstimate(4)).toBe('about 2 minutes');
    expect(timeEstimate(10)).toBe('about 5 minutes');
  });
});
