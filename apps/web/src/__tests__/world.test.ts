import { describe, expect, it } from 'vitest';
import type { Application, Job, JobFit, StripItem } from '@/api/api';
import {
  bottleOf,
  computeViewport,
  deepJobs,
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
  pxToSvgX,
  pxToSvgY,
  seaBottles,
  seabedOf,
  shallowJobs,
  shoreCounts,
  stoneOf,
  sunkName,
  sunkWhen,
  svgToPxX,
  svgToPxY,
  tagLines,
  themeColorFor,
  tideOf,
  tideWord,
  visiblePlaces,
  waitUntil,
  weightNote,
  weightsOf,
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

describe('the deep', () => {
  const fit = (strip: StripItem[]) => ({ strip }) as JobFit;
  const jobs = [
    job('a', 49),
    job('b', 12),
    job('c', 30),
    job('d', 50),
    job('e', 0),
    job('f', null),
    job('g', 40, { triageStatus: 'skipped' } as Partial<Job>),
    job('h', 45, { archivedAt: '2026-12-01T00:00:00Z' }),
  ];

  it('holds the open jobs matched 1 to 49, best first', () => {
    const deep = deepJobs(jobs);
    expect(deep.read.map((j) => j.id)).toEqual(['a', 'c', 'b']);
    expect(deep.total).toBe(3);
  });

  it('reads at most twelve of them', () => {
    const many = Array.from({ length: 15 }, (_, i) => job(`m${i}`, 10 + i));
    const deep = deepJobs(many);
    expect(deep.read).toHaveLength(12);
    expect(deep.read[0].id).toBe('m14');
    expect(deep.total).toBe(15);
  });

  it('gathers the stones into weights, the heaviest first, four at most', () => {
    const k8s = fit([item('Kubernetes', 'must', 'missing')]);
    const read = [
      { job: job('a', 49), fit: fit([item('Go', 'nice', 'missing')]) },
      { job: job('b', 45), fit: k8s },
      { job: job('c', 40), fit: fit([item(' kubernetes ', 'must', 'missing')]) },
      { job: job('d', 35), fit: fit([item('AWS', 'must', 'stretch')]) },
      { job: job('e', 30), fit: fit([item('Rust', 'must', 'missing')]) },
      { job: job('f', 25), fit: fit([item('Java', 'must', 'missing')]) },
      { job: job('g', 20), fit: fit([item('AWS', 'must', 'covered')]) },
      { job: job('h', 15), fit: null },
    ];
    const weights = weightsOf(read);
    expect(weights.map((w) => w.skill)).toEqual(['Kubernetes', 'AWS', 'Go', 'Java']);
    expect(weights[0].jobs.map((j) => j.id)).toEqual(['b', 'c']);
    expect(weightsOf([])).toEqual([]);
  });

  it('says what a weight is in plain words', () => {
    expect(weightNote({ level: 'must', coverage: 'stretch' })).toBe('A stretch from what you know');
    expect(weightNote({ level: 'must', coverage: 'missing' })).toBe('A must-have not in your facts yet');
    expect(weightNote({ level: 'nice', coverage: 'missing' })).toBe('A nice-to-have you miss');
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

describe('the seabed', () => {
  const closedApp = (jobId: string, lastActivityAt: string) =>
    ({
      applicationId: `app-${jobId}`,
      jobId,
      title: `Role ${jobId}`,
      company: 'Acme',
      stage: 'closed',
      lastActivityAt,
    }) as Application;
  const jobs = [
    job('p1', 60, { triageStatus: 'skipped', createdAt: '2026-12-01T00:00:00Z' } as Partial<Job>),
    job('p2', 40, { triageStatus: 'skipped', createdAt: '2026-12-08T00:00:00Z' } as Partial<Job>),
    job('p3', 40, {
      triageStatus: 'skipped',
      createdAt: '2026-12-09T00:00:00Z',
      archivedAt: '2026-12-10T00:00:00Z',
    } as Partial<Job>),
    job('x', 70, { triageStatus: 'blacklisted' } as Partial<Job>),
    job('c1', 80, { triageStatus: 'shortlisted', stage: 'closed' } as Partial<Job>),
  ];
  const entries = [
    closedApp('c1', '2026-12-05T10:00:00Z'),
    closedApp('gone', '2026-12-07T10:00:00Z'),
    { ...closedApp('a', '2026-12-09T10:00:00Z'), stage: 'applied' } as Application,
  ];

  it('rests the closed ones first, the latest first, then the ones you passed on, newest first', () => {
    const bed = seabedOf(jobs, entries);
    expect(bed.shown.map((s) => (s.kind === 'closed' ? s.app.jobId : s.job.id))).toEqual([
      'gone',
      'c1',
      'p2',
      'p1',
    ]);
    expect(bed).toMatchObject({ passed: 2, closed: 2, total: 4 });
  });

  it('finds the job behind a closed application when it is loaded', () => {
    const [gone, c1] = seabedOf(jobs, entries).shown;
    expect(gone.job).toBeNull();
    expect(c1.job?.id).toBe('c1');
  });

  it('shows four and counts the rest', () => {
    const many = Array.from({ length: 7 }, (_, i) =>
      job(`s${i}`, 10, { triageStatus: 'skipped', createdAt: `2026-12-0${i + 1}T00:00:00Z` } as Partial<Job>),
    );
    const bed = seabedOf(many, []);
    expect(bed.shown).toHaveLength(4);
    expect(bed.total).toBe(7);
  });

  it('names each card and says when it sank', () => {
    const [gone, , p2] = seabedOf(jobs, entries).shown;
    expect(sunkName(gone)).toEqual({ title: 'Role gone', company: 'Acme' });
    expect(sunkWhen(gone)).toBe('Closed 7 Dec');
    expect(sunkWhen(p2)).toBe('Passed on');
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
    nearTotal: 0,
    sent: 4,
    replied: 1,
    bottle: null,
    bottleRead: false,
    drifting: 2,
    nudges: 1,
    edge: 1,
    edgeDays: 33,
    tideWeek: 34,
    tideUsual: 52,
    deepTotal: 0,
    deepReading: false,
    passed: 0,
    closed: 0,
    loading: false,
  };

  it('says what is at each place in counts', () => {
    expect(headFor('surface', base).title).toBe('3 on your line');
    expect(headFor('surface', base).sub).toContain('1 in the hold');
    expect(headFor('shore', base).title).toBe('4 sent, 1 replied');
    expect(headFor('shallows', base).title).toBe('Nothing just under your line');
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
    expect(headFor('sky', base)).toEqual({
      title: 'Low tide this week',
      sub: '34 new postings. A usual week brings about 52.',
    });
    expect(headFor('sky', { ...base, tideWeek: 1, tideUsual: 1 }).title).toBe('A usual tide this week');
    expect(headFor('deep', base)).toEqual({
      title: 'Nothing in the deep',
      sub: 'Jobs matching 1 to 49 wait here',
    });
    expect(headFor('deep', { ...base, deepTotal: 1, deepReading: true })).toEqual({
      title: 'Reading what keeps them down',
      sub: '1 job under the shallows',
    });
    expect(headFor('deep', { ...base, deepTotal: 3 })).toEqual({
      title: 'What keeps them down',
      sub: '3 jobs under the shallows · tap a weight to see what it holds',
    });
    expect(headFor('seabed', base)).toEqual({
      title: 'Nothing let go yet',
      sub: 'Jobs you pass on and ones that close rest here',
    });
    expect(headFor('seabed', { ...base, passed: 32, closed: 1 })).toEqual({
      title: 'Let go',
      sub: '32 you passed on, 1 that closed. Nothing here asks anything of you.',
    });
    expect(headFor('seabed', { ...base, closed: 2 }).sub).toBe(
      '2 that closed. Nothing here asks anything of you.',
    );
    expect(headFor('sky', { ...base, tideWeek: 1, tideUsual: null })).toEqual({
      title: '1 new posting this week',
      sub: 'A few more weeks will show what is usual',
    });
  });

  it('points to an unread bottle and waits while loading', () => {
    expect(headFor('shore', { ...base, bottle: app('recruiter') }).title).toBe('A bottle washed in');
    expect(headFor('shore', { ...base, bottle: app('recruiter'), bottleRead: true }).title).toBe(
      '4 sent, 1 replied',
    );
    expect(headFor('surface', { ...base, loading: true }).title).toBe('Reading the water');
  });
});

describe('viewport geometry, visibility culling, and theme colour', () => {
  it.each([
    [393, 659],
    [430, 739],
    [412, 839],
    [393, 852],
    [1280, 800],
  ])('computes a full-bleed stage and 1:1 content column at %ix%i', (w, h) => {
    const fit = computeViewport(w, h);
    expect(fit.stageW).toBe(w);
    expect(fit.stageH).toBe(h);
    expect(fit.colW).toBe(Math.min(w, 440));
    expect(fit.bleedX).toBeGreaterThanOrEqual(0);
    expect(fit.bleedY).toBeGreaterThanOrEqual(0);
    expect(fit.artScale).toBeGreaterThan(0);
    expect(pxToSvgX(fit, svgToPxX(fit, 195))).toBeCloseTo(195, 6);
    expect(pxToSvgY(fit, svgToPxY(fit, 384))).toBeCloseTo(384, 6);
  });

  it('keeps active neighbors and full multi-stop travel routes visible while culling far panels', () => {
    expect([...visiblePlaces('surface')].sort()).toEqual(['sea', 'shallows', 'shore', 'sky', 'surface']);
    expect([...visiblePlaces('port')].sort()).toEqual(['port', 'shore']);
    const jump = visiblePlaces('seabed', 'horizon');
    for (const p of ['seabed', 'deep', 'shallows', 'surface', 'sea', 'horizon'] as const) {
      expect(jump.has(p)).toBe(true);
    }
    expect(jump.has('port')).toBe(false);
    expect(jump.has('sky')).toBe(false);
  });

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

  it('picks the matching top-edge theme colour for time and place', () => {
    expect(themeColorFor('day', 'surface')).toBe('#cfe0db');
    expect(themeColorFor('day', 'shallows')).toBe('#123c44');
    expect(themeColorFor('night', 'seabed')).toBe('#020b0e');
  });
});
