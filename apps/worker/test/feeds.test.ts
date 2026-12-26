import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FREQUENT_CRON, requestScan, runDiscoveryTick } from '../src/discovery';
import {
  FEED_DEFAULT_TERMS,
  FEEDS,
  feedOptions,
  missingSecrets,
  parseHiringLine,
  titleMatches,
} from '../src/discovery/feeds';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import { FakeD1 } from './d1';
import { seedConfig } from './home';

// Every company, id and URL here is fictional (Example Cloud, Example Robotics, ...).
const raw = (name: string): string =>
  readFileSync(join(import.meta.dirname, 'fixtures/discovery', name), 'utf8');
const fixture = (name: string): unknown => JSON.parse(raw(name));

describe('feed title terms', () => {
  it('matches whole-word phrases only, and no terms keeps every title', () => {
    expect(titleMatches('Senior Platform Engineer', FEED_DEFAULT_TERMS)).toBe(true);
    expect(titleMatches('Technical Support Engineer II', FEED_DEFAULT_TERMS)).toBe(true);
    expect(titleMatches('SRE / DevOps', FEED_DEFAULT_TERMS)).toBe(true);
    expect(titleMatches('Growth Marketer', FEED_DEFAULT_TERMS)).toBe(false);
    expect(titleMatches('Cloudflare Account Executive', ['cloud'])).toBe(false);
    expect(titleMatches('Anything at all', [])).toBe(true);
  });

  it('reads options_json and falls back to the defaults on anything malformed', () => {
    expect(feedOptions(null, FEEDS.remoteok).terms).toEqual([...FEED_DEFAULT_TERMS]);
    expect(feedOptions('{not json', FEEDS.remoteok).terms).toEqual([...FEED_DEFAULT_TERMS]);
    expect(feedOptions('{"terms":["data engineer", 4, ""],"query":"data"}', FEEDS.adzuna)).toEqual({
      terms: ['data engineer', '4'],
      query: 'data',
      place: null,
    });
    expect(feedOptions(null, FEEDS.adzuna, 'Denver, Colorado').place).toBe('Denver, Colorado');
    expect(feedOptions(null, FEEDS.usajobs).terms).toEqual([]);
  });
});

describe('feed adapters (fictional recorded fixtures, no network)', () => {
  it('remote ok: skips the legal notice, keeps company, pay and the link back', () => {
    const postings = FEEDS.remoteok.parse(fixture('remoteok.json'));
    expect(postings).toHaveLength(2);
    expect(postings[0]).toMatchObject({
      externalId: '100001',
      title: 'Senior Platform Engineer',
      company: 'Example Cloud',
      location: 'United States',
      workplaceType: 'remote',
      postedAt: '2026-12-08T08:00:00.000Z',
      salaryMin: 140000,
      salaryMax: 170000,
      salaryCurrency: 'USD',
    });
    expect(postings[0]?.url.hostname).toBe('remoteok.com');
    expect(postings[0]?.description).toBe("Run Example Cloud's Kubernetes fleet.");
    expect(postings[1]).toMatchObject({ location: 'Remote', salaryMin: null, salaryCurrency: null });
    expect(() => FEEDS.remoteok.parse({ jobs: [] })).toThrow();
  });

  it('remotive: reads its zone-less times as UTC and asks for a category', () => {
    const postings = FEEDS.remotive.parse(fixture('remotive.json'));
    expect(postings.map((p) => p.title)).toEqual(['Site Reliability Engineer', 'DevOps Engineer']);
    expect(postings[0]).toMatchObject({
      company: 'Example Infra',
      location: 'USA',
      postedAt: '2026-12-07T15:30:00.000Z',
    });
    const opts = feedOptions(null, FEEDS.remotive);
    expect(FEEDS.remotive.firstRequest('devops', opts, {}).url).toBe(
      'https://remotive.com/api/remote-jobs?category=devops',
    );
    expect(FEEDS.remotive.firstRequest('../x', opts, {}).url).toBe('https://remotive.com/api/remote-jobs');
  });

  it('we work remotely: reads RSS items, escaped or CDATA, and splits "Company: Role"', () => {
    const postings = FEEDS.weworkremotely.parse(raw('weworkremotely.rss'));
    expect(postings).toHaveLength(2);
    expect(postings[0]).toMatchObject({
      title: 'Cloud Engineer',
      company: 'Example Ops',
      location: 'Anywhere in the World',
      postedAt: '2026-12-08T10:00:00.000Z',
      description: 'Automate & scale Example Ops.',
    });
    expect(postings[1]).toMatchObject({
      title: 'Technical Support Engineer',
      company: 'Example Help',
      location: 'USA Only',
    });
    expect(postings[1]?.description).toBe('Answer tickets for Example Help.');
    expect(FEEDS.weworkremotely.firstRequest(null, feedOptions(null, FEEDS.weworkremotely), {})).toEqual({
      url: 'https://weworkremotely.com/categories/remote-devops-sysadmin-jobs.rss',
      format: 'text',
    });
    expect(() => FEEDS.weworkremotely.parse('<html>blocked</html>')).toThrow();
  });

  it('hn: finds the newest "Who is hiring?" story, never a hard-coded id', () => {
    const next = FEEDS.hn_hiring.nextRequest?.(fixture('hn-stories.json'));
    expect(next?.url).toContain('tags=comment,story_90000001');
    expect(next?.url).toContain('attributesToHighlight=');
    expect(
      FEEDS.hn_hiring.nextRequest?.({ hits: [{ objectID: '1', title: 'Ask HN: Something else' }] }),
    ).toBeNull();
  });

  it('hn: reads top-level comments that follow Company | Role | Place, and leaves the rest', () => {
    const postings = FEEDS.hn_hiring.parse(fixture('hn-comments.json'));
    expect(postings.map((p) => p.externalId)).toEqual(['90000101', '90000102']);
    expect(postings[0]).toMatchObject({
      company: 'Example Robotics',
      title: 'Solutions Engineer',
      location: 'Los Angeles, CA | Hybrid',
      workplaceType: null,
    });
    expect(postings[0]?.url.toString()).toBe('https://news.ycombinator.com/item?id=90000101');
    expect(postings[0]?.description).toContain('run demos and proofs of concept');
    expect(postings[1]).toMatchObject({
      company: 'Example Data',
      title: 'Platform Engineer, SRE',
      location: 'REMOTE (US)',
      workplaceType: 'remote',
    });
  });

  it('hn: the first-line parser needs pipes and a role', () => {
    expect(parseHiringLine('Acme | Backend Engineer | Remote')).toEqual({
      company: 'Acme',
      title: 'Backend Engineer',
      location: 'Remote',
    });
    expect(parseHiringLine('Acme is hiring everyone')).toBeNull();
    expect(parseHiringLine('Acme | Remote | Full-time')).toBeNull();
  });

  it('adzuna: strips highlight tags, keeps stated pay and drops predicted pay', () => {
    const postings = FEEDS.adzuna.parse(fixture('adzuna.json'));
    expect(postings[0]).toMatchObject({
      title: 'Implementation Engineer',
      company: 'Example Pay',
      salaryMin: 95000,
      salaryCurrency: 'USD',
    });
    expect(postings[1]).toMatchObject({
      title: 'Customer Engineer',
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
    });
  });

  it('adzuna: needs both secrets, and searches near home only when a home is set', () => {
    expect(missingSecrets(FEEDS.adzuna, {})).toEqual(['ADZUNA_APP_ID', 'ADZUNA_APP_KEY']);
    expect(missingSecrets(FEEDS.adzuna, { ADZUNA_APP_ID: 'id', ADZUNA_APP_KEY: 'key' })).toEqual([]);
    const keys = { ADZUNA_APP_ID: 'id', ADZUNA_APP_KEY: 'key' };
    const near = new URL(
      FEEDS.adzuna.firstRequest(null, feedOptions(null, FEEDS.adzuna, 'Denver, Colorado'), keys).url,
    );
    expect(near.searchParams.get('where')).toBe('Denver, Colorado');
    expect(near.searchParams.get('distance')).toBe('40');
    expect(near.searchParams.get('what_or')).toContain('devops');
    expect(near.searchParams.get('what_or')?.split(' ')).not.toContain('engineer');
    const anywhere = new URL(FEEDS.adzuna.firstRequest(null, feedOptions(null, FEEDS.adzuna), keys).url);
    expect(anywhere.searchParams.has('where')).toBe(false);
    expect(anywhere.searchParams.has('distance')).toBe(false);
  });

  it('usajobs: sends the key and email as headers, and reads yearly pay', () => {
    expect(missingSecrets(FEEDS.usajobs, { USAJOBS_API_KEY: 'k' })).toEqual(['USAJOBS_EMAIL']);
    const req = FEEDS.usajobs.firstRequest(null, feedOptions(null, FEEDS.usajobs), {
      USAJOBS_API_KEY: 'k',
      USAJOBS_EMAIL: 'you@example.com',
    });
    expect(req.headers).toMatchObject({
      'authorization-key': 'k',
      'user-agent': 'you@example.com',
      host: 'data.usajobs.gov',
    });
    expect(new URL(req.url).searchParams.get('JobCategoryCode')).toBe('2210;0854');
    expect(new URL(req.url).searchParams.has('LocationName')).toBe(false);
    const near = FEEDS.usajobs.firstRequest(null, feedOptions(null, FEEDS.usajobs, 'Denver, Colorado'), {
      USAJOBS_API_KEY: 'k',
      USAJOBS_EMAIL: 'you@example.com',
    });
    expect(new URL(near.url).searchParams.get('LocationName')).toBe('Denver, Colorado');
    const postings = FEEDS.usajobs.parse(fixture('usajobs.json'));
    expect(postings[0]).toMatchObject({
      externalId: 'EX-26-0001',
      title: 'IT Specialist (SYSADMIN)',
      company: 'Example Federal Agency',
      salaryMin: 82000,
      salaryMax: 106000,
      salaryCurrency: 'USD',
    });
    expect(postings[0]?.description).toBe(
      'Administer Example systems.\n\nPatch servers.\n\nAutomate builds.\n\nOne year of specialized experience.',
    );
  });
});

describe('feed scans through the discovery queue (mocked fetch)', () => {
  const NOW = new Date('2026-12-10T06:00:00.000Z');
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const mockFetch = (handler: (url: string) => Response) =>
    vi.fn(async (input: RequestInfo | URL) => handler(String(input))) as unknown as typeof fetch &
      ReturnType<typeof vi.fn>;

  function setup(provider: string) {
    const d1 = new FakeD1();
    const db = d1.asD1();
    d1.sqlite
      .prepare("UPDATE source_policy SET enabled = 1, terms_status = 'read' WHERE provider = ?")
      .run(provider);
    const env = { DB: db } as unknown as Parameters<typeof runDiscoveryTick>[0];
    const jobs = () =>
      d1.sqlite
        .prepare(
          'SELECT title, company, source_type, source_id, location, salary_min, url FROM jobs ORDER BY title',
        )
        .all() as Array<Record<string, unknown>>;
    return { d1, db, env, jobs };
  }

  it('the migration ships every feed off: nothing is queued until its provider is opened', async () => {
    const d1 = new FakeD1();
    expect(await requestScan(d1.asD1(), { now: NOW })).toBe(0);
    const sources = d1.sqlite.prepare("SELECT count(*) AS n FROM sources WHERE id LIKE 'feed-%'").get() as {
      n: number;
    };
    expect(sources.n).toBe(10);
  });

  it('remote ok: keeps only titles in the role families, saved as discovery jobs with their own company', async () => {
    const { db, env, jobs } = setup('remoteok');
    expect(await requestScan(db, { now: NOW })).toBe(1);
    const fetcher = mockFetch(() => json(fixture('remoteok.json')));
    const outcome = await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(outcome).toMatchObject({ status: 'done', inserted: 1, filtered: 1, fetches: 1 });
    expect(jobs()).toEqual([
      {
        title: 'Senior Platform Engineer',
        company: 'Example Cloud',
        source_type: 'discovery',
        source_id: 'feed-remoteok',
        location: 'United States',
        salary_min: 140000,
        url: 'https://remoteok.com/remote-jobs/remote-platform-engineer-example-cloud-100001',
      },
    ]);
    // A second scan of the same feed writes nothing.
    await requestScan(db, { now: NOW });
    expect(
      await runDiscoveryTick(env, FREQUENT_CRON, new Date(NOW.getTime() + 60_000), fetcher),
    ).toMatchObject({ inserted: 0, changed: 0 });
  });

  it('an actual feed description refresh invalidates the extracted input atomically', async () => {
    const { db, env, d1 } = setup('remoteok');
    await requestScan(db, { now: NOW });
    await runDiscoveryTick(
      env,
      FREQUENT_CRON,
      NOW,
      mockFetch(() => json(fixture('remoteok.json'))),
    );
    const job = d1.sqlite.prepare("SELECT id FROM jobs WHERE title='Senior Platform Engineer'").get() as {
      id: string;
    };
    await db
      .prepare(
        "INSERT INTO extraction_runs (job_id,engine_version,status,model) VALUES (?,?,'complete','fixture')",
      )
      .bind(job.id, EXTRACT_ENGINE_VERSION)
      .run();
    await db
      .prepare(
        "INSERT INTO job_requirements (id,job_id,engine_version,level,skill,quote,char_offset) VALUES ('old-feed',?,?,'must','Kubernetes','Kubernetes',0)",
      )
      .bind(job.id, EXTRACT_ENGINE_VERSION)
      .run();
    const changed = fixture('remoteok.json') as { id?: string; description?: string; date?: string }[];
    const row = changed.find((j) => j.id === '100001');
    if (!row) throw new Error('missing fixture');
    row.description += ' <p>Must operate Go services.</p>';
    row.date = '2026-12-09T08:00:00+00:00';
    const later = new Date(NOW.getTime() + 60_000);
    await requestScan(db, { now: later });
    const result = await runDiscoveryTick(
      env,
      FREQUENT_CRON,
      later,
      mockFetch(() => json(changed)),
    );
    expect(result?.changed).toBe(1);
    expect(d1.sqlite.prepare('SELECT jd_text FROM jobs WHERE id=?').get(job.id)).toEqual({
      jd_text: expect.stringContaining('Must operate Go services'),
    });
    expect(d1.sqlite.prepare('SELECT status,model FROM extraction_runs WHERE job_id=?').get(job.id)).toEqual({
      status: 'signals',
      model: 'posting-changed:',
    });
    expect(d1.sqlite.prepare('SELECT id FROM job_requirements WHERE job_id=?').get(job.id)).toBeUndefined();
  });

  it('remotive: with a home set, a posting limited to another region is never saved', async () => {
    const { d1, db, env, jobs } = setup('remotive');
    seedConfig(d1.sqlite);
    await requestScan(db, { sourceId: 'feed-remotive-devops', now: NOW });
    const fetcher = mockFetch((url) => {
      expect(url).toBe('https://remotive.com/api/remote-jobs?category=devops');
      return json(fixture('remotive.json'));
    });
    await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(jobs().map((j) => j.title)).toEqual(['Site Reliability Engineer']);
  });

  it('hn: two calls, the newest hiring thread then its comments', async () => {
    const { db, env, jobs } = setup('hn_hiring');
    await requestScan(db, { now: NOW });
    const fetcher = mockFetch((url) =>
      url.includes('search_by_date') ? json(fixture('hn-stories.json')) : json(fixture('hn-comments.json')),
    );
    const outcome = await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher);
    expect(outcome).toMatchObject({ status: 'done', inserted: 2, fetches: 2 });
    expect(jobs().map((j) => [j.company, j.title])).toEqual([
      ['Example Data', 'Platform Engineer, SRE'],
      ['Example Robotics', 'Solutions Engineer'],
    ]);
  });

  it('adzuna without its keys fails as not configured and fetches nothing', async () => {
    const { d1, db, env } = setup('adzuna');
    await requestScan(db, { now: NOW });
    const fetcher = mockFetch(() => json(fixture('adzuna.json')));
    expect(await runDiscoveryTick(env, FREQUENT_CRON, NOW, fetcher)).toMatchObject({ status: 'failed' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(d1.sqlite.prepare("SELECT last_error FROM sources WHERE id = 'feed-adzuna'").get()).toEqual({
      last_error: 'not configured: ADZUNA_APP_ID, ADZUNA_APP_KEY',
    });
  });

  it('adzuna with its keys saves the jobs near home', async () => {
    const { db, env, jobs } = setup('adzuna');
    await requestScan(db, { now: NOW });
    const fetcher = mockFetch(() => json(fixture('adzuna.json')));
    const withKeys = { ...env, ADZUNA_APP_ID: 'test-id', ADZUNA_APP_KEY: 'test-key' };
    expect(await runDiscoveryTick(withKeys, FREQUENT_CRON, NOW, fetcher)).toMatchObject({ inserted: 2 });
    expect(jobs().map((j) => j.company)).toEqual(['Example Two', 'Example Pay']);
  });

  it('skips a feed posting that is the same job already saved from the employer board', async () => {
    const { d1, db, env, jobs } = setup('remoteok');
    d1.sqlite
      .prepare(
        "INSERT INTO jobs (id, canonical_key, url, company, title, location, source_type) VALUES ('gh', 'boards.greenhouse.io/example-cloud/jobs/1', 'https://boards.greenhouse.io/example-cloud/jobs/1', 'Example Cloud, Inc.', 'Sr. Platform Engineer', 'United States', 'ats_board')",
      )
      .run();
    await requestScan(db, { now: NOW });
    const outcome = await runDiscoveryTick(
      env,
      FREQUENT_CRON,
      NOW,
      mockFetch(() => json(fixture('remoteok.json'))),
    );
    expect(outcome).toMatchObject({ inserted: 0, filtered: 2 });
    expect(jobs().map((j) => j.source_type)).toEqual(['ats_board']);
  });

  it('a feed never overwrites a job the owner added by hand', async () => {
    const { d1, db, env, jobs } = setup('remoteok');
    d1.sqlite
      .prepare(
        "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('mine', 'remoteok.com/remote-jobs/remote-platform-engineer-example-cloud-100001', 'https://remoteok.com/remote-jobs/remote-platform-engineer-example-cloud-100001', 'Mine', 'My title', 'manual')",
      )
      .run();
    await requestScan(db, { now: NOW });
    const outcome = await runDiscoveryTick(
      env,
      FREQUENT_CRON,
      NOW,
      mockFetch(() => json(fixture('remoteok.json'))),
    );
    expect(outcome?.inserted).toBe(0);
    expect(jobs()).toHaveLength(1);
    expect(jobs()[0]).toMatchObject({ company: 'Mine', source_type: 'manual' });
  });
});
