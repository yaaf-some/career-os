import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DAILY_CRON, FREQUENT_CRON, requestScan, runDiscoveryTick } from '../src/discovery';
import { ADAPTERS, type Provider } from '../src/discovery/adapters';
import { parseRetryAfter } from '../src/discovery/client';
import { boardFor, MAX_POSTINGS_PER_TICK } from '../src/discovery/process';
import { claimTasks, enqueueScans, LEASE_MS, MAX_ATTEMPTS } from '../src/discovery/queue';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import { FakeD1 } from './d1';

// Every board, company and URL here is fictional (example-co, Example Cloud).
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/discovery', name), 'utf8'));

const NOW = new Date('2026-12-09T06:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

type Handler = (url: string) => Response | Promise<Response>;
const mockFetch = (handler: Handler) =>
  vi.fn(async (input: RequestInfo | URL) => handler(String(input))) as unknown as typeof fetch &
    ReturnType<typeof vi.fn>;

function setup() {
  const d1 = new FakeD1();
  const db = d1.asD1();
  const env = { DB: db } as unknown as Parameters<typeof runDiscoveryTick>[0];
  const seed = (id: string, provider: Provider, board: string, enabled = 1, company = 'Example Co') =>
    d1.sqlite
      .prepare(
        'INSERT INTO sources (id, company, provider, careers_url, board_id, enabled) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, company, provider, `https://careers.example.com/${provider}/${board}`, board, enabled);
  /** Opens one provider for discovery: the policy row becomes read and enabled. */
  const openPolicy = (provider: Provider) =>
    d1.sqlite
      .prepare("UPDATE source_policy SET enabled = 1, terms_status = 'read' WHERE provider = ?")
      .run(provider);
  const count = (sql: string) => (d1.sqlite.prepare(sql).get() as { n: number }).n;
  return { d1, db, env, seed, openPolicy, count };
}

describe('adapters (fictional fixtures, no network)', () => {
  it('greenhouse: normalises the list and rejects a non-http URL', () => {
    const postings = ADAPTERS.greenhouse.parseList(fixture('greenhouse-list.json'));
    expect(postings.map((p) => p.title)).toEqual(['Platform Engineer', 'Site Reliability Engineer']);
    expect(postings[0]?.externalId).toBe('4001');
    expect(postings[0]?.workplaceType).toBe('remote');
    expect(postings[0]?.description).toBeNull();
    expect(postings[0]?.url.toString()).toBe('https://boards.greenhouse.io/example-co/jobs/4001');
  });

  it('greenhouse: detail content is entity-decoded and tag-stripped to plain text', () => {
    const text = ADAPTERS.greenhouse.parseDetail(fixture('greenhouse-detail.json'));
    expect(text).toBe('Run the "Example Cloud" platform for internal teams. Terraform Kubernetes operations');
    expect(text).not.toMatch(/[<>]/);
  });

  it('lever: keeps the description from the list and maps workplace type', () => {
    const postings = ADAPTERS.lever.parseList(fixture('lever-list.json'));
    expect(postings).toHaveLength(2);
    expect(postings[0]?.workplaceType).toBe('hybrid');
    expect(postings[1]?.workplaceType).toBe('remote');
    expect(postings[0]?.description).toContain('Kubernetes');
    expect(ADAPTERS.lever.needsDetail).toBe(false);
  });

  it('ashby: skips unlisted roles and reads the publish date', () => {
    const postings = ADAPTERS.ashby.parseList(fixture('ashby-list.json'));
    expect(postings.map((p) => p.title)).toEqual(['Infrastructure Engineer']);
    expect(postings[0]?.postedAt).toBe('2026-12-04T12:00:00.000Z');
  });

  it('smartrecruiters: builds the public posting link, maps remote and hybrid, and reports a whole list', () => {
    const list = fixture('smartrecruiters-list.json');
    const postings = ADAPTERS.smartrecruiters.parseList(list);
    expect(postings.map((p) => p.title)).toEqual(['Solutions Engineer', 'Platform Engineer']);
    expect(postings[0]?.url.toString()).toBe('https://jobs.smartrecruiters.com/ExampleCo/744000000000001');
    expect(postings[0]?.location).toBe('Los Angeles, CA, United States');
    expect(postings[0]?.workplaceType).toBe('hybrid');
    expect(postings[1]?.workplaceType).toBe('remote');
    expect(postings[1]?.location).toBe('us');
    expect(postings[0]?.postedAt).toBe('2026-12-03T09:30:00.000Z');
    expect(ADAPTERS.smartrecruiters.needsDetail).toBe(true);
    expect(ADAPTERS.smartrecruiters.isComplete?.(list)).toBe(true);
    expect(ADAPTERS.smartrecruiters.isComplete?.({ totalFound: 250, content: [{}] })).toBe(false);
    expect(ADAPTERS.smartrecruiters.detailUrl('ExampleCo', '744000000000001')).toBe(
      'https://api.smartrecruiters.com/v1/companies/ExampleCo/postings/744000000000001',
    );
  });

  it('smartrecruiters: the detail sections become one plain-text description', () => {
    const text = ADAPTERS.smartrecruiters.parseDetail(fixture('smartrecruiters-detail.json'));
    expect(text).toContain('Company Description: Example Co builds & runs Example Cloud.');
    expect(text).toContain('Job Description: Run demos Build proofs of concept');
    expect(text).toContain('Qualifications: Kubernetes and Terraform.');
    expect(text).not.toContain('Additional Information');
    expect(text).not.toMatch(/[<>]/);
    expect(ADAPTERS.smartrecruiters.parseDetail({ jobAd: null })).toBeNull();
  });

  it('workable: keeps descriptions from the list, reads remote, and drops a non-http link', () => {
    const postings = ADAPTERS.workable.parseList(fixture('workable-list.json'));
    expect(postings).toHaveLength(1);
    expect(postings[0]).toMatchObject({
      externalId: 'AB12CD34EF',
      title: 'Implementation Engineer',
      location: 'Irvine, California, United States',
      workplaceType: 'remote',
      postedAt: '2026-12-01T00:00:00.000Z',
    });
    expect(postings[0]?.description).toBe('Onboard customers onto Example Labs. Write integrations.');
    expect(ADAPTERS.workable.needsDetail).toBe(false);
  });

  it('recruitee: skips unpublished offers, joins description and requirements, reads its time format', () => {
    const postings = ADAPTERS.recruitee.parseList(fixture('recruitee-list.json'));
    expect(postings.map((p) => p.title)).toEqual(['Customer Engineer']);
    expect(postings[0]?.workplaceType).toBe('remote');
    expect(postings[0]?.postedAt).toBe('2026-12-04T12:00:00.000Z');
    expect(postings[0]?.description).toBe('Help customers adopt Example Works.\n\nSQL Python');
    expect(ADAPTERS.recruitee.listUrl('example-works')).toBe(
      'https://example-works.recruitee.com/api/offers/',
    );
    expect(() => ADAPTERS.recruitee.listUrl('evil.com/x')).toThrow();
  });

  it('recruitee: the board is the careers subdomain, and only a host label is accepted', () => {
    const gate = {
      sourceId: 's',
      company: 'Example Works',
      provider: 'recruitee',
      boardId: null,
      careersUrl: 'https://example-works.recruitee.com/',
      policyId: 'p',
      dailyCap: 200,
      optionsJson: null,
    };
    expect(boardFor(gate, ADAPTERS.recruitee)).toBe('example-works');
    expect(
      boardFor({ ...gate, careersUrl: 'https://careers.example.com/jobs' }, ADAPTERS.recruitee),
    ).toBeNull();
    expect(
      boardFor(
        { ...gate, boardId: 'Bad_Label', careersUrl: 'https://careers.example.com/' },
        ADAPTERS.recruitee,
      ),
    ).toBeNull();
    expect(
      boardFor(
        { ...gate, provider: 'workable', careersUrl: 'https://apply.workable.com/example-labs/' },
        ADAPTERS.workable,
      ),
    ).toBe('example-labs');
  });

  it('rejects a list of an unexpected shape rather than guessing', () => {
    expect(() => ADAPTERS.greenhouse.parseList({ nope: true })).toThrow();
    expect(() => ADAPTERS.lever.parseList({ jobs: [] })).toThrow();
    expect(() => ADAPTERS.smartrecruiters.parseList({ jobs: [] })).toThrow();
    expect(() => ADAPTERS.workable.parseList([])).toThrow();
    expect(() => ADAPTERS.recruitee.parseList({ jobs: [] })).toThrow();
  });

  it('parses Retry-After as seconds or a date, clamped, with a default', () => {
    expect(parseRetryAfter('120')).toBe(120);
    expect(parseRetryAfter('1')).toBe(60);
    expect(parseRetryAfter('999999')).toBe(3600);
    expect(parseRetryAfter(null)).toBe(900);
    expect(parseRetryAfter('not a number or date')).toBe(900);
    expect(parseRetryAfter(new Date(NOW.getTime() + 300_000).toUTCString(), NOW.getTime())).toBe(300);
  });
});

describe('policy gate (ADR-025 section 3)', () => {
  it('ships every provider unclear and disabled: nothing is queued or fetched', async () => {
    const { env, seed, count, db } = setup();
    seed('s1', 'greenhouse', 'example-co');
    seed('s2', 'lever', 'example-co-lever');
    expect(await requestScan(db, { now: NOW })).toBe(0);
    const fetcher = mockFetch(() => json({}));
    await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    await runDiscoveryTick(env, DAILY_CRON, NOW, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(count('SELECT count(*) AS n FROM fetch_tasks')).toBe(0);
  });

  it('a disabled source is never queued, even with its provider open', async () => {
    const { env, seed, openPolicy, db, count } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co', 0);
    expect(await requestScan(db, { now: NOW })).toBe(0);
    expect(count('SELECT count(*) AS n FROM fetch_tasks')).toBe(0);
    void env;
  });

  it('a source disabled after it was queued is failed at processing and never fetched', async () => {
    const { env, seed, openPolicy, d1, db } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    await requestScan(db, { now: NOW });
    d1.sqlite.exec('UPDATE sources SET enabled = 0');
    const fetcher = mockFetch(() => json({}));
    await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect((d1.sqlite.prepare('SELECT state FROM fetch_tasks').get() as { state: string }).state).toBe(
      'failed',
    );
  });

  it('the database refuses a forbidden policy that is enabled', () => {
    const { d1 } = setup();
    expect(() =>
      d1.sqlite.exec(
        "UPDATE source_policy SET terms_status = 'forbidden', enabled = 1 WHERE provider = 'lever'",
      ),
    ).toThrow();
  });
});

describe('discovery run (greenhouse, with a mocked fetch)', () => {
  it('enqueues, lists, fetches detail only for new postings, and writes pending_triage jobs', async () => {
    const { env, seed, openPolicy, db, d1, count } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co', 1, 'Example Co');
    expect(await requestScan(db, { now: NOW })).toBe(1);

    const fetcher = mockFetch((url) => {
      if (url.endsWith('/v1/boards/example-co/jobs')) return json(fixture('greenhouse-list.json'));
      if (url.endsWith('/jobs/4001')) return json(fixture('greenhouse-detail.json'));
      return json({ content: 'Second posting text.' });
    });
    const outcome = await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(outcome?.status).toBe('done');
    expect(outcome?.inserted).toBe(2);
    // one list call and one detail call per new posting
    expect(fetcher).toHaveBeenCalledTimes(3);

    const rows = d1.sqlite
      .prepare('SELECT source_type, triage_status, source_id, jd_text, company, url FROM jobs ORDER BY url')
      .all() as Array<Record<string, string>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      source_type: 'ats_board',
      triage_status: 'pending_triage',
      source_id: 's1',
      company: 'Example Co',
    });
    expect(rows[0]?.jd_text).toContain('Example Cloud');
    expect(
      count("SELECT count(*) AS n FROM job_events WHERE kind = 'created' AND to_value = 'pending_triage'"),
    ).toBe(2);

    const run = d1.sqlite
      .prepare('SELECT run_type, status, items_fetched, items_ingested FROM sync_runs')
      .get();
    // the third fixture row has a javascript: link, so the adapter drops it before counting
    expect(run).toEqual({ run_type: 'discovery', status: 'succeeded', items_fetched: 2, items_ingested: 2 });
    const usage = d1.sqlite.prepare("SELECT value FROM usage_daily WHERE metric = 'rows_written'").get() as {
      value: number;
    };
    expect(usage.value).toBe(2);
  });

  it('smartrecruiters and recruitee run end to end through the same queue and gate', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('smartrecruiters');
    openPolicy('recruitee');
    seed('sr', 'smartrecruiters', 'ExampleCo', 1, 'Example Co');
    d1.sqlite
      .prepare(
        "INSERT INTO sources (id, company, provider, careers_url, board_id, enabled) VALUES ('rc', 'Example Works', 'recruitee', 'https://example-works.recruitee.com/', NULL, 1)",
      )
      .run();
    expect(await requestScan(db, { now: NOW })).toBe(2);

    const fetcher = mockFetch((url) => {
      if (url.startsWith('https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?'))
        return json(fixture('smartrecruiters-list.json'));
      if (url.endsWith('/postings/744000000000001')) return json(fixture('smartrecruiters-detail.json'));
      if (url === 'https://example-works.recruitee.com/api/offers/')
        return json(fixture('recruitee-list.json'));
      return json({
        jobAd: {
          sections: { jobDescription: { title: 'Job Description', text: '<p>Run the platform.</p>' } },
        },
      });
    });
    const first = await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    const second = await runDiscoveryTick(env, FREQUENT_CRON, later(60_000), fetcher);
    expect([first?.inserted, second?.inserted].sort()).toEqual([1, 2]);

    const rows = d1.sqlite
      .prepare('SELECT title, company, source_type, jd_text FROM jobs ORDER BY title')
      .all() as Array<Record<string, string>>;
    expect(rows.map((r) => r.title)).toEqual([
      'Customer Engineer',
      'Platform Engineer',
      'Solutions Engineer',
    ]);
    expect(rows.every((r) => r.source_type === 'ats_board')).toBe(true);
    expect(rows[2]?.jd_text).toContain('Build proofs of concept');
    expect(rows[0]?.company).toBe('Example Works');
  });

  it('a SmartRecruiters list cut at its page size never marks a posting gone', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('smartrecruiters');
    seed('sr', 'smartrecruiters', 'ExampleCo', 1, 'Example Co');
    d1.sqlite
      .prepare(
        "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, source_id, triage_status) VALUES ('old', 'jobs.smartrecruiters.com/ExampleCo/744000000000999', 'https://jobs.smartrecruiters.com/ExampleCo/744000000000999', 'Example Co', 'Older role', 'ats_board', 'sr', 'pending_triage')",
      )
      .run();
    const partial = { ...(fixture('smartrecruiters-list.json') as Record<string, unknown>), totalFound: 250 };
    const fetcher = mockFetch((url) =>
      url.includes('/postings?') ? json(partial) : json(fixture('smartrecruiters-detail.json')),
    );
    await requestScan(db, { now: NOW });
    await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(d1.sqlite.prepare("SELECT removed_reason FROM jobs WHERE id = 'old'").get()).toEqual({
      removed_reason: null,
    });

    // The same board read whole does mark it gone.
    await requestScan(db, { now: later(60_000) });
    await runDiscoveryTick(
      env,
      FREQUENT_CRON,
      later(60_000),
      mockFetch((url) =>
        url.includes('/postings?')
          ? json(fixture('smartrecruiters-list.json'))
          : json(fixture('smartrecruiters-detail.json')),
      ),
    );
    expect(d1.sqlite.prepare("SELECT removed_reason FROM jobs WHERE id = 'old'").get()).toEqual({
      removed_reason: 'gone',
    });
  });

  it('a rerun of an unchanged board writes nothing and makes only the list call', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    const handler: Handler = (url) => {
      if (url.endsWith('/v1/boards/example-co/jobs')) return json(fixture('greenhouse-list.json'));
      return json(fixture('greenhouse-detail.json'));
    };
    await requestScan(db, { now: NOW });
    await runDiscoveryTick(env, FREQUENT_CRON, NOW, mockFetch(handler));

    await requestScan(db, { now: later(60 * 60 * 1000) });
    const fetcher = mockFetch(handler);
    const outcome = await runDiscoveryTick(env, FREQUENT_CRON, later(60 * 60 * 1000), fetcher);
    expect(outcome?.inserted).toBe(0);
    expect(outcome?.changed).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((d1.sqlite.prepare('SELECT count(*) AS n FROM jobs').get() as { n: number }).n).toBe(2);
  });

  it('an actual board description refresh invalidates the old extraction even when quotes survive', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    const initial: Handler = (url) =>
      url.endsWith('/v1/boards/example-co/jobs')
        ? json(fixture('greenhouse-list.json'))
        : json(fixture('greenhouse-detail.json'));
    await requestScan(db, { now: NOW });
    await runDiscoveryTick(env, FREQUENT_CRON, NOW, mockFetch(initial));
    const job = d1.sqlite.prepare("SELECT id,jd_text FROM jobs WHERE title='Platform Engineer'").get() as {
      id: string;
      jd_text: string;
    };
    await db
      .prepare(
        "INSERT INTO extraction_runs (job_id,engine_version,status,model) VALUES (?,?,'complete','fixture')",
      )
      .bind(job.id, EXTRACT_ENGINE_VERSION)
      .run();
    await db
      .prepare(
        "INSERT INTO job_requirements (id,job_id,engine_version,level,skill,quote,char_offset) VALUES ('old-board',?,?,'must','Terraform','Terraform',0)",
      )
      .bind(job.id, EXTRACT_ENGINE_VERSION)
      .run();
    const list = fixture('greenhouse-list.json') as { jobs: { id: number; updated_at: string }[] };
    const row = list.jobs.find((j) => j.id === 4001);
    if (!row) throw new Error('missing fixture');
    row.updated_at = '2026-12-07T10:00:00Z';
    const detail = fixture('greenhouse-detail.json') as { content: string };
    detail.content += '&lt;p&gt;Must operate Go services.&lt;/p&gt;';
    await requestScan(db, { now: later(60 * 60 * 1000) });
    const outcome = await runDiscoveryTick(
      env,
      FREQUENT_CRON,
      later(60 * 60 * 1000),
      mockFetch((url) => (url.endsWith('/v1/boards/example-co/jobs') ? json(list) : json(detail))),
    );
    expect(outcome?.changed).toBe(1);
    expect(d1.sqlite.prepare('SELECT jd_text FROM jobs WHERE id=?').get(job.id)).toEqual({
      jd_text: expect.stringContaining('Must operate Go services'),
    });
    expect(d1.sqlite.prepare('SELECT status,model FROM extraction_runs WHERE job_id=?').get(job.id)).toEqual({
      status: 'signals',
      model: 'posting-changed:',
    });
    expect(d1.sqlite.prepare('SELECT id FROM job_requirements WHERE job_id=?').get(job.id)).toBeUndefined();
  });

  it('never overwrites a job the owner or another source already holds (dedupe)', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    d1.sqlite
      .prepare(
        `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status)
         VALUES ('manual-1', 'boards.greenhouse.io/example-co/jobs/4001', 'https://boards.greenhouse.io/example-co/jobs/4001', 'Owner Co', 'Owner title', 'manual', 'shortlisted')`,
      )
      .run();
    await requestScan(db, { now: NOW });
    const fetcher = mockFetch((url) =>
      url.endsWith('/jobs/4001') ? json({ content: 'x' }) : json(fixture('greenhouse-list.json')),
    );
    const outcome = await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(outcome?.filtered).toBeGreaterThanOrEqual(1);
    const row = d1.sqlite.prepare("SELECT title, triage_status FROM jobs WHERE id = 'manual-1'").get();
    expect(row).toEqual({ title: 'Owner title', triage_status: 'shortlisted' });
  });

  it('caps postings per tick and carries the rest to the next tick (split, never stretch)', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    const many = Array.from({ length: MAX_POSTINGS_PER_TICK + 7 }, (_, i) => ({
      id: 9000 + i,
      title: `Role ${i}`,
      updated_at: '2026-12-01T00:00:00Z',
      absolute_url: `https://boards.greenhouse.io/example-co/jobs/${9000 + i}`,
      location: { name: 'Example City' },
    }));
    const handler: Handler = (url) =>
      url.endsWith('/v1/boards/example-co/jobs') ? json({ jobs: many }) : json({ content: 'text' });
    await requestScan(db, { now: NOW });
    const first = mockFetch(handler);
    const outcome = await runDiscoveryTick(env, FREQUENT_CRON, NOW, first);
    expect(outcome?.inserted).toBe(MAX_POSTINGS_PER_TICK);
    expect(outcome?.status).toBe('requeued');
    // the list call plus at most one detail call per posting written
    expect(first.mock.calls.length).toBeLessThanOrEqual(1 + MAX_POSTINGS_PER_TICK);

    const second = await runDiscoveryTick(env, FREQUENT_CRON, later(3 * 60 * 1000), mockFetch(handler));
    expect(second?.inserted).toBe(7);
    expect(second?.status).toBe('done');
    expect((d1.sqlite.prepare('SELECT count(*) AS n FROM jobs').get() as { n: number }).n).toBe(
      MAX_POSTINGS_PER_TICK + 7,
    );
  });
});

describe('failures: 429, blocks, faults and leases', () => {
  it('a 429 backs off for Retry-After and is not retried within the same tick', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    await requestScan(db, { now: NOW });
    const fetcher = mockFetch(() => json({}, 429, { 'retry-after': '120' }));
    const outcome = await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(outcome?.status).toBe('requeued');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const task = d1.sqlite.prepare('SELECT state, lease_expires_at FROM fetch_tasks').get() as {
      state: string;
      lease_expires_at: string;
    };
    expect(task.state).toBe('queued');
    expect(task.lease_expires_at).toBe(later(120_000).toISOString());
    expect(d1.sqlite.prepare('SELECT status FROM sync_runs').get()).toEqual({ status: 'failed' });
    expect(d1.sqlite.prepare("SELECT last_error FROM sources WHERE id = 's1'").get()).toEqual({
      last_error: 'rate limited',
    });

    // Still inside the back-off: nothing is claimed, nothing is fetched.
    const again = mockFetch(() => json(fixture('greenhouse-list.json')));
    await runDiscoveryTick(env, FREQUENT_CRON, later(60_000), again);
    expect(again).not.toHaveBeenCalled();
  });

  it('a blocked fetch (403) is recorded and terminal: no retry around it', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    await requestScan(db, { now: NOW });
    await runDiscoveryTick(
      env,
      FREQUENT_CRON,
      NOW,
      mockFetch(() => json({}, 403)),
    );
    expect((d1.sqlite.prepare('SELECT state FROM fetch_tasks').get() as { state: string }).state).toBe(
      'failed',
    );
    expect(d1.sqlite.prepare("SELECT last_error FROM sources WHERE id = 's1'").get()).toEqual({
      last_error: 'HTTP 403',
    });
    const again = mockFetch(() => json(fixture('greenhouse-list.json')));
    await runDiscoveryTick(env, FREQUENT_CRON, later(LEASE_MS * 100), again);
    expect(again).not.toHaveBeenCalled();
  });

  it('a network fault retries with backoff, then fails after the attempt limit', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    await requestScan(db, { now: NOW });
    const broken = mockFetch(() => {
      throw new TypeError('network down');
    });
    let t = NOW.getTime();
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await runDiscoveryTick(env, FREQUENT_CRON, new Date(t), broken);
      t += 24 * 60 * 60 * 1000;
    }
    expect(broken).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(
      d1.sqlite.prepare('SELECT state, attempts FROM fetch_tasks').get() as {
        state: string;
        attempts: number;
      },
    ).toEqual({
      state: 'failed',
      attempts: MAX_ATTEMPTS,
    });
  });

  it('an expired lease is reclaimed, and a live lease is not', async () => {
    const { db, seed, openPolicy, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    await requestScan(db, { now: NOW });

    const first = await claimTasks(db, NOW.toISOString(), 1);
    expect(first).toHaveLength(1);
    expect(await claimTasks(db, later(60_000).toISOString(), 1)).toHaveLength(0);
    const reclaimed = await claimTasks(db, later(LEASE_MS + 1000).toISOString(), 1);
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]?.attempts).toBe(2);
    expect((d1.sqlite.prepare('SELECT state FROM fetch_tasks').get() as { state: string }).state).toBe(
      'leased',
    );
  });

  it('a task whose attempts are used up is failed on claim, never leased again', async () => {
    const { db, seed, openPolicy, d1 } = setup();
    openPolicy('greenhouse');
    seed('s1', 'greenhouse', 'example-co');
    await requestScan(db, { now: NOW });
    d1.sqlite.exec(`UPDATE fetch_tasks SET attempts = ${MAX_ATTEMPTS}`);
    expect(await claimTasks(db, NOW.toISOString(), 1)).toHaveLength(0);
    expect((d1.sqlite.prepare('SELECT state FROM fetch_tasks').get() as { state: string }).state).toBe(
      'failed',
    );
  });

  it('the daily cap stops fetches for the day and defers to the next UTC midnight', async () => {
    const { env, seed, openPolicy, db, d1 } = setup();
    openPolicy('greenhouse');
    d1.sqlite.exec("UPDATE source_policy SET daily_cap = 1 WHERE provider = 'greenhouse'");
    seed('s1', 'greenhouse', 'example-co');
    d1.sqlite.exec(
      "INSERT INTO usage_daily (day, metric, value) VALUES ('2026-12-09', 'fetch.greenhouse', 1)",
    );
    await requestScan(db, { now: NOW });
    const fetcher = mockFetch(() => json(fixture('greenhouse-list.json')));
    await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    const task = d1.sqlite.prepare('SELECT state, lease_expires_at FROM fetch_tasks').get() as {
      state: string;
      lease_expires_at: string;
    };
    expect(task).toEqual({ state: 'queued', lease_expires_at: '2026-12-10T00:00:00.000Z' });
  });
});

describe('batch and queue plumbing', () => {
  it('claims highest priority first, so Scan now runs ahead of the daily scans', async () => {
    const { db, seed, openPolicy } = setup();
    openPolicy('lever');
    seed('daily', 'lever', 'example-co-a');
    seed('now', 'lever', 'example-co-b');
    await enqueueScans(db, { priority: 0, sourceId: 'daily', now: NOW.toISOString() });
    await requestScan(db, { sourceId: 'now', now: NOW });
    const [first] = await claimTasks(db, later(1000).toISOString(), 1);
    expect(first?.target).toBe('now');
  });

  it('a second Scan now for a source already queued adds no duplicate task', async () => {
    const { db, seed, openPolicy, count } = setup();
    openPolicy('ashby');
    seed('s1', 'ashby', 'example-co-c');
    expect(await requestScan(db, { sourceId: 's1', now: NOW })).toBe(1);
    expect(await requestScan(db, { sourceId: 's1', now: NOW })).toBe(0);
    expect(count('SELECT count(*) AS n FROM fetch_tasks')).toBe(1);
  });

  it('the provider list is the only set of providers the adapters cover', () => {
    expect(Object.keys(ADAPTERS).sort()).toEqual([
      'ashby',
      'greenhouse',
      'lever',
      'recruitee',
      'smartrecruiters',
      'workable',
    ]);
  });
});

describe('dead postings (a complete scan no longer lists the job)', () => {
  const listOf = (ids: number[]) => ({
    jobs: ids.map((id) => ({
      id,
      title: `Role ${id}`,
      updated_at: '2026-12-01T00:00:00Z',
      absolute_url: `https://boards.greenhouse.io/example-co/jobs/${id}`,
      location: { name: 'Los Angeles, CA' },
    })),
  });
  const scan = async (ctx: ReturnType<typeof setup>, ids: number[], at: Date) => {
    await requestScan(ctx.db, { now: at });
    const handler: Handler = (url) =>
      url.endsWith('/v1/boards/example-co/jobs') ? json(listOf(ids)) : json({ content: 'text' });
    return runDiscoveryTick(ctx.env, FREQUENT_CRON, at, mockFetch(handler));
  };
  const reasons = (ctx: ReturnType<typeof setup>) =>
    Object.fromEntries(
      (
        ctx.d1.sqlite.prepare('SELECT title, removed_reason AS r FROM jobs ORDER BY title').all() as {
          title: string;
          r: string | null;
        }[]
      ).map((x) => [x.title, x.r]),
    );

  it('removes a vanished job as gone, brings it back when it is listed again, and never touches acted-on ones', async () => {
    const ctx = setup();
    ctx.openPolicy('greenhouse');
    ctx.seed('s1', 'greenhouse', 'example-co');
    await scan(ctx, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], NOW);
    expect(Object.values(reasons(ctx)).every((r) => r === null)).toBe(true);

    const role = ctx.d1.sqlite.prepare("SELECT id FROM jobs WHERE title='Role 9'").get() as { id: string };
    const occurrence = crypto.randomUUID();
    ctx.d1.sqlite
      .prepare("INSERT INTO settings(key,value_json) VALUES('waterline_catch_box',?)")
      .run(JSON.stringify([{ jobId: role.id, occurrence }]));
    // Job 10 is shortlisted by the owner: it stays even though the board dropped it.
    ctx.d1.sqlite.prepare("UPDATE jobs SET triage_status = 'shortlisted' WHERE title = 'Role 10'").run();
    await scan(ctx, [1, 2, 3, 4, 5, 6, 7, 8], later(24 * 3600 * 1000));
    expect(reasons(ctx)).toMatchObject({ 'Role 9': 'gone', 'Role 10': null, 'Role 1': null });
    expect(
      ctx.d1.sqlite.prepare("SELECT archived_at IS NOT NULL AS a FROM jobs WHERE title = 'Role 9'").get(),
    ).toEqual({ a: 1 });

    await scan(ctx, [1, 2, 3, 4, 5, 6, 7, 8, 9], later(48 * 3600 * 1000));
    expect(reasons(ctx)['Role 9']).toBeNull();
    expect(
      ctx.d1.sqlite.prepare("SELECT value_json FROM settings WHERE key='waterline_catch_box'").get(),
    ).toEqual({ value_json: '[]' });
  });

  it('does nothing when the list is empty or would remove more than half the board', async () => {
    const ctx = setup();
    ctx.openPolicy('greenhouse');
    ctx.seed('s1', 'greenhouse', 'example-co');
    await scan(ctx, [1, 2, 3, 4, 5, 6], NOW);
    await scan(ctx, [], later(24 * 3600 * 1000));
    await scan(ctx, [1], later(48 * 3600 * 1000));
    expect(Object.values(reasons(ctx)).every((r) => r === null)).toBe(true);
  });
});
