import { describe, expect, it } from 'vitest';
import type { Application, Job, JobFit, StripItem } from '@/api/api';
import {
  bottleOf,
  driftLabel,
  fitRows,
  furthest,
  type HeadInput,
  headFor,
  holdCount,
  horizonOf,
  iceBlocks,
  lineJobs,
  pickClock,
  seaBottles,
  shoreCounts,
  tagLines,
  themeColorFor,
  tideOf,
  tideWord,
  waitUntil,
} from '../app/world/scene';

const job = (id: string, matchScore: number | null, more: Partial<Job> = {}) =>
  ({ id, title: `Role ${id}`, matchScore, triageStatus: 'pending_triage', archivedAt: null, ...more }) as Job;

const app = (stage: Application['stage'], lastActivityAt = '2026-12-01T00:00:00Z', company = 'Acme') =>
  ({ stage, lastActivityAt, company }) as Application;

const item = (skill: string, level: StripItem['level'], coverage: StripItem['coverage']) =>
  ({ skill, level, coverage }) as StripItem;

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
});

describe('fit rows', () => {
  const fit = (strip: StripItem[]) => ({ strip }) as JobFit;

  it('splits what your facts cover from what they miss', () => {
    const rows = fitRows(
      fit([
        item('AWS', 'must', 'covered'),
        item('K8s', 'must', 'stretch'),
        item('Go', 'nice', 'stretch'),
        item('Rust', 'nice', 'missing'),
      ]),
    );
    expect(rows.covered.map((s) => s.skill)).toEqual(['AWS']);
    expect(rows.gaps.map((s) => s.skill)).toEqual(['K8s', 'Rust']);
  });
});

describe('the shore and the hold', () => {
  const entries = [
    app('shortlisted'),
    app('shortlisted'),
    app('applied'),
    app('applied'),
    app('recruiter', '2026-12-02T00:00:00Z', 'Older'),
    app('recruiter', '2026-12-05T00:00:00Z', 'Newer'),
    app('interviewing'),
    app('closed'),
  ];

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

describe('out at sea', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const sent = (company: string, lastActivityAt: string, nextFollowUpAt: string | null) =>
    ({ applicationId: company, stage: 'applied', company, lastActivityAt, nextFollowUpAt }) as Application;
  const entries = [
    sent('Two days', '2026-12-09T09:00:00Z', '2026-12-16T09:00:00Z'),
    sent('Nine days', '2026-12-02T09:00:00Z', '2026-12-09T09:00:00Z'),
    sent('Three weeks', '2026-11-20T09:00:00Z', '2026-11-27T09:00:00Z'),
    sent('Six days', '2026-12-05T09:00:00Z', null),
    sent('Today', '2026-12-11T08:00:00Z', '2026-12-18T08:00:00Z'),
    // Quiet for over four weeks: two reached the edge, one was kept waiting and stays at sea.
    sent('Five weeks', '2026-11-06T09:00:00Z', null),
    sent('Six weeks', '2026-10-30T09:00:00Z', '2026-11-06T09:00:00Z'),
    sent('Kept waiting', '2026-11-01T09:00:00Z', '2026-12-20T09:00:00Z'),
    app('recruiter'),
    app('shortlisted'),
  ];

  it('floats what you sent and nobody answered, newest nearest, four at most', () => {
    const sea = seaBottles(entries, now);
    expect(sea.total).toBe(6);
    expect(sea.bottles.map((d) => d.app.company)).toEqual(['Today', 'Two days', 'Six days', 'Nine days']);
    expect(sea.bottles.map((d) => d.days)).toEqual([0, 2, 6, 9]);
  });

  it('marks a bottle due once its follow-up date has come, and nudges the one due longest', () => {
    const sea = seaBottles(entries, now);
    expect(sea.bottles.filter((d) => d.due).map((d) => d.app.company)).toEqual(['Nine days']);
    expect(sea.due).toBe(2);
    expect(sea.nudge?.app.company).toBe('Three weeks');
    expect(seaBottles([app('applied')], now).nudge).toBeNull();
  });

  it('leaves at the horizon what was quiet four weeks and not given more time, oldest first', () => {
    const horizon = horizonOf(entries, now);
    expect(horizon.total).toBe(2);
    expect(horizon.edge?.app.company).toBe('Six weeks');
    expect(horizon.edge?.days).toBe(42);
    expect(seaBottles(entries, now).bottles.some((d) => d.app.company === 'Five weeks')).toBe(false);
    expect(horizonOf([app('applied')], now)).toEqual({ edge: null, total: 0 });
  });

  it('keeps a bottle waiting for two more weeks', () => {
    expect(waitUntil(now)).toBe('2026-12-25T12:00:00.000Z');
  });

  it('says how long a bottle has drifted', () => {
    expect(driftLabel(0)).toBe('Today');
    expect(driftLabel(1)).toBe('1 day');
    expect(driftLabel(13)).toBe('13 days');
    expect(driftLabel(35)).toBe('5 weeks');
  });
});

describe('the sky', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const arrived = (id: string, daysAgo: number, more: Partial<Job> = {}) =>
    job(id, 70, { createdAt: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(), ...more });

  it('counts new postings a week at a time, oldest first, and the usual week from the first that brought any', () => {
    const jobs = [
      arrived('a', 0.5),
      arrived('b', 3),
      arrived('c', 8),
      arrived('d', 9),
      arrived('e', 30),
      arrived('f', 70),
      arrived('g', -1),
    ];
    const tide = tideOf(jobs, jobs.length, now);
    expect(tide.weeks).toEqual([0, 0, 0, 1, 0, 0, 2, 2]);
    // From the first week that brought any, up to last week: (1 + 0 + 0 + 2) / 4, rounded.
    expect(tide.usual).toBe(1);
    expect(tide.partial).toBe(false);
    expect(tideOf(jobs, 600, now).partial).toBe(true);
    expect(tideOf([arrived('a', 1)], 1, now).usual).toBeNull();
    expect(tideOf([], 0, now)).toEqual({
      weeks: [0, 0, 0, 0, 0, 0, 0, 0],
      usual: null,
      mist: 0,
      partial: false,
    });
  });

  it('counts the mist: postings not read yet that still wait on you', () => {
    const jobs = [
      job('a', null),
      job('b', null),
      job('c', null, { triageStatus: 'skipped' }),
      job('d', null, { archivedAt: '2026-12-01T00:00:00Z' }),
      job('e', 0),
      job('f', 72),
    ].map((j) => ({ ...j, createdAt: '2026-12-10T00:00:00Z' }));
    expect(tideOf(jobs, jobs.length, now).mist).toBe(2);
  });

  it('calls a week low or high only a fifth away from usual', () => {
    expect(tideWord(34, 52)).toBe('low');
    expect(tideWord(45, 52)).toBe('usual');
    expect(tideWord(60, 52)).toBe('usual');
    expect(tideWord(70, 52)).toBe('high');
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
  const base: HeadInput = {
    lineTotal: 3,
    hold: 1,
    sent: 4,
    replied: 1,
    bottle: null,
    bottleRead: false,
    drifting: 2,
    nudges: 1,
    edge: 1,
    edgeDays: 33,
    loading: false,
  };

  it('says what is at each place in counts', () => {
    expect(headFor('surface', base).title).toBe('3 on your line');
    expect(headFor('surface', base).sub).toContain('1 in the hold');
    expect(headFor('shore', base).title).toBe('4 sent, 1 replied');
    expect(headFor('port', base).title).toBe('Your gear');
    expect(headFor('sea', base)).toEqual({ title: '2 bottles drifting', sub: 'One is due a nudge' });
    expect(headFor('sea', { ...base, drifting: 1, nudges: 0 })).toEqual({
      title: '1 bottle drifting',
      sub: 'None is due a nudge yet',
    });
    expect(headFor('sea', { ...base, drifting: 0, nudges: 0 }).title).toBe('No bottles out yet');
    expect(headFor('horizon', base)).toEqual({ title: '4 weeks quiet', sub: 'One bottle reached the edge' });
    expect(headFor('horizon', { ...base, edge: 3 }).sub).toBe('3 bottles reached the edge');
    expect(headFor('horizon', { ...base, edge: 0 }).title).toBe('Nothing at the edge');
  });

  it('points to an unread bottle and waits while loading', () => {
    expect(headFor('shore', { ...base, bottle: app('recruiter') }).title).toBe('A bottle washed in');
    expect(headFor('shore', { ...base, bottle: app('recruiter'), bottleRead: true }).title).toBe(
      '4 sent, 1 replied',
    );
    expect(headFor('surface', { ...base, loading: true }).title).toBe('Reading the water');
  });
});

describe('paper tags and theme colour', () => {
  it('a paper tag names the company, where it is and when it was found, and drops what is missing', () => {
    const now = new Date('2026-12-14T12:00:00Z');
    const full = job('a', 70, {
      company: 'Acme Cloud',
      location: 'Austin, TX',
      workplaceType: 'hybrid',
      createdAt: '2026-12-11T09:00:00Z',
    });
    expect(tagLines(full, now)).toEqual({
      company: 'Acme Cloud',
      where: 'Austin, TX · hybrid',
      found: 'found 3 days ago',
    });
    const bare = job('b', 70, {
      company: ' Globex ',
      location: null,
      workplaceType: null,
      createdAt: '2026-12-14T01:00:00Z',
    });
    expect(tagLines(bare, now)).toEqual({ company: 'Globex', where: '', found: 'found today' });
    const old = job('c', 70, {
      company: 'Initech',
      workplaceType: 'on_site',
      createdAt: '2026-10-01T00:00:00Z',
    });
    expect(tagLines(old, now)).toMatchObject({ where: 'on site', found: 'found 2 months ago' });
    expect(
      tagLines(job('d', 70, { company: 'Umbrella', createdAt: '2026-12-13T05:00:00Z' }), now).found,
    ).toBe('found yesterday');
    expect(tagLines(job('e', 70, { company: 'Hooli', createdAt: 'not a date' }), now).found).toBe('');
  });

  it('picks the matching top-edge theme colour for time', () => {
    expect(themeColorFor('day')).toBe('#cfe0db');
    expect(themeColorFor('dawn')).toBe('#d3cedb');
    expect(themeColorFor('dusk')).toBe('#b9b3a5');
    expect(themeColorFor('night')).toBe('#0b2026');
  });
});
