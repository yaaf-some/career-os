import { describe, expect, it } from 'vitest';
import { FREQUENT_CRON, requestScan, runDiscoveryTick } from '../src/discovery';
import { locationVerdict, MIN_MATCH_SCORE } from '../src/lib/visibility';
import { parseProfileConfig } from '../src/scoring/adapter';
import { makeClient } from './api-helpers';
import { FakeD1 } from './d1';
import { CONFIG, HOME, seedConfig } from './home';

describe('location relevance with a home set', () => {
  const verdict = (l: string | null) => locationVerdict(l, HOME);
  it('drops places clearly elsewhere', () => {
    for (const l of [
      'Waltham, MA',
      'Boston, MA, United States',
      'Massachusetts',
      'Washington, DC',
      'Seattle, WA',
      'New York, NY',
      'Austin, TX',
      'Portland, OR 97201',
      'San Francisco, CA',
      'Los Angeles, CA',
      'California',
      'Pueblo, CO',
      'Grand Junction, Colorado',
      'Fort Collins, Colo.',
      'London, UK',
      'Toronto, ON, Canada',
      'Bengaluru, India',
      'Remote - Canada',
      'Remote, EMEA',
      'Remote, MA',
      'Waltham, MA; Boston, MA',
      'Berlin, Germany or Remote - Europe',
    ])
      expect(verdict(l), l).toBe('drop');
  });
  it('keeps remote (US or global), the home area and the home state when remote', () => {
    for (const l of [
      'Remote',
      'Remote, US',
      'Remote - United States',
      'Remote Global',
      'Remote - Worldwide',
      'Remote (Colorado)',
      'Remote - North America',
      'Denver, CO',
      'Boulder, Colorado',
      'Golden, CO',
      'Waltham, MA; Denver, CO',
      'Boston, MA or Remote',
    ])
      expect(verdict(l), l).toBe('keep');
  });
  it('keeps and does not silently drop what is missing or ambiguous', () => {
    for (const l of [
      null,
      '',
      'Hybrid',
      'United States',
      'Multiple locations',
      'Example City, ST',
      'Colorado',
    ])
      expect(verdict(l), String(l)).toBe('unclear');
  });
});

describe('location relevance with no home set', () => {
  it('never drops: every place is unknown', () => {
    for (const l of ['Waltham, MA', 'London, UK', 'Remote - Canada', 'Denver, CO', null]) {
      expect(locationVerdict(l, null), String(l)).toBe('unclear');
      expect(locationVerdict(l, undefined), String(l)).toBe('unclear');
    }
  });
});

describe('the location setting in the profile config', () => {
  it('parses with and without a location, and refuses a bad state code', () => {
    expect(parseProfileConfig(JSON.stringify(CONFIG))?.location).toEqual(HOME);
    const { location: _l, ...without } = CONFIG;
    const parsed = parseProfileConfig(JSON.stringify(without));
    expect(parsed).not.toBeNull();
    expect(parsed?.location).toBeUndefined();
    const bad = { ...CONFIG, location: { ...HOME, state: { code: 'Colorado', names: [] } } };
    expect(parseProfileConfig(JSON.stringify(bad))).toBeNull();
  });
});

describe('hidden from the lists, kept in D1', () => {
  const add = (
    c: Awaited<ReturnType<typeof makeClient>>,
    id: string,
    score: number | null,
    location: string | null,
    type = 'ats_board',
    triage = 'pending_triage',
  ) =>
    c.db.sqlite
      .prepare(
        "INSERT INTO jobs (id, canonical_key, url, company, title, location, source_type, triage_status, fit_score) VALUES (?, ?, ?, 'Co', ?, ?, ?, ?, ?)",
      )
      .run(id, `k${id}`, `https://e.example/${id}`, `Role ${id}`, location, type, triage, score);

  const seedJobs = (c: Awaited<ReturnType<typeof makeClient>>) => {
    add(c, 'high', MIN_MATCH_SCORE, 'Denver, CO');
    add(c, 'low', MIN_MATCH_SCORE - 1, 'Denver, CO');
    add(c, 'filtered', 0, null);
    add(c, 'unread', null, null);
    add(c, 'ma', 90, 'Waltham, MA');
    add(c, 'dc', 90, 'Washington, DC');
    add(c, 'boulder', 90, 'Boulder, CO');
    add(c, 'multi', 90, 'Waltham, MA; Denver, CO');
    add(c, 'manual-low', 10, null, 'manual');
    add(c, 'shortlisted-low', 10, null, 'ats_board', 'shortlisted');
  };

  it('hides scored postings under the cutoff and places elsewhere, not the rest', async () => {
    const c = await makeClient();
    seedConfig(c.db.sqlite);
    seedJobs(c);
    const res = await c.get('/api/jobs');
    const ids = res.json.jobs.map((j: { id: string }) => j.id).sort();
    expect(ids).toEqual(['boulder', 'high', 'manual-low', 'multi', 'shortlisted-low', 'unread']);
    expect(res.json.total).toBe(6);
    // Nothing was deleted: the rows are still there.
    expect((c.db.sqlite.prepare('SELECT count(*) AS n FROM jobs').get() as { n: number }).n).toBe(10);
    const today = await c.get('/api/today');
    expect(today.json.openingsTotal).toBe(5); // high, multi, unread, manual-low, boulder
  });

  it('hides nothing by location when no home is set', async () => {
    const c = await makeClient();
    seedJobs(c);
    const res = await c.get('/api/jobs');
    const ids = res.json.jobs.map((j: { id: string }) => j.id).sort();
    expect(ids).toEqual(['boulder', 'dc', 'high', 'ma', 'manual-low', 'multi', 'shortlisted-low', 'unread']);
    const today = await c.get('/api/today');
    expect(today.json.openingsTotal).toBe(7);
  });
});

describe('discovery and the location setting', () => {
  async function scan(withHome: boolean) {
    const d1 = new FakeD1();
    const db = d1.asD1();
    if (withHome) seedConfig(d1.sqlite);
    d1.sqlite
      .prepare(
        'INSERT INTO sources (id, company, provider, careers_url, board_id, enabled) VALUES (?, ?, ?, ?, ?, 1)',
      )
      .run(
        's1',
        'Example Co',
        'greenhouse',
        'https://careers.example.com/greenhouse/example-co',
        'example-co',
      );
    d1.sqlite
      .prepare("UPDATE source_policy SET enabled = 1, terms_status = 'read' WHERE provider = 'greenhouse'")
      .run();
    const now = new Date('2026-12-09T06:00:00.000Z');
    await requestScan(db, { now });
    const gh = (id: number, name: string) => ({
      id,
      title: `Role ${id}`,
      updated_at: '2026-12-01T10:00:00-05:00',
      absolute_url: `https://boards.greenhouse.io/example-co/jobs/${id}`,
      location: { name },
      content: 'text',
    });
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/jobs'))
        return new Response(JSON.stringify({ jobs: [gh(1, 'Waltham, MA'), gh(2, 'Remote, US')] }), {
          headers: { 'content-type': 'application/json' },
        });
      return new Response(JSON.stringify({ content: 'text' }), {
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    const outcome = await runDiscoveryTick({ DB: db } as never, FREQUENT_CRON, now, fetcher);
    const rows = d1.sqlite.prepare('SELECT location FROM jobs ORDER BY location').all();
    return { outcome, rows };
  }

  it('never saves a posting clearly elsewhere when a home is set', async () => {
    const { outcome, rows } = await scan(true);
    expect(outcome?.inserted).toBe(1);
    expect(rows).toEqual([{ location: 'Remote, US' }]);
  });

  it('saves both when no home is set: location is unknown, not a reason to drop', async () => {
    const { outcome, rows } = await scan(false);
    expect(outcome?.inserted).toBe(2);
    expect(rows).toEqual([{ location: 'Remote, US' }, { location: 'Waltham, MA' }]);
  });
});
