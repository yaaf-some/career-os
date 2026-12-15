import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAtsUrl } from '../src/intake/ats';
import { matchAmong } from '../src/intake/match';
import {
  cleanJobUrl,
  normCompany,
  placesCompatible,
  sameTitle,
  titleSimilarity,
  viaFromUrl,
} from '../src/intake/normalize';
import { setBoardFetcher } from '../src/routes/intake';
import { makeClient } from './api-helpers';
import { seedConfig } from './home';

const OPERATOR = 'operator-client.access';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => setBoardFetcher(null));

describe('intake: plain-code comparisons', () => {
  it('reduces LinkedIn and Indeed shares to the posting', () => {
    for (const raw of [
      'https://www.linkedin.com/jobs/view/4123456789/?refId=abc&trackingId=xyz',
      'https://linkedin.com/jobs/view/senior-solutions-engineer-at-acme-4123456789',
      'https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4123456789',
    ]) {
      expect(cleanJobUrl(new URL(raw)).toString()).toBe('https://www.linkedin.com/jobs/view/4123456789');
    }
    expect(
      cleanJobUrl(new URL('https://www.indeed.com/viewjob?jk=ABCDEF1234567890&from=share')).toString(),
    ).toBe('https://www.indeed.com/viewjob?jk=abcdef1234567890');
    expect(cleanJobUrl(new URL('https://acme.example/jobs/1?x=1')).toString()).toBe(
      'https://acme.example/jobs/1?x=1',
    );
    expect(viaFromUrl(new URL('https://www.linkedin.com/jobs/view/1'))).toBe('linkedin');
    expect(viaFromUrl(new URL('https://acme.example/'))).toBeNull();
  });

  it('reads Greenhouse, Lever and Ashby posting ids from any of their links', () => {
    expect(parseAtsUrl(new URL('https://boards.greenhouse.io/acme/jobs/4567890'))).toEqual({
      provider: 'greenhouse',
      board: 'acme',
      externalId: '4567890',
    });
    expect(
      parseAtsUrl(new URL('https://job-boards.greenhouse.io/acme/jobs/4567890?gh_src=x'))?.externalId,
    ).toBe('4567890');
    expect(parseAtsUrl(new URL('https://acme.example/careers?gh_jid=4567890'))).toEqual({
      provider: 'greenhouse',
      board: null,
      externalId: '4567890',
    });
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(parseAtsUrl(new URL(`https://jobs.lever.co/acme/${uuid}/apply`))).toEqual({
      provider: 'lever',
      board: 'acme',
      externalId: uuid,
    });
    expect(parseAtsUrl(new URL(`https://jobs.ashbyhq.com/acme/${uuid}`))?.provider).toBe('ashby');
    expect(parseAtsUrl(new URL('https://acme.example/jobs/1'))).toBeNull();
  });

  it('compares companies, titles and places', () => {
    expect(normCompany('The Acme Company, Inc.')).toBe('acme');
    expect(sameTitle('Sr. Solutions Engineer (Remote, US)', 'Senior Solutions Engineer')).toBe(true);
    expect(
      titleSimilarity('Senior Solutions Engineer', 'Solutions Engineer, Enterprise'),
    ).toBeGreaterThanOrEqual(0.5);
    expect(placesCompatible('Los Angeles, CA', 'Greater Los Angeles Area')).toBe(true);
    expect(placesCompatible('Los Angeles, CA', 'New York, NY')).toBe(false);
    expect(placesCompatible('Remote', 'New York, NY')).toBe(true);
    expect(placesCompatible(null, 'New York, NY')).toBe(true);
  });

  it('matches among rows already loaded', () => {
    const rows = [
      { id: 'a', company: 'Acme Inc', title: 'Solutions Engineer', location: 'New York, NY' },
      { id: 'b', company: 'Acme', title: 'Senior Solutions Engineer', location: 'Los Angeles, CA' },
    ];
    expect(
      matchAmong({ company: 'acme', title: 'Sr Solutions Engineer', location: 'Los Angeles' }, rows),
    ).toEqual({ how: 'title', jobId: 'b' });
    expect(
      matchAmong({ company: 'Acme', title: 'Solutions Engineer', location: 'Los Angeles' }, rows)?.how,
    ).toBe('similar');
    expect(matchAmong({ company: 'Other', title: 'Solutions Engineer', location: null }, rows)).toBeNull();
  });
});

describe('POST /api/jobs (Add a job)', () => {
  it('adds pasted text with no link, reads it now, and tags where it came from', async () => {
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => void pending.push(p),
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;
    const c = await makeClient({ ctx });
    const res = await c.post('/api/jobs', {
      title: 'Solutions Engineer',
      company: 'Acme',
      location: 'Los Angeles, CA',
      description: 'You will run demos. Must have 3+ years with Kubernetes.',
      via: 'linkedin',
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      job: { title: 'Solutions Engineer', source: 'manual', url: '' },
      duplicate: false,
      reading: true,
    });
    const id = res.json.job.id;
    expect(c.db.sqlite.prepare('SELECT tag FROM job_tags WHERE job_id = ?').all(id)).toEqual([
      { tag: 'via:linkedin' },
    ]);
    // Read at once (signals at least; this test has no model), not left for the Cron.
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(c.db.sqlite.prepare('SELECT status FROM extraction_runs WHERE job_id = ?').get(id)).toBeTruthy();
  });

  it('refuses an empty add', async () => {
    const c = await makeClient();
    const res = await c.post('/api/jobs', { location: 'LA' });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('INVALID_EMPTY');
  });

  it('knows two LinkedIn shares of one posting are one job', async () => {
    const c = await makeClient();
    const first = await c.post('/api/jobs', {
      url: 'https://www.linkedin.com/jobs/view/4123456789/?trackingId=a',
      title: 'SE',
      company: 'Acme',
    });
    expect(first.json.job.url).toBe('https://www.linkedin.com/jobs/view/4123456789');
    const again = await c.post('/api/jobs', {
      url: 'https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4123456789',
    });
    expect(again.json).toMatchObject({
      duplicate: true,
      match: { how: 'link', job: { id: first.json.job.id } },
    });
  });

  it('finds a scanned job by company and title, and asks about a close one', async () => {
    const c = await makeClient();
    c.db.sqlite
      .prepare(
        `INSERT INTO jobs (id, canonical_key, url, company, title, location, source_type, triage_status)
         VALUES ('s1', 'boards.greenhouse.io/acme/jobs/111111', 'https://boards.greenhouse.io/acme/jobs/111111', 'Acme', 'Senior Solutions Engineer', 'Los Angeles, CA', 'ats_board', 'pending_triage')`,
      )
      .run();
    const same = await c.post('/api/jobs', {
      url: 'https://www.linkedin.com/jobs/view/999999999',
      title: 'Sr. Solutions Engineer',
      company: 'Acme, Inc.',
      location: 'Greater Los Angeles Area',
    });
    expect(same.status).toBe(200);
    expect(same.json).toMatchObject({ duplicate: true, match: { how: 'title', job: { id: 's1' } } });

    const close = await c.post('/api/jobs', {
      url: 'https://www.linkedin.com/jobs/view/888888888',
      title: 'Solutions Engineer',
      company: 'Acme',
      location: 'Los Angeles',
    });
    expect(close.json).toMatchObject({
      job: null,
      duplicate: false,
      match: { how: 'similar', job: { id: 's1' } },
    });
    expect((await c.get('/api/jobs')).json.total).toBe(1);

    const anyway = await c.post('/api/jobs', {
      url: 'https://www.linkedin.com/jobs/view/888888888',
      title: 'Solutions Engineer',
      company: 'Acme',
      location: 'Los Angeles',
      addAnyway: true,
    });
    expect(anyway.status).toBe(201);
    expect((await c.get('/api/jobs')).json.total).toBe(2);
  });

  it('finds the same Greenhouse posting behind a company careers link', async () => {
    const c = await makeClient();
    c.db.sqlite
      .prepare(
        `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status)
         VALUES ('g1', 'acme.example/careers?gh_jid=4567890', 'https://acme.example/careers?gh_jid=4567890', 'Acme', 'SE', 'ats_board', 'pending_triage')`,
      )
      .run();
    const res = await c.post('/api/jobs', { url: 'https://boards.greenhouse.io/acme/jobs/4567890' });
    expect(res.json).toMatchObject({ duplicate: true, match: { how: 'ats', job: { id: 'g1' } } });
  });

  it('saves a job from the company’s scanned board, with its full text, and keeps the LinkedIn link as a note', async () => {
    const c = await makeClient();
    c.db.sqlite
      .prepare(
        "INSERT INTO sources (id, company, provider, careers_url, board_id, enabled) VALUES ('src1', 'Acme', 'lever', 'https://jobs.lever.co/acme', 'acme', 1)",
      )
      .run();
    c.db.sqlite
      .prepare("UPDATE source_policy SET enabled = 1, terms_status = 'read' WHERE provider = 'lever'")
      .run();
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const fetcher = vi.fn(async () =>
      json([
        {
          id: 'other',
          text: 'Office Manager',
          hostedUrl: 'https://jobs.lever.co/acme/1f8fad5b-d9cb-469f-a165-70867728950e',
          categories: { location: 'Los Angeles, CA' },
        },
        {
          id: uuid,
          text: 'Senior Solutions Engineer',
          hostedUrl: `https://jobs.lever.co/acme/${uuid}`,
          categories: { location: 'Los Angeles, CA' },
          descriptionPlain: 'The full posting from the board.',
        },
      ]),
    );
    setBoardFetcher(fetcher as unknown as typeof fetch);
    const res = await c.post('/api/jobs', {
      url: 'https://www.linkedin.com/jobs/view/4123456789',
      title: 'Senior Solutions Engineer',
      company: 'Acme',
      location: 'Los Angeles, CA',
      description: 'A short pasted summary.',
    });
    expect(res.status).toBe(201);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(res.json.foundOn).toEqual({
      provider: 'lever',
      company: 'Acme',
      url: `https://jobs.lever.co/acme/${uuid}`,
      text: true,
    });
    const id = res.json.job.id;
    const job = (await c.get(`/api/jobs/${id}`)).json.job;
    expect(job).toMatchObject({
      url: `https://jobs.lever.co/acme/${uuid}`,
      source: 'manual',
      description: 'The full posting from the board.',
    });
    expect(c.db.sqlite.prepare('SELECT body FROM job_notes WHERE job_id = ?').get(id)).toEqual({
      body: 'Also posted at https://www.linkedin.com/jobs/view/4123456789',
    });
    const used = c.db.sqlite.prepare("SELECT value FROM usage_daily WHERE metric = 'fetch.lever'").get() as {
      value: number;
    };
    expect(used.value).toBe(1);
  });

  it('never looks on a board whose provider is closed', async () => {
    const c = await makeClient();
    c.db.sqlite
      .prepare(
        "INSERT INTO sources (id, company, provider, careers_url, board_id, enabled) VALUES ('src1', 'Acme', 'lever', 'https://jobs.lever.co/acme', 'acme', 1)",
      )
      .run();
    c.db.sqlite.prepare("UPDATE source_policy SET enabled = 0 WHERE provider = 'lever'").run();
    const fetcher = vi.fn(async () => json([]));
    setBoardFetcher(fetcher as unknown as typeof fetch);
    const res = await c.post('/api/jobs', { title: 'SE', company: 'Acme' });
    expect(res.status).toBe(201);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('the operator lane: a feed hands over jobs', () => {
  const feed = {
    url: 'https://www.indeed.com/viewjob?jk=abcdef1234567890',
    title: 'Solutions Engineer',
    company: 'Acme',
    location: 'Denver, CO',
    via: 'indeed',
  };

  it('adds a new job as found by the feed, tagged with it, and skips it the second time', async () => {
    const c = await makeClient({ serviceClients: JSON.stringify({ [OPERATOR]: 'operator' }) });
    const first = await c.asService(OPERATOR, 'POST', '/api/operator/jobs', feed);
    expect(first.status).toBe(201);
    expect(first.json.status).toBe('added');
    const row = c.db.sqlite.prepare('SELECT source_type FROM jobs WHERE id = ?').get(first.json.jobId);
    expect(row).toEqual({ source_type: 'discovery' });
    expect(c.db.sqlite.prepare('SELECT tag FROM job_tags').all()).toEqual([{ tag: 'via:indeed' }]);
    const again = await c.asService(OPERATOR, 'POST', '/api/operator/jobs', {
      ...feed,
      url: `${feed.url}&from=serp`,
    });
    expect(again.json).toEqual({ status: 'duplicate', jobId: first.json.jobId, how: 'link' });
    const check = await c.asService(OPERATOR, 'POST', '/api/operator/match', {
      title: 'Solutions Engineer',
      company: 'Acme Inc',
      location: 'Denver',
    });
    expect(check.json.match).toMatchObject({ how: 'title', job: { id: first.json.jobId } });
  });

  it('with a home set, does not save a job clearly outside the owner’s area, nor a close one', async () => {
    const c = await makeClient({ serviceClients: JSON.stringify({ [OPERATOR]: 'operator' }) });
    seedConfig(c.db.sqlite);
    const far = await c.asService(OPERATOR, 'POST', '/api/operator/jobs', {
      ...feed,
      location: 'Boston, MA',
    });
    expect(far.json).toEqual({ status: 'filtered', reason: 'location' });
    await c.asService(OPERATOR, 'POST', '/api/operator/jobs', feed);
    const close = await c.asService(OPERATOR, 'POST', '/api/operator/jobs', {
      ...feed,
      url: 'https://www.indeed.com/viewjob?jk=1234567890abcdef',
      title: 'Senior Solutions Engineer',
    });
    expect(close.json.status).toBe('possible_duplicate');
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 1 });
  });

  it('needs a via, and the operator still cannot add through the owner’s route', async () => {
    const c = await makeClient({ serviceClients: JSON.stringify({ [OPERATOR]: 'operator' }) });
    expect(
      (await c.asService(OPERATOR, 'POST', '/api/operator/jobs', { ...feed, via: undefined })).status,
    ).toBe(400);
    expect((await c.asService(OPERATOR, 'POST', '/api/jobs', feed)).status).toBe(403);
  });
});
