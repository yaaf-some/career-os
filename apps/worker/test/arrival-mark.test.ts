/**
 * Title gates at arrival (grill round 9, E1): a posting whose title the owner's gates drop is
 * marked as it is saved, from every path that saves one, and "the filter was wrong" brings it
 * back. Every board, company and title here is fictional.
 */
import { describe, expect, it, vi } from 'vitest';
import { FREQUENT_CRON, requestScan, runDiscoveryTick } from '../src/discovery';
import type { Provider } from '../src/discovery/adapters';
import { runExtraction } from '../src/extract/run';
import { intakeJob } from '../src/intake/intake';
import {
  DEFAULT_SENIOR_TITLE_TERMS,
  parseProfileConfig,
  titlePrefilter,
  withDefaultSeniorTerms,
} from '../src/scoring/adapter';
import { titleHasTerm } from '../src/scoring/gates';
import { makeClient } from './api-helpers';
import { FakeD1 } from './d1';

const CONFIG = {
  version: 'arrival-test',
  weights: { stack: 60, level: 25, logistics: 15 },
  maxRequiredYears: 3,
  ownerYears: 2,
  baseFloor: 0,
  seniorTitleTerms: [],
  // The kind-of-work check is off here, so each test sees the one gate it is about.
  workTitleTerms: [],
  excludedTitleTerms: ['firmware'],
};

async function seedConfig(d1: FakeD1, config: object = CONFIG) {
  await d1.sqlite
    .prepare('INSERT INTO config_versions (id, config_hash, body) VALUES (?, ?, ?)')
    .run('c1', 'h1', JSON.stringify(config));
}

async function seedFact(d1: FakeD1) {
  d1.sqlite.prepare("INSERT INTO facts (id) VALUES ('f1')").run();
  d1.sqlite
    .prepare(
      `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
       VALUES ('f1-v1', 'f1', 1, 'Ran Kubernetes for Example Cloud', '["kubernetes"]', 'production', 'verified', '["scoring"]')`,
    )
    .run();
}

const marks = (d1: FakeD1) =>
  d1.sqlite
    .prepare(
      `SELECT j.title, r.status, r.model FROM extraction_runs r JOIN jobs j ON j.id = r.job_id ORDER BY j.title`,
    )
    .all() as Array<{ title: string; status: string; model: string }>;

describe('the default senior-title words', () => {
  const parsed = parseProfileConfig(JSON.stringify(CONFIG));
  if (!parsed) throw new Error('the test config must parse');
  const cfg = parsed;

  it('drop III and above, and leave II and below, even when a copy lists nothing', () => {
    expect(cfg.seniorTitleTerms).toEqual([...DEFAULT_SENIOR_TITLE_TERMS]);
    for (const title of [
      'Senior Platform Engineer',
      'Sr. Site Reliability Engineer',
      'Staff DevOps Engineer',
      'Principal Cloud Engineer',
      'Team Lead, Infrastructure',
      'Engineering Manager, Platform',
      'Director of Infrastructure',
      'Head of Site Reliability',
      'VP, Engineering',
      'Vice President of Platform',
      'Platform Engineer III',
      'Cloud Engineer IV',
      'Senior Technical Account Manager',
    ]) {
      expect(titlePrefilter(title, cfg), title).toBe('level_title');
    }
    for (const title of [
      'Platform Engineer',
      'Platform Engineer II',
      'Junior DevOps Engineer',
      'Associate Site Reliability Engineer',
      'Cloud Engineer, Leadership Programs',
      'Solutions Architect',
      'Technical Account Manager',
    ]) {
      expect(titlePrefilter(title, cfg), title).toBeNull();
    }
  });

  it('keep the excluded fields first, and add a copy’s own words once each', () => {
    expect(titlePrefilter('Senior Firmware Engineer', cfg)).toBe('dealbreakers');
    const merged = withDefaultSeniorTerms({
      ...cfg,
      seniorTitleTerms: ['STAFF', 'distinguished'],
    });
    expect(merged.seniorTitleTerms.filter((t) => t.toLowerCase() === 'staff')).toHaveLength(1);
    expect(merged.seniorTitleTerms).toContain('distinguished');
    expect(titleHasTerm('Distinguished Engineer', merged.seniorTitleTerms)).toBe(true);
  });

  it('give nothing back for a stored config that does not parse', () => {
    expect(parseProfileConfig('{"version":"x"}')).toBeNull();
    expect(parseProfileConfig('not json')).toBeNull();
  });
});

describe('a job board posting', () => {
  const NOW = new Date('2026-12-09T06:00:00.000Z');
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const posting = (id: number, title: string) => ({
    id,
    internal_job_id: id + 5000,
    title,
    updated_at: '2026-12-01T10:00:00-05:00',
    requisition_id: `R-${id}`,
    absolute_url: `https://boards.greenhouse.io/example-co/jobs/${id}`,
    location: { name: 'Remote, US' },
    metadata: null,
  });

  async function scan(withConfig: boolean) {
    const d1 = new FakeD1();
    if (withConfig) await seedConfig(d1);
    const provider: Provider = 'greenhouse';
    d1.sqlite
      .prepare("UPDATE source_policy SET enabled = 1, terms_status = 'read' WHERE provider = ?")
      .run(provider);
    d1.sqlite
      .prepare(
        'INSERT INTO sources (id, company, provider, careers_url, board_id, enabled) VALUES (?, ?, ?, ?, ?, 1)',
      )
      .run('s1', 'Example Co', provider, 'https://careers.example.com/greenhouse/example-co', 'example-co');
    await requestScan(d1.asD1(), { now: NOW });
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/boards/example-co/jobs'))
        return json({
          jobs: [
            posting(4001, 'Staff Platform Engineer'),
            posting(4002, 'Platform Engineer II'),
            posting(4003, 'Firmware Engineer'),
          ],
          meta: { total: 3 },
        });
      return json({ content: 'Run Kubernetes for Example Cloud.' });
    }) as unknown as typeof fetch;
    await runDiscoveryTick(
      { DB: d1.asD1() } as Parameters<typeof runDiscoveryTick>[0],
      FREQUENT_CRON,
      NOW,
      fetcher,
    );
    return d1;
  }

  it('is marked read when its title is gated, and only then', async () => {
    const d1 = await scan(true);
    expect(marks(d1)).toEqual([
      { title: 'Firmware Engineer', status: 'complete', model: 'prefilter:dealbreakers' },
      { title: 'Staff Platform Engineer', status: 'complete', model: 'prefilter:level_title' },
    ]);
    // All three were saved: the mark hides a posting, it does not discard it.
    expect((d1.sqlite.prepare('SELECT count(*) AS n FROM jobs').get() as { n: number }).n).toBe(3);
  });

  it('is left alone when no config is loaded', async () => {
    const d1 = await scan(false);
    expect(marks(d1)).toEqual([]);
  });
});

describe('discovered intake and the owner’s own adds', () => {
  const fetcher = (async () => new Response('', { status: 404 })) as unknown as typeof fetch;
  const input = {
    url: 'https://careers.example.com/jobs/77',
    title: 'Principal Site Reliability Engineer',
    company: 'Example Co',
    description: 'Run Kubernetes for Example Cloud.',
  };

  it('marks a discovered posting with a gated title, and never one the owner added', async () => {
    const d1 = new FakeD1();
    await seedConfig(d1);
    const found = await intakeJob(d1.asD1(), input, {
      sourceType: 'discovery',
      actor: 'mail:example',
      fetcher,
      lookOnBoards: false,
    });
    expect(found.status).toBe('added');
    const own = await intakeJob(
      d1.asD1(),
      {
        ...input,
        url: 'https://careers.other.example/jobs/78',
        title: 'Staff Cloud Engineer',
        company: 'Other Co',
      },
      { sourceType: 'manual', actor: 'owner', fetcher, lookOnBoards: false },
    );
    expect(own.status).toBe('added');
    expect(marks(d1)).toEqual([
      { title: 'Principal Site Reliability Engineer', status: 'complete', model: 'prefilter:level_title' },
    ]);
    expect((d1.sqlite.prepare('SELECT count(*) AS n FROM jobs').get() as { n: number }).n).toBe(2);
  });
});

describe('a marked posting', () => {
  it('is never read by the model, is dropped in scoring, and comes back on "the filter was wrong"', async () => {
    const ai = { run: vi.fn() };
    const c = await makeClient({ ai: ai as never });
    await seedConfig(c.db);
    await seedFact(c.db);
    const result = await intakeJob(
      c.db.asD1(),
      {
        url: 'https://careers.example.com/jobs/90',
        title: 'Senior Platform Engineer',
        company: 'Example Co',
        description: 'Run Kubernetes for Example Cloud.',
      },
      {
        sourceType: 'discovery',
        actor: 'mail:example',
        fetcher: (async () => new Response('', { status: 404 })) as unknown as typeof fetch,
        lookOnBoards: false,
      },
    );
    if (result.status !== 'added') throw new Error('expected the job to be added');
    const id = result.jobId;

    const summary = await runExtraction({ DB: c.db.asD1(), AI: ai } as never, { jobIds: [id] });
    expect(summary.processed).toBe(0);
    expect(ai.run).not.toHaveBeenCalled();

    expect(await c.post('/api/score/run')).toMatchObject({ status: 200, json: { dropped: 1 } });
    expect((await c.get(`/api/jobs/${id}/fit`)).json.fit).toMatchObject({
      verdict: 'drop',
      primaryRule: 'level_title',
    });

    const back = await c.post(`/api/jobs/${id}/unfilter`);
    expect(back).toMatchObject({ status: 200, json: { unfiltered: true, rule: 'level_title' } });
    // Back in line for the model: the mark is cleared.
    expect(marks(c.db)).toEqual([{ title: 'Senior Platform Engineer', status: 'signals', model: null }]);
  });
});
